/* SHELLORA — logika aplikasi (vanilla JS) */
(() => {
'use strict';

/* =====================================================================
   KONFIGURASI — isi bagian ini setelah backend Google Sheets siap
   ===================================================================== */
const CONFIG = {
  API_URL: '',            // URL Web App Google Apps Script (berakhiran /exec). Kosong = MODE DEMO (data tersimpan di browser)
  GOOGLE_CLIENT_ID: '',   // OAuth Client ID Google. Kosong = tombol Google berjalan dalam mode demo
  ADMIN_WA: '6281234567890', // Nomor WhatsApp admin, format 62xxxxxxxxxx
  PAY_INFO: {             // Ganti dengan rekening / nomor asli Shellora
    bank: '0000 0000 00 a.n. Shellora Indonesia',
    ewallet: '0812 0000 0000 a.n. Shellora Indonesia',
    qrisImage: ''         // Contoh: 'qris.png' (taruh gambar QRIS di folder yang sama)
  }
};

/* Data bawaan (dipakai mode demo, dan sebagai cadangan jika server belum menjawab).
   Saat API aktif, nilai ini diambil dari Code.gs agar harga selalu sama. */
const DEFAULTS = {
  products: [
    { id: 'P1',  name: 'Shellora Pupuk Kerang 1 kg',  kg: 1,  price: 25000,  desc: 'Cocok untuk tanaman pot dan kebun rumah.' },
    { id: 'P5',  name: 'Shellora Pupuk Kerang 5 kg',  kg: 5,  price: 110000, desc: 'Untuk kebun sayur dan tanaman buah.' },
    { id: 'P25', name: 'Shellora Pupuk Kerang 25 kg', kg: 25, price: 500000, desc: 'Untuk lahan pertanian skala kecil.' }
  ],
  rates: { moneyPerKg: 2500, shellPerFertKg: 4, minKg: 1 },
  shipping: 10000,
  freeShippingMin: 100000,
  payments: [
    { type: 'bank',   label: 'Transfer bank',   items: ['BCA', 'BRI', 'Mandiri', 'BNI'] },
    { type: 'ewallet', label: 'E-wallet',        items: ['GoPay', 'OVO', 'DANA', 'ShopeePay'] },
    { type: 'qris',   label: 'QRIS',            items: ['QRIS'] },
    { type: 'cod',    label: 'Bayar di tempat', items: ['COD'] }
  ],
  payouts: ['BCA', 'BRI', 'Mandiri', 'BNI', 'GoPay', 'OVO', 'DANA']
};

/* =====================================================================
   Utilitas
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const rp = n => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(n) || 0);
const num1 = n => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(n);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID().replace(/-/g, '') : Math.random().toString(36).slice(2) + Date.now().toString(36));
const fmtDate = s => { const d = new Date(s); return isNaN(d) ? '' : d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' }); };
const cleanPhone = s => String(s || '').replace(/[\s-]/g, '');
const validPhone = s => /^\+?[0-9]{9,15}$/.test(cleanPhone(s));
async function sha(t) {
  if (!(window.crypto && crypto.subtle)) return btoa(unescape(encodeURIComponent(t)));
  const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}
let toastTimer;
function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}
const waLink = text => `https://wa.me/${CONFIG.ADMIN_WA}?text=${encodeURIComponent(text)}`;
const badgeClass = st => /^Selesai/.test(st) ? 'done' : /^Menunggu/.test(st) ? 'wait' : /^(Dibatalkan|Ditolak)/.test(st) ? 'bad' : 'proc';

/* =====================================================================
   State
   ===================================================================== */
const S = { user: null, token: null, cfg: DEFAULTS, tab: 'orders', after: null, order: null };

function saveSession() { localStorage.setItem('shellora_session', JSON.stringify({ token: S.token, user: S.user })); }
function clearSession() { S.user = null; S.token = null; localStorage.removeItem('shellora_session'); }

/* =====================================================================
   Lapisan data: Google Sheets (lewat Apps Script) atau mode demo (localStorage)
   ===================================================================== */
async function api(action, data = {}) {
  const payload = { action, token: S.token, ...data };
  try {
    if (!CONFIG.API_URL) return await Demo.call(action, payload);
    const r = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // tanpa preflight CORS
      body: JSON.stringify(payload)
    });
    return await r.json();
  } catch (e) {
    return { ok: false, error: 'Tidak bisa terhubung ke server. Periksa koneksi internet kamu lalu coba lagi.' };
  }
}

const Demo = {
  load() { try { return JSON.parse(localStorage.getItem('shellora_demo_db')) || { users: [], orders: [], exchanges: [] }; } catch { return { users: [], orders: [], exchanges: [] }; } },
  save(d) { localStorage.setItem('shellora_demo_db', JSON.stringify(d)); },
  async call(a, p) {
    const d = this.load(), cfg = DEFAULTS, fail = error => ({ ok: false, error });
    const pub = u => ({ username: u.username, name: u.name, email: u.email || '', provider: u.provider });
    const me = () => d.users.find(u => u.token && u.token === p.token);
    const code = pre => `${pre}-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const needUser = () => me() || null;

    if (a === 'config') return { ok: true, config: cfg };

    if (a === 'register') {
      const un = String(p.username || '').trim().toLowerCase();
      if (!/^[a-z0-9_.]{4,20}$/.test(un)) return fail('Username harus 4–20 karakter: huruf, angka, titik, atau garis bawah.');
      if (String(p.password || '').length < 6) return fail('Kata sandi minimal 6 karakter.');
      if (d.users.some(x => x.username === un)) return fail('Username sudah dipakai. Coba username lain.');
      const u = { username: un, name: String(p.name || un).trim(), hash: await sha(p.password), token: uid(), provider: 'username' };
      d.users.push(u); this.save(d);
      return { ok: true, token: u.token, user: pub(u) };
    }
    if (a === 'login') {
      const un = String(p.username || '').trim().toLowerCase();
      const u = d.users.find(x => x.username === un && x.provider === 'username');
      if (!u || u.hash !== await sha(p.password || '')) return fail('Username atau kata sandi salah.');
      u.token = u.token || uid(); this.save(d);
      return { ok: true, token: u.token, user: pub(u) };
    }
    if (a === 'google') {
      const email = String(p.email || '').trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(email)) return fail('Email tidak valid.');
      let u = d.users.find(x => x.email === email);
      if (!u) { u = { username: email, email, name: p.name || email.split('@')[0], provider: 'google' }; d.users.push(u); }
      u.token = u.token || uid(); this.save(d);
      return { ok: true, token: u.token, user: pub(u) };
    }
    if (a === 'me') { const u = needUser(); return u ? { ok: true, user: pub(u) } : fail('Sesi berakhir.'); }

    if (a === 'createOrder') {
      const u = needUser(); if (!u) return fail('Sesi berakhir. Silakan masuk lagi.');
      const pr = cfg.products.find(x => x.id === p.productId), qty = Math.floor(+p.qty);
      if (!pr || !(qty >= 1 && qty <= 100)) return fail('Produk atau jumlah tidak valid.');
      if (!cfg.payments.some(g => g.items.includes(p.payment))) return fail('Metode pembayaran tidak valid.');
      const sub = pr.price * qty, ship = sub >= cfg.freeShippingMin ? 0 : cfg.shipping;
      const o = { id: code('ORD'), createdAt: new Date().toISOString(), username: u.username, name: p.name, phone: p.phone, address: p.address, note: p.note || '',
        productId: pr.id, productName: pr.name, qty, subtotal: sub, shipping: ship, total: sub + ship, payment: p.payment,
        status: p.payment === 'COD' ? 'Diproses' : 'Menunggu pembayaran' };
      d.orders.push(o); this.save(d);
      return { ok: true, order: o };
    }
    if (a === 'createExchange') {
      const u = needUser(); if (!u) return fail('Sesi berakhir. Silakan masuk lagi.');
      const kg = +p.kg, r = cfg.rates;
      if (!(kg >= r.minKg && kg <= 1000)) return fail(`Berat kerang minimal ${r.minKg} kg dan maksimal 1000 kg.`);
      if (!['pupuk', 'uang'].includes(p.result)) return fail('Pilih hasil penukaran.');
      if (p.result === 'uang' && !(cfg.payouts.includes(p.payoutMethod) && p.payoutAccount && p.payoutName)) return fail('Lengkapi data pencairan uang.');
      const e = { id: code('TKR'), createdAt: new Date().toISOString(), username: u.username, name: p.name, phone: p.phone, kg, result: p.result,
        fertilizerKg: p.result === 'pupuk' ? Math.floor(kg / r.shellPerFertKg * 10) / 10 : 0,
        amount: p.result === 'uang' ? Math.round(kg * r.moneyPerKg) : 0,
        payoutMethod: p.payoutMethod || '', payoutAccount: p.payoutAccount || '', payoutName: p.payoutName || '',
        handover: p.handover, address: p.address || '', status: 'Menunggu kerang' };
      d.exchanges.push(e); this.save(d);
      return { ok: true, exchange: e };
    }
    if (a === 'history') {
      const u = needUser(); if (!u) return fail('Sesi berakhir. Silakan masuk lagi.');
      const mine = x => x.username === u.username;
      return { ok: true, orders: d.orders.filter(mine).reverse(), exchanges: d.exchanges.filter(mine).reverse() };
    }
    return fail('Aksi tidak dikenal.');
  }
};

/* =====================================================================
   Navigasi
   ===================================================================== */
const VIEWS = ['home', 'shop', 'exchange', 'history', 'account'];
const PROTECTED = ['history', 'account'];

function go(v) {
  if (!VIEWS.includes(v)) v = 'home';
  if (PROTECTED.includes(v) && !S.user) { openAuth('login', () => go(v)); return; }
  if (location.hash !== '#' + v) location.hash = v; else render(v);
}
function render(v) {
  if (!VIEWS.includes(v)) v = 'home';
  if (PROTECTED.includes(v) && !S.user) v = 'home';
  VIEWS.forEach(x => $('#view-' + x).classList.toggle('hidden', x !== v));
  $$('[data-go]').forEach(b => { if (b.dataset.go === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  window.scrollTo(0, 0);
  if (v === 'history') loadHistory();
  if (v === 'account') renderAccount();
  document.title = 'Shellora | From the Sea, For the Earth';
}
window.addEventListener('hashchange', () => render(location.hash.slice(1)));
document.addEventListener('click', e => {
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); go(g.dataset.go); closeChat(); }
});

/* =====================================================================
   Modal
   ===================================================================== */
let lastFocus = null;
function openModal(id) {
  const m = $(id); lastFocus = document.activeElement;
  m.hidden = false; document.body.classList.add('noscroll');
  setTimeout(() => (m.querySelector('input:not([type=radio]):not(.hidden input),button.x') || m).focus(), 60);
}
function closeModals() {
  $$('.modal').forEach(m => { m.hidden = true; });
  document.body.classList.remove('noscroll');
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
document.addEventListener('click', e => {
  if (e.target.closest('[data-close]') || e.target.classList.contains('modal')) closeModals();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') { closeModals(); closeChat(); } });

/* =====================================================================
   Login: username & Google
   ===================================================================== */
function openAuth(tab = 'login', then = null) {
  S.after = then; setAuthTab(tab);
  $('#l-error').textContent = ''; $('#r-error').textContent = '';
  openModal('#auth'); initGoogle();
}
function setAuthTab(t) {
  $('#tab-login').setAttribute('aria-selected', t === 'login');
  $('#tab-register').setAttribute('aria-selected', t === 'register');
  $('#form-login').classList.toggle('hidden', t !== 'login');
  $('#form-register').classList.toggle('hidden', t !== 'register');
  $('#auth-title').textContent = t === 'login' ? 'Masuk ke Shellora' : 'Buat akun Shellora';
}
$$('[data-auth]').forEach(b => b.addEventListener('click', () => setAuthTab(b.dataset.auth)));

function afterAuth(res, errEl) {
  if (!res.ok) { if (errEl) errEl.textContent = res.error; else toast(res.error); return; }
  S.token = res.token; S.user = res.user; saveSession();
  closeModals(); updateUserUI();
  toast(`Halo, ${S.user.name.split(' ')[0]}! Kamu sudah masuk.`);
  const next = S.after; S.after = null; if (next) next();
}
async function withBusy(btn, label, fn) {
  const old = btn.textContent; btn.disabled = true; btn.textContent = label;
  try { return await fn(); } finally { btn.disabled = false; btn.textContent = old; }
}
$('#form-login').addEventListener('submit', async e => {
  e.preventDefault();
  const un = $('#l-user').value.trim(), pw = $('#l-pass').value;
  if (!un || !pw) { $('#l-error').textContent = 'Isi username dan kata sandi.'; return; }
  const res = await withBusy(e.submitter || $('#form-login button'), 'Memproses…', () => api('login', { username: un, password: pw }));
  afterAuth(res, $('#l-error'));
});
$('#form-register').addEventListener('submit', async e => {
  e.preventDefault();
  const name = $('#r-name').value.trim(), un = $('#r-user').value.trim(), pw = $('#r-pass').value;
  if (!name || !un || !pw) { $('#r-error').textContent = 'Lengkapi semua kolom.'; return; }
  const res = await withBusy(e.submitter || $('#form-register button'), 'Memproses…', () => api('register', { name, username: un, password: pw }));
  afterAuth(res, $('#r-error'));
});

let googleReady = false;
function initGoogle() {
  const box = $('#g-btn');
  if (CONFIG.GOOGLE_CLIENT_ID && window.google && google.accounts && google.accounts.id) {
    if (!googleReady) {
      google.accounts.id.initialize({
        client_id: CONFIG.GOOGLE_CLIENT_ID,
        callback: async r => afterAuth(await api('google', { credential: r.credential }))
      });
      googleReady = true;
    }
    box.innerHTML = '';
    google.accounts.id.renderButton(box, { theme: 'outline', size: 'large', text: 'continue_with', locale: 'id', width: Math.min(320, box.clientWidth || 320) });
  } else if (CONFIG.GOOGLE_CLIENT_ID) {
    box.innerHTML = '<p class="hint">Memuat tombol Google…</p>';
    setTimeout(initGoogle, 800);
  } else {
    box.innerHTML = '<button type="button" class="btn btn-outline block" id="g-demo">Lanjutkan dengan Google (mode demo)</button>';
    $('#g-demo').onclick = async () => {
      const email = prompt('Mode demo: masukkan email Google kamu');
      if (email) afterAuth(await api('google', { email, name: email.split('@')[0] }));
    };
  }
}

function updateUserUI() {
  const on = !!S.user;
  $('#btn-login').classList.toggle('hidden', on);
  $('#btn-user').classList.toggle('hidden', !on);
  if (on) {
    $('#user-name').textContent = S.user.name;
    $('#user-initial').textContent = (S.user.name || '?').trim().charAt(0).toUpperCase();
  }
}
$('#btn-login').addEventListener('click', () => openAuth('login'));

function renderAccount() {
  if (!S.user) return;
  const via = S.user.provider === 'google' ? 'Akun Google' : 'Username';
  $('#account-box').innerHTML = `
    <div class="summary"><span>Nama</span><strong>${esc(S.user.name)}</strong></div>
    <div class="summary"><span>${S.user.provider === 'google' ? 'Email' : 'Username'}</span><strong>${esc(S.user.provider === 'google' ? S.user.email : S.user.username)}</strong></div>
    <div class="summary"><span>Masuk lewat</span><strong>${via}</strong></div>
    <div class="done-actions">
      <button class="btn btn-outline block" type="button" data-go="history">Lihat riwayat</button>
      <button class="btn btn-primary block" type="button" id="logout">Keluar</button>
    </div>`;
  $('#logout').onclick = () => { clearSession(); updateUserUI(); toast('Kamu sudah keluar.'); go('home'); };
}

/* =====================================================================
   Beranda & Toko
   ===================================================================== */
function renderStatic() {
  const c = S.cfg, r = c.rates;
  $('#home-rates').innerHTML = `
    <h3>Nilai tukar kerang</h3>
    <dl>
      <div><dt>Kerang jadi uang</dt><dd>${rp(r.moneyPerKg)} per kg kerang</dd></div>
      <div><dt>Kerang jadi pupuk</dt><dd>${r.shellPerFertKg} kg kerang = 1 kg pupuk Shellora</dd></div>
      <div><dt>Minimal penukaran</dt><dd>${r.minKg} kg</dd></div>
    </dl>`;
  $('#ex-min').textContent = `Minimal ${r.minKg} kg. Kerang dicuci bersih dan dikeringkan.`;
  $('#ex-kg').min = r.minKg;
  $('#pay-summary').textContent = c.payments.map(g => `${g.label}: ${g.items.join(', ')}`).join('. ') + '.';
  $('#ex-pmethod').innerHTML = c.payouts.map(x => `<option>${esc(x)}</option>`).join('');
  $('#product-grid').innerHTML = c.products.map(p => `
    <article class="product" data-id="${esc(p.id)}">
      <div class="pack" aria-hidden="true"><span>${p.kg}</span><small>kg</small></div>
      <div class="product-body">
        <h3>${esc(p.name)}</h3>
        <p>${esc(p.desc)}</p>
        <div class="product-foot">
          <strong class="price">${rp(p.price)}</strong>
          <div class="stepper" role="group" aria-label="Jumlah ${esc(p.name)}">
            <button type="button" data-step="-1" aria-label="Kurangi jumlah">−</button>
            <output>1</output>
            <button type="button" data-step="1" aria-label="Tambah jumlah">+</button>
          </div>
        </div>
        <button class="btn btn-primary block" type="button" data-buy="${esc(p.id)}">Beli sekarang</button>
      </div>
    </article>`).join('');
  updateEstimate();
}
$('#product-grid').addEventListener('click', e => {
  const card = e.target.closest('.product'); if (!card) return;
  const out = $('output', card);
  const st = e.target.closest('[data-step]');
  if (st) { out.textContent = Math.min(20, Math.max(1, (+out.textContent) + (+st.dataset.step))); return; }
  const buy = e.target.closest('[data-buy]');
  if (buy) openCheckout(buy.dataset.buy, +out.textContent);
});

/* =====================================================================
   Checkout & pembayaran
   ===================================================================== */
function shippingFor(sub) { return sub >= S.cfg.freeShippingMin ? 0 : S.cfg.shipping; }

function openCheckout(pid, qty) {
  if (!S.user) { toast('Masuk dulu untuk melanjutkan pembelian.'); openAuth('login', () => openCheckout(pid, qty)); return; }
  const p = S.cfg.products.find(x => x.id === pid); if (!p) return;
  S.order = { p, qty };
  $('#co-summary').innerHTML = `<span>${esc(p.name)} × ${qty}</span><strong>${rp(p.price * qty)}</strong>`;
  $('#co-name').value = S.user.name || '';
  $('#co-pay').innerHTML = S.cfg.payments.map(g => `
    <fieldset class="paygroup"><legend>${esc(g.label)}</legend>
      <div class="payopts">${g.items.map(it => `<label class="pay"><input type="radio" name="pay" value="${esc(it)}" required><span>${esc(it)}</span></label>`).join('')}</div>
    </fieldset>`).join('');
  const sub = p.price * qty, ship = shippingFor(sub);
  $('#t-sub').textContent = rp(sub);
  $('#t-ship').textContent = ship ? rp(ship) : 'Gratis';
  $('#t-total').textContent = rp(sub + ship);
  $('#co-error').textContent = '';
  $('#co-form').classList.remove('hidden'); $('#co-done').classList.add('hidden');
  openModal('#checkout');
}

function payHow(order) {
  const g = S.cfg.payments.find(x => x.items.includes(order.payment)) || {};
  const total = rp(order.total), I = CONFIG.PAY_INFO;
  if (g.type === 'bank') return `<p>Transfer <strong>${total}</strong> ke rekening <strong>${esc(order.payment)}</strong>:</p><p><strong>${esc(I.bank)}</strong></p><p>Setelah transfer, kirim bukti pembayaran ke admin lewat WhatsApp.</p>`;
  if (g.type === 'ewallet') return `<p>Kirim <strong>${total}</strong> lewat <strong>${esc(order.payment)}</strong> ke nomor:</p><p><strong>${esc(I.ewallet)}</strong></p><p>Setelah membayar, kirim bukti pembayaran ke admin lewat WhatsApp.</p>`;
  if (g.type === 'qris') return `<p>Pindai kode QRIS Shellora dan bayar <strong>${total}</strong>.</p>${I.qrisImage ? `<img src="${esc(I.qrisImage)}" alt="Kode QRIS Shellora">` : '<p>Admin akan mengirim kode QRIS lewat WhatsApp.</p>'}<p>Kirim bukti pembayaran setelah selesai.</p>`;
  return `<p>Siapkan uang tunai <strong>${total}</strong> saat pesanan sampai. Pesananmu langsung diproses.</p>`;
}

$('#co-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#co-error'); err.textContent = '';
  const f = {
    name: $('#co-name').value.trim(), phone: cleanPhone($('#co-phone').value), address: $('#co-addr').value.trim(),
    note: $('#co-note').value.trim(), payment: ($('input[name=pay]:checked') || {}).value
  };
  if (!f.name || !f.address) { err.textContent = 'Lengkapi nama dan alamat pengiriman.'; return; }
  if (!validPhone(f.phone)) { err.textContent = 'Nomor WhatsApp tidak valid. Contoh: 081234567890.'; return; }
  if (!f.payment) { err.textContent = 'Pilih metode pembayaran.'; return; }
  const res = await withBusy($('#co-submit'), 'Membuat pesanan…', () => api('createOrder', { productId: S.order.p.id, qty: S.order.qty, ...f }));
  if (!res.ok) { err.textContent = res.error; return; }
  const o = res.order;
  $('#co-form').classList.add('hidden');
  const done = $('#co-done'); done.classList.remove('hidden');
  done.innerHTML = `
    <div class="done-box">
      <h2>Pesanan dibuat</h2>
      <p>Nomor pesanan: <strong>${esc(o.id)}</strong></p>
      <div class="how">${payHow(o)}</div>
      <div class="done-actions">
        ${o.status === 'Menunggu pembayaran' ? `<a class="btn btn-primary block" target="_blank" rel="noopener" href="${waLink(`Halo Shellora, saya sudah membayar pesanan ${o.id} sebesar ${rp(o.total)} via ${o.payment}.`)}">Konfirmasi lewat WhatsApp</a>` : ''}
        <button class="btn btn-outline block" type="button" id="co-hist">Lihat riwayat pesanan</button>
      </div>
    </div>`;
  $('#co-hist').onclick = () => { closeModals(); S.tab = 'orders'; go('history'); };
});

/* =====================================================================
   Tukar kerang
   ===================================================================== */
const exResult = () => $('input[name=ex-result]:checked').value;
const exHandover = () => $('input[name=ex-handover]:checked').value;

function calcExchange() {
  const r = S.cfg.rates, kg = parseFloat($('#ex-kg').value) || 0;
  return { kg, fert: Math.floor(kg / r.shellPerFertKg * 10) / 10, money: Math.round(kg * r.moneyPerKg) };
}
function updateEstimate() {
  const c = calcExchange(), isMoney = exResult() === 'uang';
  $('#ex-estimate').innerHTML = isMoney
    ? `Perkiraan uang yang kamu terima<strong>${rp(c.money)}</strong>`
    : `Perkiraan pupuk yang kamu terima<strong>${num1(c.fert)} kg pupuk Shellora</strong>`;
  $('#ex-payout').classList.toggle('hidden', !isMoney);
  const pick = exHandover() === 'Dijemput kurir';
  $('#ex-addr-wrap').classList.toggle('hidden', !pick);
  $('#ex-drop-note').classList.toggle('hidden', pick);
}
$('#ex-form').addEventListener('input', updateEstimate);
$('#ex-form').addEventListener('change', updateEstimate);

$('#ex-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = $('#ex-error'); err.textContent = '';
  if (!S.user) { openAuth('login', () => go('exchange')); toast('Masuk dulu untuk menukar kerang.'); return; }
  const c = calcExchange(), r = S.cfg.rates, result = exResult(), handover = exHandover();
  const body = {
    kg: c.kg, result, handover, name: S.user.name, phone: cleanPhone($('#ex-phone').value),
    address: $('#ex-addr').value.trim(),
    payoutMethod: $('#ex-pmethod').value, payoutAccount: $('#ex-pacc').value.trim(), payoutName: $('#ex-pname').value.trim()
  };
  if (!(c.kg >= r.minKg)) { err.textContent = `Berat kerang minimal ${r.minKg} kg.`; return; }
  if (!validPhone(body.phone)) { err.textContent = 'Nomor WhatsApp tidak valid. Contoh: 081234567890.'; return; }
  if (handover === 'Dijemput kurir' && body.address.length < 8) { err.textContent = 'Isi alamat penjemputan dengan lengkap.'; return; }
  if (result === 'uang' && (!body.payoutAccount || !body.payoutName)) { err.textContent = 'Isi nomor rekening dan nama pemilik untuk pencairan uang.'; return; }
  const res = await withBusy($('#ex-submit'), 'Mengirim…', () => api('createExchange', body));
  if (!res.ok) { err.textContent = res.error; return; }
  toast(`Penukaran ${res.exchange.id} berhasil diajukan.`);
  $('#ex-form').reset(); updateEstimate();
  S.tab = 'exchanges'; go('history');
});

/* =====================================================================
   Riwayat
   ===================================================================== */
async function loadHistory() {
  const box = $('#history-list');
  $('#tab-orders').setAttribute('aria-selected', S.tab === 'orders');
  $('#tab-exchanges').setAttribute('aria-selected', S.tab === 'exchanges');
  box.innerHTML = '<p class="empty">Memuat riwayat…</p>';
  const res = await api('history');
  if (!res.ok) { box.innerHTML = `<p class="empty">${esc(res.error)}</p>`; return; }
  const list = S.tab === 'orders' ? res.orders : res.exchanges;
  if (!list.length) {
    box.innerHTML = S.tab === 'orders'
      ? '<div class="empty">Belum ada pesanan.<br><button class="btn btn-primary" type="button" data-go="shop">Beli pupuk</button></div>'
      : '<div class="empty">Belum ada penukaran.<br><button class="btn btn-primary" type="button" data-go="exchange">Tukar kerang</button></div>';
    return;
  }
  box.innerHTML = list.map(S.tab === 'orders' ? orderCard : exchangeCard).join('');
}
function orderCard(o) {
  const wa = o.status === 'Menunggu pembayaran' ? `<a target="_blank" rel="noopener" href="${waLink(`Halo Shellora, saya sudah membayar pesanan ${o.id}.`)}">Konfirmasi pembayaran</a>` : '';
  return `<article class="rec">
    <div class="rec-top"><strong>${esc(o.productName)} × ${esc(o.qty)}</strong><span class="badge ${badgeClass(o.status)}">${esc(o.status)}</span></div>
    <p class="meta"><span>${esc(o.id)}</span><span>${fmtDate(o.createdAt)}</span></p>
    <p>Total ${rp(o.total)} dibayar lewat ${esc(o.payment)}</p>${wa}</article>`;
}
function exchangeCard(x) {
  const out = x.result === 'uang' ? `${rp(x.amount)} ke ${esc(x.payoutMethod)}` : `${num1(Number(x.fertilizerKg))} kg pupuk Shellora`;
  const wa = x.status === 'Menunggu kerang' ? `<a target="_blank" rel="noopener" href="${waLink(`Halo Shellora, saya mengajukan penukaran ${x.id} (${x.kg} kg kerang).`)}">Hubungi admin</a>` : '';
  return `<article class="rec">
    <div class="rec-top"><strong>${esc(x.kg)} kg kerang</strong><span class="badge ${badgeClass(x.status)}">${esc(x.status)}</span></div>
    <p class="meta"><span>${esc(x.id)}</span><span>${fmtDate(x.createdAt)}</span></p>
    <p>Ditukar dengan ${out}</p><p class="muted">${esc(x.handover)}</p>${wa}</article>`;
}
$$('[data-tab]').forEach(b => b.addEventListener('click', () => { S.tab = b.dataset.tab; loadHistory(); }));

/* =====================================================================
   Chatbot bantuan
   ===================================================================== */
const KB = [
  { k: ['halo', 'hai', 'hi ', 'selamat', 'pagi', 'siang', 'malam'], a: () => 'Halo! Saya asisten Shellora. Saya bisa bantu jelaskan cara beli pupuk, menukar kerang, pembayaran, dan akun. Mau tanya apa?' },
  { k: ['beli', 'membeli', 'pesan', 'order', 'checkout', 'pesanan'], go: ['shop', 'Buka halaman Beli'],
    a: () => 'Cara membeli pupuk:\n1. Masuk atau daftar akun.\n2. Buka menu Beli, pilih ukuran dan jumlah, lalu tekan Beli sekarang.\n3. Isi nama, nomor WhatsApp, dan alamat.\n4. Pilih metode pembayaran, lalu tekan Buat pesanan.\n5. Ikuti petunjuk bayar yang muncul. Status pesanan bisa dilihat di Riwayat.' },
  { k: ['tukar', 'menukar', 'tukarkan', 'setor', 'kerang saya', 'punya kerang'], go: ['exchange', 'Buka halaman Tukar'],
    a: () => `Cara menukar kerang:\n1. Masuk ke akunmu.\n2. Buka menu Tukar, isi berat kerang (minimal ${S.cfg.rates.minKg} kg).\n3. Pilih hasilnya: pupuk Shellora atau uang.\n4. Pilih dijemput kurir atau antar ke drop point, isi nomor WhatsApp, lalu Ajukan penukaran.\nSetelah kerang ditimbang dan diperiksa, penukaran diselesaikan oleh tim Shellora.` },
  { k: ['uang', 'cairkan', 'tunai', 'jual kerang', 'rekening'], go: ['exchange', 'Tukar kerang jadi uang'],
    a: () => `Kerang bisa ditukar uang dengan nilai ${rp(S.cfg.rates.moneyPerKg)} per kg. Uang dikirim ke rekening bank (${S.cfg.payouts.filter(x => ['BCA', 'BRI', 'Mandiri', 'BNI'].includes(x)).join(', ')}) atau e-wallet (${S.cfg.payouts.filter(x => ['GoPay', 'OVO', 'DANA'].includes(x)).join(', ')}) yang kamu isi di formulir.` },
  { k: ['harga', 'tarif', 'rate', 'nilai tukar', 'berapa', 'biaya'],
    a: () => `Harga pupuk: ${S.cfg.products.map(p => `${p.kg} kg ${rp(p.price)}`).join(', ')}.\nNilai tukar kerang: ${rp(S.cfg.rates.moneyPerKg)} per kg untuk uang, atau ${S.cfg.rates.shellPerFertKg} kg kerang untuk 1 kg pupuk.` },
  { k: ['bayar', 'pembayaran', 'metode', 'gopay', 'ovo', 'dana', 'shopeepay', 'qris', 'transfer', 'cod', 'bca', 'bri', 'mandiri', 'bni'],
    a: () => `Metode pembayaran yang tersedia:\n${S.cfg.payments.map(g => `- ${g.label}: ${g.items.join(', ')}`).join('\n')}\nSetelah memesan, petunjuk bayar langsung muncul. Untuk transfer, e-wallet, dan QRIS, kirim bukti bayar ke admin lewat WhatsApp.` },
  { k: ['kirim', 'ongkir', 'pengiriman', 'sampai', 'lama'],
    a: () => `Ongkos kirim ${rp(S.cfg.shipping)}, gratis untuk belanja mulai ${rp(S.cfg.freeShippingMin)}. Lama pengiriman bergantung lokasi. Admin akan mengabari lewat WhatsApp.` },
  { k: ['login', 'masuk', 'daftar', 'akun', 'google', 'sandi', 'password', 'username', 'lupa'],
    a: () => 'Kamu bisa masuk dengan username dan kata sandi, atau dengan akun Google. Tekan tombol Masuk di pojok kanan atas. Belum punya akun? Pilih tab Daftar.\nJika lupa kata sandi, hubungi admin lewat WhatsApp.' },
  { k: ['syarat', 'jenis', 'bersih', 'kering', 'kerang apa', 'cangkang'],
    a: () => 'Syarat kerang: sudah dicuci bersih dari daging dan lumpur, sudah dikeringkan, dan tidak berbau busuk. Semua jenis cangkang diterima, misalnya kerang hijau, kerang darah, dan simping.' },
  { k: ['pupuk', 'manfaat', 'cara pakai', 'dosis', 'tanaman'],
    a: () => 'Pupuk Shellora dibuat dari cangkang kerang yang diolah, jadi limbah laut bermanfaat untuk tanah. Ikuti petunjuk pemakaian di kemasan. Untuk saran sesuai tanamanmu, tanyakan ke admin lewat WhatsApp.' },
  { k: ['status', 'riwayat', 'lacak', 'cek pesanan'], go: ['history', 'Buka Riwayat'],
    a: () => 'Status pesanan dan penukaran ada di menu Riwayat. Status berubah mengikuti proses dari tim Shellora, misalnya Menunggu pembayaran, Diproses, Dikirim, lalu Selesai.' }
];
const CHIPS = ['Cara beli', 'Cara tukar kerang', 'Metode pembayaran', 'Syarat kerang', 'Harga & nilai tukar', 'Cara masuk'];
const CHIP_Q = { 'Cara beli': 'cara beli', 'Cara tukar kerang': 'cara tukar kerang', 'Metode pembayaran': 'metode pembayaran', 'Syarat kerang': 'syarat kerang', 'Harga & nilai tukar': 'harga', 'Cara masuk': 'cara masuk akun' };

function botReply(q) {
  const t = ' ' + q.toLowerCase() + ' ';
  let best = null, score = 0;
  KB.forEach(e => { const s = e.k.reduce((n, w) => n + (t.includes(w) ? 1 : 0), 0); if (s > score) { score = s; best = e; } });
  if (!best) return { text: 'Maaf, saya belum paham pertanyaan itu. Coba pilih topik di bawah, atau tanyakan langsung ke admin lewat WhatsApp.', wa: true };
  return { text: best.a(), go: best.go };
}
function addMsg(who, html) {
  const log = $('#chat-log'), d = document.createElement('div');
  d.className = 'msg ' + who; d.innerHTML = html; log.appendChild(d); log.scrollTop = log.scrollHeight; return d;
}
function ask(q) {
  addMsg('me', esc(q));
  const typing = addMsg('bot typing', 'Mengetik…');
  setTimeout(() => {
    typing.remove();
    const r = botReply(q);
    let h = esc(r.text);
    if (r.go) h += `<br><button type="button" class="go" data-go="${r.go[0]}">${esc(r.go[1])}</button>`;
    if (r.wa) h += `<br><a target="_blank" rel="noopener" href="${waLink('Halo Shellora, saya butuh bantuan.')}">Chat admin di WhatsApp</a>`;
    addMsg('bot', h);
  }, 450);
}
let chatStarted = false;
function openChat() {
  $('#chat-panel').hidden = false; $('#chat-fab').setAttribute('aria-expanded', 'true'); $('#chat-fab').hidden = true;
  if (!chatStarted) {
    chatStarted = true;
    addMsg('bot', 'Halo! Saya asisten Shellora. Bingung cara pakai aplikasi ini? Pilih topik di bawah atau tulis pertanyaanmu.');
    $('#chat-chips').innerHTML = CHIPS.map(c => `<button type="button">${esc(c)}</button>`).join('');
  }
  setTimeout(() => $('#chat-input').focus(), 80);
}
function closeChat() {
  const p = $('#chat-panel'); if (p.hidden) return;
  p.hidden = true; $('#chat-fab').hidden = false; $('#chat-fab').setAttribute('aria-expanded', 'false');
}
$('#chat-fab').addEventListener('click', openChat);
$('#chat-close').addEventListener('click', closeChat);
$('#chat-chips').addEventListener('click', e => { const b = e.target.closest('button'); if (b) ask(CHIP_Q[b.textContent] || b.textContent); });
$('#chat-form').addEventListener('submit', e => {
  e.preventDefault(); const i = $('#chat-input'), v = i.value.trim(); if (!v) return; i.value = ''; ask(v);
});

/* =====================================================================
   Mulai
   ===================================================================== */
function hideSplash() {
  const s = $('#splash'); if (!s) return;
  s.classList.add('out'); setTimeout(() => s.remove(), 700);
}
$('#skip').addEventListener('click', hideSplash);
setTimeout(hideSplash, 3400);

(async function init() {
  try {
    const saved = JSON.parse(localStorage.getItem('shellora_session') || 'null');
    if (saved && saved.token) { S.token = saved.token; S.user = saved.user; }
  } catch (_) { /* abaikan */ }
  updateUserUI(); renderStatic(); render(location.hash.slice(1) || 'home');

  const cfg = await api('config');
  if (cfg.ok && cfg.config) { S.cfg = cfg.config; renderStatic(); }

  if (S.token) {
    const me = await api('me');
    if (me.ok) { S.user = me.user; saveSession(); updateUserUI(); }
    else if (me.error && /sesi/i.test(me.error)) { clearSession(); updateUserUI(); render(location.hash.slice(1) || 'home'); }
  }
})();

})();
