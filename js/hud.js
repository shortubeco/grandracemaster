// HUD: mini harita, yıldızlar, para, can, hız, radyo, mesajlar
import { formatMoney, clamp } from './util.js';
import { fmtTime } from './league.js';
import { XS, ZS, ISLAND, PIERS, FINGER, BRIDGE, AIRPORT_RW } from './world.js';
import { nearestNode, shortestPath, nearestEdge } from './traffic.js';

// nokta–doğru parçası uzaklığı
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / L2, 0, 1);
  return Math.hypot(ax + dx * t - px, az + dz * t - pz);
}
// en kısa yol (traffic.js shortestPath gibi), bad(node) olan kavşaklardan geçmeden; ilk adımda noFirst'e gidilmez
// (geldiği caddeden geri dönmek = U dönüşü); ulaşılamazsa null
function pathAvoid(w, fromId, toId, bad, noFirst = -1) {
  const N = w.nodes.length;
  const dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), done = new Uint8Array(N);
  dist[fromId] = 0;
  for (let it = 0; it < N; it++) {
    let u = -1, bd = Infinity;
    for (let i = 0; i < N; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
    if (u < 0 || u === toId) break;
    done[u] = 1;
    const nu = w.nodes[u];
    for (const a of nu.adj) {
      const nv = w.nodes[a.to];
      if (bad(nv) || (u === fromId && a.to === noFirst)) continue;
      const d = Math.hypot(nv.x - nu.x, nv.z - nu.z);
      if (dist[u] + d < dist[a.to]) { dist[a.to] = dist[u] + d; prev[a.to] = u; }
    }
  }
  if (!isFinite(dist[toId])) return null;
  const path = [];
  for (let v = toId; v !== -1; v = prev[v]) path.unshift(v);
  return { ids: path, len: dist[toId] };
}

const X0 = -600, Z0 = -600, MW = 960, MH = 1400;   // Palmera City + liman + Isla Faro
const $ = (id) => document.getElementById(id);

export class HUD {
  constructor(game) {
    this.game = game;
    this.el = {
      stars: $('stars'), money: $('money'), hp: $('hpfill'), clock: $('clock'), speedo: $('speedo'), speed: $('speed'),
      veh: $('vehname'), radio: $('radioname'), objective: $('objective'), notify: $('notify'), big: $('big'),
      bigT: $('bigtitle'), bigS: $('bigsub'), bigN: $('bignote'), prompt: $('prompt'), card: $('missioncard'), timer: $('mtimer'),
      radioPop: $('radiopop'), mapWrap: $('bigmap'),
      mreward: $('mreward'), mrMoney: $('mrmoney'), mrTime: $('mrtime'),
    };
    this.mini = $('minimap'); this.mctx = this.mini.getContext('2d');
    this.bigCanvas = $('bigmapcanvas'); this.bctx = this.bigCanvas.getContext('2d');
    this.mapImg = this.renderMap();
    this.shownMoney = game.money;
    this.route = null; this.routeT = 0;
    this.textT = 0;
    this.starFlashT = 0;
    this.el.stars.innerHTML = '<small>ARANIYOR</small>' + '<span>★</span>'.repeat(5);
    this.starEls = [...this.el.stars.querySelectorAll('span')];
  }

  renderMap() {
    const w = this.game.world;
    const c = document.createElement('canvas'); c.width = MW; c.height = MH;
    const g = c.getContext('2d');
    const P = (x, z) => [x - X0, z - Z0];
    const rect = (x0, z0, x1, z1, col) => { g.fillStyle = col; const [a, b] = P(x0, z0); g.fillRect(a, b, x1 - x0, z1 - z0); };
    g.fillStyle = '#123c5c'; g.fillRect(0, 0, MW, MH);
    rect(-540, -540, 290, 440, '#3b3a46');
    rect(197, -540, 300, 440, '#c9ad74');
    rect(ISLAND.x0, ISLAND.z0, ISLAND.x1, ISLAND.z1, '#45444f');
    rect(AIRPORT_RW.x0, AIRPORT_RW.z0, AIRPORT_RW.x1, AIRPORT_RW.z1, '#26262c');   // havaalanı pisti
    rect(-540, -540, 197, -447, '#2f5a33'); rect(-540, -447, -470, 440, '#2f5a33');
    rect(187, -447, 197, 440, '#d9cbb8');
    rect(-450, 367, 197, 440, '#55545e');
    for (const p of PIERS) rect(p - 3, 440, p + 3, 492, '#7a5a3a');
    rect(FINGER.x0, FINGER.z0, FINGER.x1, FINGER.z1, '#7a5a3a');
    for (const b of w.blocks) rect(b.x0, b.z0, b.x1, b.z1, b.type === 'park' ? '#2f6a35' : '#5a5966');
    // binalar
    g.fillStyle = '#2a2933';
    for (const bx of w.boxes) if (bx.tag === 'bld' || bx.tag === 'cont') { const [a, b] = P(bx.x0, bx.z0); g.fillRect(a, b, bx.x1 - bx.x0, bx.z1 - bx.z0); }
    // yollar
    g.strokeStyle = '#a4a3b3'; g.lineCap = 'square';
    for (const e of w.edges) {
      const A = w.nodes[e.a], B = w.nodes[e.b];
      g.lineWidth = e.hw * 2;
      g.beginPath(); g.moveTo(...P(A.x, A.z)); g.lineTo(...P(B.x, B.z)); g.stroke();
    }
    g.strokeStyle = '#cfcfdc'; g.lineWidth = 22;
    g.beginPath(); g.moveTo(...P(BRIDGE.x, BRIDGE.z0)); g.lineTo(...P(BRIDGE.x, BRIDGE.z1)); g.stroke();
    // simgeler
    const poi = w.poi;
    const icon = (p, txt, col) => { if (!p) return; const [a, b] = P(p.x, p.z); g.fillStyle = col; g.beginPath(); g.arc(a, b, 9, 0, 7); g.fill(); g.fillStyle = '#fff'; g.font = 'bold 12px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, a, b + 1); };
    icon(poi.hospital, '+', '#e8344f'); icon(poi.police, 'P', '#2f6bff'); icon(poi.garage, 'G', '#ff2fa8');
    void XS; void ZS;
    return c;
  }

  // ---------- olaylar ----------
  notify(text, dur = 3) {
    const n = document.createElement('div'); n.className = 'toast'; n.textContent = text;
    this.el.notify.appendChild(n);
    setTimeout(() => n.classList.add('out'), dur * 1000);
    setTimeout(() => n.remove(), dur * 1000 + 600);
  }
  hint(text, dur = 0.3) { this.hintText = text; this.hintT = dur; this.textT = 0; }
  big(title, sub = '', color = '#fff', dur = 3.5, note = '') {
    const e = this.el;
    e.bigT.textContent = title; e.bigS.textContent = sub; e.bigT.style.color = color;
    e.bigN.textContent = note; e.bigN.style.display = note ? 'block' : 'none';
    e.big.style.animationDuration = Math.max(3.4, dur) + 's';   // uzun gösterim (ör. not satırı okunsun)
    e.big.classList.remove('show'); void e.big.offsetWidth; e.big.classList.add('show');
    clearTimeout(this._bigTO); this._bigTO = setTimeout(() => e.big.classList.remove('show'), dur * 1000);
  }
  mission(name, intro) {
    const e = this.el.card;
    e.innerHTML = `<div class="mc-title">${name}</div><div class="mc-text">${intro}</div>`;
    e.classList.add('show');
    clearTimeout(this._cardTO); this._cardTO = setTimeout(() => e.classList.remove('show'), 11000);
  }
  objective(text) { this.el.objective.textContent = text; this.el.objective.style.display = text ? 'block' : 'none'; this.route = null; this.routeT = 0; }
  radio(name) {
    const e = this.el.radioPop; e.textContent = '📻 ' + name;
    e.classList.remove('show'); void e.offsetWidth; e.classList.add('show');
    clearTimeout(this._rTO); this._rTO = setTimeout(() => e.classList.remove('show'), 2200);
  }
  flashStars() { this.starFlashT = 2; this.game.audio?.jingle('wanted'); }

  // ---------- kare güncellemesi ----------
  update(dt) {
    const g = this.game, P = g.player, e = this.el;
    this.textT -= dt;
    // para animasyonu
    this.shownMoney += (g.money - this.shownMoney) * Math.min(1, dt * 6);
    if (Math.abs(g.money - this.shownMoney) < 1) this.shownMoney = g.money;
    if (this.textT <= 0) {
      this.textT = 0.1;
      e.money.textContent = formatMoney(this.shownMoney);
      e.hp.style.width = clamp(P.health, 0, 100) + '%';
      e.hp.style.background = P.health < 30 ? '#ff3b4f' : '#4cff7a';
      e.clock.textContent = g.env.timeString;
      if (P.vehicle) {
        e.speedo.style.display = 'block';
        e.speed.textContent = Math.round(P.vehicle.speedKmh);
        e.veh.textContent = P.vehicle.cfg.name + (P.vehicle.health < P.vehicle.cfg.hp * 0.3 ? ' · hasarlı' : '');
      } else e.speedo.style.display = 'none';
      const mt = g.missions.timer;
      if (mt != null) { e.timer.style.display = 'block'; e.timer.textContent = `${Math.floor(mt / 60)}:${String(Math.floor(mt % 60)).padStart(2, '0')}`; e.timer.classList.toggle('urgent', mt < 10); }
      else e.timer.style.display = 'none';
      // lig görevi: azalan ödül + geçen süre (yardım görevlerinde yalnız süre)
      const run = g.missions.run;
      if (run) {
        e.mreward.style.display = 'block';
        e.mrMoney.style.display = run.league ? '' : 'none';
        if (run.league) {
          e.mrMoney.textContent = formatMoney(run.reward);
          e.mrMoney.classList.toggle('low', run.reward < run.league.start * 0.25);
        }
        e.mrTime.textContent = '⏱ ' + fmtTime(run.t * 1000);
      } else e.mreward.style.display = 'none';
      const pr = (this.hintT > 0 && this.hintText) || g.missions.prompt || g.player.prompt;
      e.prompt.textContent = pr || ''; e.prompt.style.display = pr ? 'block' : 'none';
    }
    this.hintT = (this.hintT || 0) - dt;
    // yıldızlar
    this.starFlashT = Math.max(0, this.starFlashT - dt);
    const pol = g.police;
    const blink = (pol.level > 0 && !pol.seen && pol.unseenT > 1) || this.starFlashT > 0;
    const on = !blink || Math.floor(g.time * 4) % 2 === 0;
    this.starEls.forEach((s, i) => { s.className = i < pol.level ? (on ? 'on' : 'dim') : ''; });
    // yıldızlar yalnızca polis ararken görünür (canlarla karışmasın)
    this.el.stars.style.display = pol.level > 0 ? '' : 'none';
    this.drawMinimap(dt);
    if (g.mapOpen) this.drawBigMap();
  }

  computeRoute() {
    const g = this.game, o = g.missions.objective;
    if (!o || o.kind === 'water') { this.route = null; return; }
    const w = g.world, P = g.player.pos;
    // hedefin kendi rotası varsa (Drift Park: köşe noktaları) GPS onu izler — en yakın kavşağa giden kısa yol
    // park yerini geçip geri döndürüyordu
    if (o.path) { this.route = this.parkRoute(o, P); return; }
    const a = nearestNode(w, P.x, P.z), b = nearestNode(w, o.x, o.z);
    const path = shortestPath(w, a.id, b.id).map((id) => [w.nodes[id].x, w.nodes[id].z]);
    this.route = [[P.x, P.z], ...path, [o.x, o.z]];
  }

  // Drift Park GPS'i. Araç rotanın kalan bir parçası üstündeyse (cadde yarı genişliği ~12 m) çizgi sabit köşelerden geçer.
  // Rotadan çıkınca sokak ağıyla (en kısa yol) rotanın sıradaki noktasına döner; o nokta park yeriyse, park yerinin
  // gerisindeki kavşağa (o.approach) gider ki park yerine doğru yönden gelinsin. (2026-11-29: önceden araçtan sıradaki
  // köşeye / park yerine dümdüz çizgi çekiliyordu, rotadan çıkınca binaların üstünden geçiyordu.)
  parkRoute(o, P) {
    const w = this.game.world;
    const Q = [...o.path, [o.x, o.z]];
    let prev = o.from || [P.x, P.z];
    for (let i = 0; i < Q.length; i++) {
      if (segDist(P.x, P.z, prev[0], prev[1], Q[i][0], Q[i][1]) < 12) return [[P.x, P.z], ...Q.slice(i)];
      prev = Q[i];
    }
    // hedef adayları: kalan her köşe (sonrası sabit rota) ve park yerinin gerisindeki kavşak (sonrası park yeri);
    // toplamı en kısa olan seçilir (yalnız sıradaki köşeye gitmek sonraki köşeden geçip geri döndürüyordu)
    const tails = Q.map((_, k) => { let L = 0; for (let j = k + 1; j < Q.length; j++) L += Math.hypot(Q[j][0] - Q[j - 1][0], Q[j][1] - Q[j - 1][1]); return L; });
    const targets = o.path.map((pt, k) => ({ node: nearestNode(w, pt[0], pt[1]), rest: Q.slice(k + 1), tail: tails[k] }));
    if (o.approach) { const n = nearestNode(w, o.approach[0], o.approach[1]); targets.push({ node: n, rest: [Q[Q.length - 1]], tail: Math.hypot(n.x - o.x, n.z - o.z) }); }
    if (!targets.length) targets.push({ node: nearestNode(w, o.x, o.z), rest: [Q[Q.length - 1]], tail: 0 });
    // yasak şerit: park yerinin gidiş yönündeki ötesi (drift.js "Park yerini geçtin" bölgesi) — oradaki kavşaklardan geçilmez
    // (2026-11-29: GPS o kavşaktan geçip geri dönüyordu → haritada T şekli, girince de oyun başarısız)
    const B = o.ban;
    const bad = B ? (n) => { const px = n.x - o.x, pz = n.z - o.z; return px * B.x + pz * B.z > B.d && Math.abs(px * B.z - pz * B.x) < 12; } : () => false;
    const v = this.game.player.vehicle, h = v ? v.heading : this.game.player.heading || 0;
    const e = nearestEdge(w, P.x, P.z, Math.sin(h), Math.cos(h));
    let best = null;
    // bulunduğu caddenin iki ucundan da dene; arkadaki uç (U dönüşü) 200 m cezalı → öndeki kavşaktan blok dolaşmak (~160 m)
    // yeğlenir; çıkmaz sokakta ya da çok daha kısaysa geri döner (80 m'de çizgi konumların ~%30'unda geriyi gösteriyordu)
    const starts = e ? [[e.to, 0, e.from], [e.from, 200, e.to]] : [[nearestNode(w, P.x, P.z).id, 0, -1]];
    for (const [id, pen, other] of starts) {
      const n = w.nodes[id];
      if (bad(n)) continue;
      for (const T of targets) {
        // ilk adımda bulunulan caddeden geri dönülmez (o U dönüşüdür, cezalı diğer aday onu kapsar)
        const r = pathAvoid(w, id, T.node.id, bad, other);
        if (!r) continue;
        const cost = Math.hypot(n.x - P.x, n.z - P.z) + pen + r.len + T.tail;
        if (!best || cost < best.cost) best = { cost, ids: r.ids, rest: T.rest };
      }
    }
    if (!best) return [[P.x, P.z], ...Q];
    const pts = best.ids.map((id) => [w.nodes[id].x, w.nodes[id].z]);
    return [[P.x, P.z], ...pts, ...best.rest];
  }

  drawMinimap(dt) {
    const g = this.game, ctx = this.mctx, W = this.mini.width, H = this.mini.height;
    const P = g.player.pos;
    const f = g.camForward;
    const theta = -Math.PI / 2 - Math.atan2(f.z, f.x);
    const spd = g.player.vehicle ? g.player.vehicle.speed : 0;
    this.zoom = (this.zoom || 1.3) + ((spd > 20 ? 0.75 : spd > 8 ? 1.0 : 1.4) - (this.zoom || 1.3)) * Math.min(1, dt * 2);
    const z = this.zoom * (W / 220);
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    ctx.beginPath(); ctx.arc(W / 2, H / 2, W / 2, 0, 7); ctx.clip();
    ctx.fillStyle = '#123c5c'; ctx.fillRect(0, 0, W, H);
    ctx.translate(W / 2, H / 2); ctx.rotate(theta); ctx.scale(z, z);
    ctx.drawImage(this.mapImg, -(P.x - X0), -(P.z - Z0));
    // rota
    this.routeT -= dt;
    if (this.routeT <= 0) { this.routeT = 1.2; this.computeRoute(); }
    if (this.route) {
      ctx.strokeStyle = '#ffd93d'; ctx.lineWidth = 4 / z * 1.4; ctx.lineJoin = 'round';
      ctx.beginPath();
      this.route.forEach(([x, zz], i) => { const px = x - P.x, pz = zz - P.z; i ? ctx.lineTo(px, pz) : ctx.moveTo(px, pz); });
      ctx.stroke();
    }
    // arama bölgesi
    const pol = g.police;
    if (pol.level > 0 && !pol.seen) {
      ctx.fillStyle = 'rgba(80,120,255,0.18)'; ctx.strokeStyle = 'rgba(120,160,255,0.6)'; ctx.lineWidth = 2 / z;
      ctx.beginPath(); ctx.arc(pol.lastKnown.x - P.x, pol.lastKnown.z - P.z, 50 + pol.level * 15, 0, 7); ctx.fill(); ctx.stroke();
    }
    ctx.restore();
    // blipler (dönmeyen ikonlar)
    const cos = Math.cos(theta), sin = Math.sin(theta);
    const R = W / 2 - 8;
    const blip = (x, zz, col, size = 4, label, clampEdge = false, shape = 'dot') => {
      const rx = (x - P.x) * z, rz = (zz - P.z) * z;
      let sx = rx * cos - rz * sin, sy = rx * sin + rz * cos;
      const d = Math.hypot(sx, sy);
      if (d > R) { if (!clampEdge) return; sx *= R / d; sy *= R / d; }
      ctx.fillStyle = col;
      if (shape === 'sq') ctx.fillRect(W / 2 + sx - size, H / 2 + sy - size, size * 2, size * 2);
      else { ctx.beginPath(); ctx.arc(W / 2 + sx, H / 2 + sy, size, 0, 7); ctx.fill(); }
      if (label) { ctx.fillStyle = '#000'; ctx.font = `bold ${size * 1.4}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, W / 2 + sx, H / 2 + sy + 1); }
    };
    const flash = Math.floor(g.time * 6) % 2;
    for (const v of g.vehicles) {
      if (v.driver === 'player') continue;
      if ((v.ai && v.ai.isCop) || v.copCar) blip(v.pos.x, v.pos.z, flash ? '#ff3040' : '#3060ff', 3.5);
    }
    for (const c of g.peds) if (c.role === 'cop' && c.state !== 'dead') blip(c.pos.x, c.pos.z, flash ? '#3060ff' : '#ff3040', 2.5);
    if (pol.heli) blip(pol.heli.pos.x, pol.heli.pos.z, '#7fa0ff', 5, 'H', true);
    // yarış: finiş (damalı kare) ve rakip (kırmızı nokta; uzaktaysa kenarda)
    const RC = g.race;
    if (RC?.active && RC.track) {
      blip(RC.track.finish.x, RC.track.finish.z, '#ffd21a', 7, 'F', true, 'sq');
      if (RC.bot && !RC.bot.wrecked) blip(RC.bot.pos.x, RC.bot.pos.z, '#ff3b3b', 5, null, true);
    }
    for (const b of g.missions.blips) blip(b.x, b.z, b.done ? '#bbbbbb' : b.color, 7, b.label, true);
    // oyuncu oku
    const hd = g.player.vehicle ? g.player.vehicle.heading : g.player.heading;
    const ax = Math.sin(hd), az = Math.cos(hd);
    const ang = Math.atan2(ax * sin + az * cos, ax * cos - az * sin);
    playerTri(ctx, W / 2, H / 2, ang + Math.PI / 2, 1);
    // kuzey işareti
    const nx = sin * R, ny = -cos * R;
    ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('K', W / 2 + nx, H / 2 + ny);
  }

  drawBigMap() {
    const g = this.game, c = this.bigCanvas, ctx = this.bctx;
    const W = c.clientWidth, H = c.clientHeight;
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
    document.querySelector('#bigmap .maphelp').textContent = 'Palmera City haritası · M ile kapat';
    const s = Math.min(W / MW, H / MH) * 0.95;
    const ox = (W - MW * s) / 2, oy = (H - MH * s) / 2;
    ctx.fillStyle = '#0b1622'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(this.mapImg, ox, oy, MW * s, MH * s);
    const T = (x, z) => [ox + (x - X0) * s, oy + (z - Z0) * s];
    const dot = (x, z, col, r, label) => { const [a, b] = T(x, z); ctx.fillStyle = col; ctx.beginPath(); ctx.arc(a, b, r, 0, 7); ctx.fill(); if (label) { ctx.fillStyle = '#000'; ctx.font = `bold ${r * 1.3}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(label, a, b + 1); } };
    if (this.route) {
      ctx.strokeStyle = '#ffd93d'; ctx.lineWidth = 3; ctx.beginPath();
      this.route.forEach(([x, z], i) => { const [a, b] = T(x, z); i ? ctx.lineTo(a, b) : ctx.moveTo(a, b); }); ctx.stroke();
    }
    for (const b of g.missions.blips) {
      dot(b.x, b.z, b.done ? '#bbbbbb' : b.color, 11, b.label);
      if (!b.target) { const [a, bb] = T(b.x, b.z); ctx.fillStyle = '#fff'; ctx.font = 'bold 13px Arial'; ctx.textAlign = 'left'; ctx.fillText(MISSION_NAME(g, b) + (b.done ? ' ✓' : ''), a + 14, bb); }
    }
    // yarış: finiş ve rakip
    const R = g.race;
    if (R?.active && R.track) {
      dot(R.track.finish.x, R.track.finish.z, '#ffd21a', 11, 'F');
      if (R.bot && !R.bot.wrecked) dot(R.bot.pos.x, R.bot.pos.z, '#ff3b3b', 8);
    }
    // oyuncu: baktığı yönü gösteren ikizkenar üçgen (harita kuzey yukarı; dünya +z = ekran aşağı)
    const P = g.player.pos, [pa, pb] = T(P.x, P.z);
    const hd = g.player.vehicle ? g.player.vehicle.heading : g.player.heading;
    playerTri(ctx, pa, pb, Math.atan2(Math.cos(hd), Math.sin(hd)) + Math.PI / 2, 1.35);
    const labels = [['Şehir Merkezi', -40, -260], ['Otel Bölgesi', 140, -120], ['Palmera Beach', 250, 0], ['Liman', -150, 405], ['Havalimanı · Isla Faro', -250, 635], ['I-95 Otoyolu', -510, -100], ['Puente Coral', -420, 490], ['Eski Mahalle', -300, 0]];
    ctx.font = 'italic 900 16px Georgia, serif'; ctx.textAlign = 'center';
    for (const [t, x, z] of labels) { const [a, b] = T(x, z); ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillText(t, a + 1, b + 1); ctx.fillStyle = '#ffd1ec'; ctx.fillText(t, a, b); }
  }
}
// ikizkenar üçgen: tepe yerel -y yönünde, rot ile döndürülür
function playerTri(ctx, x, y, rot, s) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot); ctx.scale(s, s);
  ctx.fillStyle = '#ffffff'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.8 / s; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(0, -11); ctx.lineTo(6.5, 8); ctx.lineTo(-6.5, 8); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}
function MISSION_NAME(g, b) {
  const mk = g.missions.markers.find((m) => m.m.start.x === b.x && m.m.start.z === b.z);
  return mk ? mk.m.name : '';
}
