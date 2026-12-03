// Lig sistemi (istemci): oyuncunun ligi, puanı, galibiyet/yenilgisi sunucuda (lig.php, PostgreSQL). Puanı ve lig atlamayı
// sunucu hesaplar; burası eşleşme ister (rstart), sonucu bildirir (rfinish / rquit), rozeti ve ESC'deki lig bilgisini çizer.
// Çevrimdışı (yalnız yerelde ?nosave=1 ya da uygulamada "Giriş yapmadan oyna"): aynı kurallar tarayıcıda, hiçbir şey kaydedilmez.

const CFG = window.LEAGUE_CFG || { leagues: { 1: { id: 1, name: 'Çaylak' } }, last: 10, win: 3, promote: 100 };
export const LEAGUES = CFG.leagues;
export const SIDE_REWARD = 0;   // eski görevler (missions.js, kapalı) için
const $ = (id) => document.getElementById(id);

// ---------- sunucu isteği ----------
// Sitede: fetch('lig.php') + oturum çerezi. Android uygulamasında: MainActivity'nin GDMNet köprüsü (sayfa https://appassets…,
// site http → fetch karışık içerik/CORS'a takılır); oturum X-App-Token anahtarıyla (localStorage grm_token).
const TOKEN_KEY = 'grm_token';
function getToken() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* yok */ } }
let netSeq = 0;
const netWait = new Map();
window.__netDone = (id, status, text) => { const f = netWait.get(id); if (f) { netWait.delete(id); f({ status, text }); } };
// döner { status, json }; bağlantı yoksa hata fırlatır
async function http(method, query, body) {
  if (window.GDMNet) {
    const id = String(++netSeq);
    const r = await new Promise((res) => { netWait.set(id, res); window.GDMNet.req(id, method, (window.APP_API || 'lig.php') + query, body || '', getToken()); });
    if (!r.status) throw new Error('bağlantı yok');
    return { status: r.status, json: JSON.parse(r.text) };
  }
  const r = await fetch('lig.php' + query, method === 'POST'
    ? { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body }
    : { credentials: 'same-origin' });
  return { status: r.status, json: await r.json() };
}

export function fmtTime(ms) {
  const s = Math.max(0, ms) / 1000;
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
}

// çevrimdışı rakip adları (sunucuda sahte oyuncular players.bot)
const OFF_NAMES = ['NeonKurt', 'serkan_34', 'GeceAvcı', 'drift_king7', 'ece.kaya', 'TurboŞahin', 'viperx', 'mert.1907', 'Palmiye Reis', 'apexrunner'];

export class League {
  constructor(game) {
    this.g = game;
    this.offline = !window.PLAYER;
    this.me = window.PLAYER || this.guest();
    this.last = CFG.last; this.win = CFG.win; this.promote = CFG.promote;
  }
  guest() { return { username: window.APP ? 'Sürücü' : 'Misafir', league: 1, points: 0, wins: 0, losses: 0, rank: null, leaguePlayers: null }; }
  leagueName(id) { return (LEAGUES[id] || LEAGUES[1]).name; }

  async api(a, data = {}) {
    try {
      const r = await http('POST', '', JSON.stringify({ a, ...data }));
      if (r.status === 401) this.g.hud.notify(window.APP ? 'Oturumun kapanmış: sonuçların kaydedilmiyor. Menüden çıkış yapıp yeniden giriş yap.' : 'Oturumun kapanmış: sonuçların kaydedilmiyor. Sayfayı yenileyip yeniden giriş yap.', 8);
      return r.json;
    } catch (e) {
      return { ok: false, error: 'Sunucuya ulaşılamadı.' };
    }
  }
  applyMe(me) { if (me) { this.me = me; this.updateBadge(); } }

  // ---------- yarış ----------
  // eşleşme: { ok, id, track, opponent: { name, league, points, wins, losses, skill } }
  async startRace() {
    if (this.offline) {
      const me = this.me, hard = (this.offRaces = (this.offRaces || 0) + 1) % 3 === 0;   // her 3. yarış zor rakip (sunucuyla aynı)
      return { ok: true, id: -1, track: (me.league - 1) * 3 + 1 + Math.floor(Math.random() * 3), opponent: {
        name: OFF_NAMES[Math.floor(Math.random() * OFF_NAMES.length)], league: me.league, points: 3 * Math.floor(Math.random() * 30),
        wins: Math.floor(Math.random() * 40), losses: Math.floor(Math.random() * 40), bot: true, hard,
        skill: hard ? (me.league >= 9 ? 1.1 : me.league >= 6 ? 1.06 : me.league >= 3 ? 1.03 : 1) : Math.min(1, Math.max(0, 0.05 + (me.league - 1) * 0.1 + (Math.random() - 0.5) * 0.1)) } };
    }
    return this.api('rstart');
  }
  // sonuç: { ok, won, points, levelUp: { from, to } | null, me } ya da { ok: false, error }
  async finishRace(id, won, ms) {
    if (this.offline) {
      const me = this.me;
      let levelUp = null;
      if (won) {
        me.wins++; me.points += this.win;
        if (me.points > this.promote && me.league < this.last) { levelUp = { from: me.league, to: me.league + 1 }; me.league++; me.points = 0; }
      } else me.losses++;
      this.updateBadge();
      return { ok: true, won, points: won ? this.win : 0, levelUp, note: window.APP ? 'Giriş yapmadan oynuyorsun: sonuç kaydedilmedi.' : 'Çevrimdışı test: sonuç kaydedilmedi.' };
    }
    const j = await this.api('rfinish', { id, won: !!won, ms });
    if (j.ok) this.applyMe(j.me);
    return j;
  }
  quitRace(id) {
    if (this.offline) { this.me.losses++; this.updateBadge(); return; }
    if (id) this.api('rquit').then((j) => { if (j.ok) this.applyMe(j.me); });
  }
  // eski görevler (missions.js, kapalı) çağırırsa
  failMission() {}

  // ---------- Android uygulaması: giriş / kayıt ----------
  // Kayıtlı anahtar geçerliyse doğrudan girer; değilse giriş/kayıt penceresi (ya da "Giriş yapmadan oyna"). Girince/geçince çözülür.
  async appAuth() {
    let err = '';
    if (getToken()) {
      try {
        const r = await http('GET', '?a=me');
        if (r.json.ok && r.json.me) { this.loginOk(r.json.me); return; }
        if (r.status === 401) setToken(''); else err = r.json.error || 'Sunucu hatası.';
      } catch (e) { err = 'Sunucuya ulaşılamadı. İnternet bağlantını kontrol et.'; }
    }
    return new Promise((done) => this.showLogin(done, err));
  }
  loginOk(me) { this.me = me; this.offline = false; this.updateBadge(); }
  showLogin(done, err = '') {
    const box = $('applogin'), form = $('alform'), user = $('aluser'), pass = $('alpass'), msg = $('alerr'), go = $('algo');
    let mode = 'login', busy = false;
    const setMode = (m) => {
      mode = m;
      box.querySelectorAll('.al-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.m === m));
      go.textContent = m === 'login' ? 'Giriş yap' : 'Kayıt ol';
      pass.autocomplete = m === 'login' ? 'current-password' : 'new-password';
      msg.textContent = '';
    };
    box.querySelectorAll('.al-tabs button').forEach((b) => { b.onclick = () => setMode(b.dataset.m); });
    setMode('login');
    msg.textContent = err;
    const finish = () => { box.classList.add('hidden'); document.activeElement?.blur?.(); done(); };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      const u = user.value.trim(), p = pass.value;
      if (u.length < 3) { msg.textContent = 'Kullanıcı adı en az 3 karakter olmalı.'; return; }
      if (p.length < 6) { msg.textContent = 'Şifre en az 6 karakter olmalı.'; return; }
      busy = true; go.disabled = true; msg.textContent = mode === 'login' ? 'Giriş yapılıyor…' : 'Hesap açılıyor…';
      try {
        const j = (await http('POST', '', JSON.stringify({ a: mode, u, p, app: 1 }))).json;
        if (j.ok && j.token) { setToken(j.token); pass.value = ''; this.loginOk(j.me); finish(); }
        else msg.textContent = j.error || 'Sunucu hatası.';
      } catch (e2) { msg.textContent = 'Sunucuya ulaşılamadı. İnternet bağlantını kontrol et.'; }
      busy = false; go.disabled = false;
    };
    $('alguest').onclick = () => { this.offline = true; this.me = this.guest(); finish(); };
    box.classList.remove('hidden');
  }
  async appLogout() {
    if (getToken()) { try { await http('POST', '', JSON.stringify({ a: 'logout' })); } catch (e) { /* bağlantı yok: anahtar yine silinir */ } }
    setToken('');
    this.offline = true;
    this.me = this.guest();
    this.updateBadge();
  }

  // ---------- arayüz ----------
  // sağ üst rozet: lig + puan + galibiyet/yenilgi
  updateBadge() {
    const el = $('leaguebadge'); if (!el) return;
    const me = this.me, last = me.league >= this.last;
    el.innerHTML = `<b>${esc(this.leagueName(me.league).toLocaleUpperCase('tr'))} LİGİ</b><small>${me.points}${last ? ' puan' : ` / ${this.promote} puan`}</small><small>${me.wins} G · ${me.losses} Y</small>`;
  }
  // ESC penceresi: oyuncunun lig durumu (açılınca sunucudan tazelenir)
  async showRank() {
    const el = $('prank'); if (!el) return;
    this.renderRank(el);
    if (this.offline) return;
    try {
      const j = (await http('GET', '?a=me')).json;
      if (j.ok && j.me) { this.applyMe(j.me); this.renderRank(el); }
    } catch (e) { /* bağlantı yok: eldeki bilgi */ }
  }
  renderRank(el) {
    const me = this.me, last = me.league >= this.last;
    el.innerHTML = `<div class="pr-head">${esc(me.username)} · <b>${esc(this.leagueName(me.league))} Ligi</b>${this.offline ? ` <i>(${window.APP ? 'giriş yapılmadı' : 'çevrimdışı test'})</i>` : ''}</div>` +
      `<div class="pr-grid"><span>Puan</span><b>${me.points}${last ? '' : ` / ${this.promote} <i>(${this.promote}'ü geçince üst lig)</i>`}</b>` +
      `<span>Galibiyet / yenilgi</span><b>${me.wins} / ${me.losses}</b>` +
      (me.rank ? `<span>Ligdeki sıran</span><b>${me.rank}. <i>/ ${me.leaguePlayers} oyuncu</i></b>` : '') + '</div>' +
      (this.offline ? `<div class="pr-note">${window.APP ? 'Giriş yapmadan oynuyorsun: sonuçlar kaydedilmez. Kaydetmek için menüden "Giriş yap"a bas.' : 'Çevrimdışı test: sonuçlar kaydedilmiyor.'}</div>` : '');
  }
}

function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
