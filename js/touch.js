// Dokunmatik ekran kontrolleri (telefon / tablet; 2026-12-02, taslak: kullanıcı onayladı).
// Ekrandaki düğmeler klavye tuşu gibi davranır: basılı tutuldukça input.keys'te durur (oyun mantığı değişmez).
//   sol üst: ESC (menü), M (büyük harita) · sol alt: ← → direksiyon · sağ alt: Fren (Ctrl), İleri (↑), El freni (Space), Geri (↓)
// Parmak basılıyken düğmeden düğmeye kaydırılabilir (ör. ←'den →'ye). Aynı anda birkaç düğmeye basılabilir (Ctrl + ↑ + ← = burun etrafında dönme).
// Açılır: dokunmatik birincil işaretçi (pointer: coarse), uygulama (window.APP) ya da ?touch=1 (test). ?touch=0 kapatır.
const params = new URLSearchParams(location.search);
export const TOUCH = params.get('touch') === '1' || (params.get('touch') !== '0' && (!!window.APP || matchMedia('(pointer: coarse)').matches));

const ICON = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  map: '<path d="M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z"/><path d="M9 4v14M15 6v14"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  up: '<path d="M5 15l7-7 7 7"/>',
  down: '<path d="M5 9l7 7 7-7"/>',
  brake: '<circle cx="12" cy="12" r="8"/><path d="M9 12h6"/>',
  hb: '<circle cx="12" cy="12" r="8"/><path d="M12 7v6M12 16.5v.5"/>',
};
const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>`;
// [grup, tuş kodu, sınıf, simge, yazı, küçük yazı, erişilebilir ad]
const BUTTONS = [
  ['tl', 'Escape', 'tsq', 'menu', '', 'ESC', 'Menü'],
  ['tl', 'KeyM', 'tsq', 'map', '', 'M', 'Büyük harita'],
  ['bl', 'ArrowLeft', 'tsteer', 'left', '', '', 'Sola dön'],
  ['bl', 'ArrowRight', 'tsteer', 'right', '', '', 'Sağa dön'],
  ['br', 'ControlLeft', 'tped tbrake', 'brake', 'FREN', 'Ctrl', 'Fren'],
  ['br', 'ArrowUp', 'tped tgas', 'up', 'İLERİ', '', 'İleri'],
  ['br', 'Space', 'tped thb', 'hb', 'EL FRENİ', 'Space', 'El freni'],
  ['br', 'ArrowDown', 'tped', 'down', 'GERİ', '', 'Geri'],
];

export function setupTouch(game) {
  if (!TOUCH) return;
  document.body.classList.add('touch');
  const input = game.input;
  const pad = document.createElement('div');
  pad.id = 'touchpad';
  const groups = {};
  for (const g of ['tl', 'bl', 'br']) { groups[g] = document.createElement('div'); groups[g].className = 'tgrp t' + g; pad.appendChild(groups[g]); }
  for (const [g, code, cls, ic, label, sub, name] of BUTTONS) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'tbtn ' + cls; b.dataset.code = code; b.setAttribute('aria-label', name);
    b.innerHTML = svg(ic) + (label ? `<b>${label}</b>` : '') + (sub ? `<small>${sub}</small>` : '');
    groups[g].appendChild(b);
  }
  document.getElementById('hud').appendChild(pad);
  // dikey tutulunca uyarı (oyun yatay ekran için)
  const rot = document.createElement('div');
  rot.id = 'rotate';
  rot.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2"/><path d="M3 8a9 9 0 0 1 4-4M21 16a9 9 0 0 1-4 4"/></svg><div>Telefonu yan çevir</div>';
  document.body.appendChild(rot);

  // parmak → basılı tuş (kaydırınca düğme değişebilir)
  const held = new Map();   // pointerId → { code, el }
  const press = (id, el) => {
    const cur = held.get(id);
    if (cur && cur.el === el) return;
    if (cur) release(id);
    if (!el) return;
    const code = el.dataset.code;
    held.set(id, { code, el });
    el.classList.add('on');
    input.keys.add(code); input.pressed.add(code);
    if (navigator.vibrate) try { navigator.vibrate(8); } catch (e) { /* yok */ }
  };
  const release = (id) => {
    const cur = held.get(id); if (!cur) return;
    held.delete(id);
    cur.el.classList.remove('on');
    // aynı tuşu başka parmak hâlâ tutuyorsa bırakma
    for (const h of held.values()) if (h.code === cur.code) return;
    input.keys.delete(cur.code);
  };
  const btnAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest ? el.closest('#touchpad .tbtn') : null; };
  pad.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.tbtn'); if (!el) return;
    e.preventDefault();
    try { pad.setPointerCapture(e.pointerId); } catch (err) { /* yok */ }
    press(e.pointerId, el);
  });
  pad.addEventListener('pointermove', (e) => {
    if (!held.has(e.pointerId)) return;
    const el = btnAt(e.clientX, e.clientY);
    // yalnız aynı gruptaki düğmeye kayar (direksiyondan gaza geçmesin); ESC / M kaydırmayla basılmaz
    const cur = held.get(e.pointerId).el;
    if (el && el !== cur && el.parentNode === cur.parentNode && !el.classList.contains('tsq')) press(e.pointerId, el);
  });
  for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) pad.addEventListener(t, (e) => release(e.pointerId));
  pad.addEventListener('contextmenu', (e) => e.preventDefault());
  // menü / harita / sonuç paneli açılınca basılı kalan tuş kalmasın
  const releaseAll = () => { for (const id of [...held.keys()]) release(id); };
  addEventListener('blur', releaseAll);
  document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll(); });
  game.touchRelease = releaseAll;
  // Android uygulaması (tools/apk MainActivity): geri tuşu = ESC; uygulama arka plana geçince oyun duraklar
  window.__appBack = () => {
    if (!document.getElementById('applogin')?.classList.contains('hidden')) return;   // giriş penceresi: geri tuşu bir şey yapmaz
    if (game.mapOpen) { input.pressed.add('KeyM'); return; }
    input.pressed.add('Escape');
  };
  window.__appPause = () => { releaseAll(); if (game.state === 'play' && !game.paused && !game.overOpen) game.setPaused(true); else game.audio?.ctx?.suspend?.(); };

  // büyük harita: dokununca kapanır (M düğmesi haritanın altında kalır). Açtıktan sonraki 0,4 sn yok sayılır: M'ye dokunan
  // parmak kalkınca tarayıcının ürettiği tıklama artık açılmış haritanın üstüne düşüyor, harita hemen kapanıyordu (2026-12-03, kullanıcı)
  document.getElementById('bigmap').addEventListener('click', () => { if (game.mapOpen && performance.now() - (game.mapOpenedAt || 0) > 400) input.pressed.add('KeyM'); });

  // tarayıcıda: OYNA'ya basınca tam ekran + yatay (uygulamada gerek yok)
  if (!window.APP) document.getElementById('play').addEventListener('click', () => {
    const d = document.documentElement;
    const fs = d.requestFullscreen ? d.requestFullscreen({ navigationUI: 'hide' }) : null;
    Promise.resolve(fs).then(() => screen.orientation?.lock?.('landscape')).catch(() => {});
  });
}
