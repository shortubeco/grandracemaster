// Grand Race Master: iki kişilik yarış (2026-12-03, kullanıcı).
// Başlangıç çizgisinde iki araç yan yana → 3-2-1 → finişe ilk varan kazanır (sunucu: 3 puan, kaybeden 0; lig.php rfinish).
// Rota iki yarışçı için de aynı (2026-12-03, kullanıcı): her parkurun sabit köşeleri (via); rotadaki kavşaklardan ayrılan bütün
// sokaklar ve başlangıcın arkası konteynerlerle kapatılır (placeBlocks). Şehirde trafik, yaya, polis yok: yalnız iki yarışçı.
// İlk aşamada rakip sahte oyuncu: bu tarayıcıda RaceDriver (yapay zekâ) sürer, becerisi ligine göre (server/db.php botSkill).
// 2. aşamada gerçek rakip (Node.js WebSocket sunucusu) aynı yerleri kullanacak: rakibin aracı ağdan gelen konumla sürülecek.
// Kaybetme: rakip önce varırsa, araç hurdaya döner / denize düşerse, araçtan inersen, süre (5 dk) dolarsa, yarıştan çıkarsan.
import * as THREE from 'three';
import { clamp } from './util.js';
import { Driver, nearestEdge, nearestNode } from './traffic.js';
import { TOUCH } from './touch.js';

// parkurlar (sunucuda aynı id'ler: server/db.php TRACKS, en kısa makul süreyle).
// start: iki aracın ortası + yönü (h: 0 güney +z, π kuzey −z, π/2 doğu +x, −π/2 batı −x); araçlar şeritlere yan yana dizilir.
// via: rotanın döndüğü kavşaklar (sırayla; aralar düz cadde). finish: çizginin ortası; axis: yolun uzandığı eksen
// ('z': kuzey-güney cadde → çizgi x boyunca). hour/weather: her yarışta aynı.
// 2026-12-03 (kullanıcı): her lig 3 parkur (id 3L−2 … 3L), ligler arası farklı, lig yükseldikçe uzun: Çaylak ~650 m (2 viraj) →
// Efsane ~3,4 km (16–19 viraj). Rotalar yol ağında kendini kesmeyen yollar olarak üretildi (scratchpad gen.mjs): park bloğunun
// köşeleri kullanılmaz, kenar caddelere (Ocean Drive, I-95, kuzey ve liman caddesi, ada) en çok bir kez girilir (yanlarındaki
// açık alanlardan kestirme olmasın), alt liglerde viraj ≤ lig + 1. Sahil Dönüşü (U dönüşü) 5. ligde
export const TRACKS = [
  { id: 1, league: 1, name: 'İlk Tur', desc: '650 m · 2 viraj · köprü', start: { x: -60, z: 240, h: 0 }, via: [[-60, 360], [-460, 360]], finish: { x: -460, z: 490, axis: 'z' }, hour: 13 },
  { id: 2, league: 1, name: 'Palmiye Sokağı', desc: '640 m · 2 viraj', start: { x: -100, z: -280, h: Math.PI / 2 }, via: [[180, -280], [180, 40]], finish: { x: 140, z: 40, axis: 'x' }, hour: 17.6 },
  { id: 3, league: 1, name: 'Kısa Kaçamak', desc: '640 m · 2 viraj', start: { x: -60, z: -240, h: 0 }, via: [[-60, -120], [-460, -120]], finish: { x: -460, z: -240, axis: 'z' }, hour: 11 },
  { id: 4, league: 2, name: 'Neon Bulvarı', desc: '800 m · 3 viraj', start: { x: -260, z: -440, h: Math.PI / 2 }, via: [[-220, -440], [-220, 40], [-460, 40]], finish: { x: -460, z: 80, axis: 'z' }, hour: 15 },
  { id: 5, league: 2, name: 'Batı Rüzgârı', desc: '800 m · 3 viraj', start: { x: 100, z: -80, h: 0 }, via: [[100, -40], [-460, -40], [-460, -200]], finish: { x: -420, z: -200, axis: 'x' }, hour: 21.5 },
  { id: 6, league: 2, name: 'Merkez Turu', desc: '800 m · 3 viraj', start: { x: -60, z: -320, h: Math.PI }, via: [[-60, -440], [100, -440], [100, -40]], finish: { x: -20, z: -40, axis: 'x' }, hour: 12 },
  { id: 7, league: 3, name: 'Liman Yolu', desc: '1040 m · 4 viraj', start: { x: 60, z: -40, h: -Math.PI / 2 }, via: [[-220, -40], [-220, 40], [-60, 40], [-60, 360]], finish: { x: 140, z: 360, axis: 'x' }, hour: 16 },
  { id: 8, league: 3, name: 'Otel Sırası', desc: '1040 m · 4 viraj', start: { x: 100, z: 80, h: 0 }, via: [[100, 280], [20, 280], [20, 360], [-460, 360]], finish: { x: -460, z: 160, axis: 'z' }, hour: 10 },
  { id: 9, league: 3, name: 'Güney Hattı', desc: '1040 m · 3 viraj', start: { x: 60, z: 360, h: -Math.PI / 2 }, via: [[-300, 360], [-300, 40], [-460, 40]], finish: { x: -460, z: -160, axis: 'z' }, hour: 18.2 },
  { id: 10, league: 4, name: 'Kuzey Yıldızı', desc: '1280 m · 4 viraj', start: { x: 60, z: 40, h: -Math.PI / 2 }, via: [[-300, 40], [-300, -40], [20, -40], [20, -440]], finish: { x: 140, z: -440, axis: 'x' }, hour: 14 },
  { id: 11, league: 4, name: 'Gün Batımı', desc: '1280 m · 3 viraj', start: { x: -380, z: -80, h: 0 }, via: [[-380, 360], [100, 360], [100, 40]], finish: { x: 140, z: 40, axis: 'x' }, hour: 19 },
  { id: 12, league: 4, name: 'Dar Sokaklar', desc: '1280 m · 5 viraj', start: { x: -60, z: -80, h: Math.PI }, via: [[-60, -120], [100, -120], [100, -200], [-460, -200], [-460, -360]], finish: { x: -180, z: -360, axis: 'x' }, hour: 22 },
  // 5. lig — 2026-12-03 (kullanıcı): Ocean Drive'ın başından sonuna, caddenin sonunda U dönüşü, başlangıç çizgisinde biter.
  // turn: dönüş noktası (r m içine girmeden finiş sayılmaz); turnWall: caddenin ucunu kapatan duvar [x, z, yolun yönü x, z];
  // noBack: başlangıcın arkası kapatılmaz (finiş orada: araçlar çizgiyi geçip arkaya doğru yavaşlar)
  { id: 13, league: 5, name: 'Sahil Dönüşü', desc: 'Ocean Drive’ın sonunda U dönüşü, başlangıca geri · 1520 m', start: { x: 180, z: 320, h: Math.PI }, via: [[180, -440]],
    turn: { x: 180, z: -432, r: 16 }, turnWall: [180, -452, 0, -1], noBack: true, finish: { x: 180, z: 317, axis: 'z' }, hour: 19 },
  { id: 14, league: 5, name: 'Uzun Hat', desc: '1520 m · 4 viraj', start: { x: -340, z: -360, h: Math.PI / 2 }, via: [[180, -360], [180, -280], [20, -280], [20, 360]], finish: { x: -100, z: 360, axis: 'x' }, hour: 13 },
  { id: 15, league: 5, name: 'Otoyol Çıkışı', desc: '1520 m · 4 viraj', start: { x: -460, z: -400, h: 0 }, via: [[-460, -360], [180, -360], [180, -120], [-380, -120]], finish: { x: -380, z: -160, axis: 'z' }, hour: 17 },
  { id: 16, league: 6, name: 'Zikzak', desc: '1840 m · 10 viraj', start: { x: 180, z: 320, h: 0 }, via: [[180, 360], [20, 360], [20, 280], [-60, 280], [-60, 120], [100, 120], [100, -200], [-220, -200], [-220, -440], [-460, -440]], finish: { x: -460, z: -400, axis: 'z' }, hour: 20.5 },
  { id: 17, league: 6, name: 'Merkez Labirenti', desc: '1840 m · 7 viraj', start: { x: 20, z: -80, h: Math.PI }, via: [[20, -120], [180, -120], [180, -360], [20, -360], [20, -440], [-460, -440], [-460, -40]], finish: { x: -180, z: -40, axis: 'x' }, hour: 11 },
  { id: 18, league: 6, name: 'Okyanus Esintisi', desc: '1840 m · 5 viraj', start: { x: 140, z: -40, h: Math.PI / 2 }, via: [[180, -40], [180, -440], [-460, -440], [-460, 120], [-300, 120]], finish: { x: -300, z: 160, axis: 'z' }, hour: 16 },
  { id: 19, league: 7, name: 'Neon Gecesi', desc: '2160 m · 10 viraj', start: { x: 60, z: -40, h: -Math.PI / 2 }, via: [[-140, -40], [-140, 40], [-220, 40], [-220, -40], [-380, -40], [-380, -440], [-460, -440], [-460, 40], [-300, 40], [-300, 360]], finish: { x: -180, z: 360, axis: 'x' }, hour: 22 },
  { id: 20, league: 7, name: 'Şehir Turu', desc: '2160 m · 5 viraj', start: { x: 60, z: 200, h: Math.PI / 2 }, via: [[180, 200], [180, -440], [-460, -440], [-460, -40], [-300, -40]], finish: { x: -300, z: -240, axis: 'z' }, hour: 15 },
  { id: 21, league: 7, name: 'Fırtına Hattı', desc: '2160 m · 11 viraj', start: { x: -460, z: -80, h: 0 }, via: [[-460, 40], [20, 40], [20, 200], [100, 200], [100, 120], [180, 120], [180, 40], [100, 40], [100, -440], [-140, -440], [-140, -200]], finish: { x: -180, z: -200, axis: 'x' }, hour: 21, weather: 'rain' },
  { id: 22, league: 8, name: 'Büyük Döngü', desc: '2560 m · 15 viraj', start: { x: 180, z: -240, h: Math.PI }, via: [[180, -440], [100, -440], [100, -360], [-300, -360], [-300, -280], [-220, -280], [-220, -120], [-380, -120], [-380, 200], [-460, 200], [-460, 280], [-60, 280], [-60, 200], [100, 200], [100, 360]], finish: { x: 60, z: 360, axis: 'x' }, hour: 12 },
  { id: 23, league: 8, name: 'Kıvrımlı Yol', desc: '2560 m · 10 viraj', start: { x: -420, z: 40, h: Math.PI / 2 }, via: [[100, 40], [100, -360], [180, -360], [180, -440], [-60, -440], [-60, -120], [20, -120], [20, -40], [-380, -40], [-380, -360]], finish: { x: -340, z: -360, axis: 'x' }, hour: 18 },
  { id: 24, league: 8, name: 'Batı Kıyısı', desc: '2560 m · 10 viraj', start: { x: -220, z: -80, h: Math.PI }, via: [[-220, -120], [20, -120], [20, -200], [-60, -200], [-60, -280], [100, -280], [100, -40], [180, -40], [180, -360], [-460, -360]], finish: { x: -460, z: 240, axis: 'z' }, hour: 14 },
  { id: 25, league: 9, name: 'Ada Seferi', desc: '2940 m · 6 viraj · köprü ve ada', start: { x: -380, z: -240, h: Math.PI }, via: [[-380, -440], [180, -440], [180, 360], [-460, 360], [-460, 620], [-20, 620]], finish: { x: -20, z: 660, axis: 'z' }, hour: 17 },
  { id: 26, league: 9, name: 'Kuzey Labirenti', desc: '2960 m · 12 viraj', start: { x: -180, z: -280, h: Math.PI / 2 }, via: [[-140, -280], [-140, 40], [-300, 40], [-300, 280], [180, 280], [180, 360], [-380, 360], [-380, 280], [-460, 280], [-460, 200], [-380, 200], [-380, -440]], finish: { x: -260, z: -440, axis: 'x' }, hour: 10 },
  { id: 27, league: 9, name: 'Gece Maratonu', desc: '2960 m · 15 viraj', start: { x: 180, z: 80, h: Math.PI }, via: [[180, 40], [20, 40], [20, -200], [-140, -200], [-140, -280], [100, -280], [100, -440], [-460, -440], [-460, -280], [-300, -280], [-300, -200], [-380, -200], [-380, 40], [-60, 40], [-60, -120]], finish: { x: -180, z: -120, axis: 'x' }, hour: 22.5, weather: 'rain' },
  { id: 28, league: 10, name: 'Efsane Turu', desc: '3360 m · 19 viraj', start: { x: 60, z: 40, h: -Math.PI / 2 }, via: [[20, 40], [20, 280], [180, 280], [180, 360], [-300, 360], [-300, 280], [-60, 280], [-60, -40], [20, -40], [20, -280], [100, -280], [100, -440], [20, -440], [20, -360], [-60, -360], [-60, -280], [-300, -280], [-300, -200], [-460, -200]], finish: { x: -460, z: 160, axis: 'z' }, hour: 18.5 },
  { id: 29, league: 10, name: 'Palmera Maratonu', desc: '3360 m · 16 viraj', start: { x: -180, z: -120, h: -Math.PI / 2 }, via: [[-220, -120], [-220, 40], [180, 40], [180, -40], [100, -40], [100, -440], [-140, -440], [-140, -360], [20, -360], [20, -280], [-300, -280], [-300, -360], [-460, -360], [-460, -40], [-380, -40], [-380, 360]], finish: { x: -100, z: 360, axis: 'x' }, hour: 13 },
  { id: 30, league: 10, name: 'Son Sınav', desc: '3360 m · 18 viraj', start: { x: -220, z: -240, h: Math.PI }, via: [[-220, -280], [-380, -280], [-380, -440], [-460, -440], [-460, -120], [-300, -120], [-300, 40], [-140, 40], [-140, -120], [180, -120], [180, 120], [-60, 120], [-60, 280], [20, 280], [20, 200], [100, 200], [100, 360], [-380, 360]], finish: { x: -380, z: 240, axis: 'z' }, hour: 21.5 },
];
const MAX_TIME = 300;        // sn (sunucu RACE_MAX_MS)
const WRECK_DELAY = 2;       // araç patlayınca sonuç ekranına kadar (sn)
const DMG = 0.35;            // iki aracın aldığı hasar çarpanı (yarışta her sürtünme hurdaya çevirmesin)
const PLAYER_COLOR = '#f5f5f5', OPP_COLOR = '#e3262f';

// ---------- rakip yapay zekâsı ----------
// Parkurun rotasını (Race.route) izler; köşelerde açıya göre
// yavaşlar (fren mesafesini hesaplayarak), düzlükte becerisine göre en yüksek hıza çıkar. Direksiyon/gaz Driver.drive'dan.
// skill 0–1: en yüksek hız 30 → 63 m/s (108 → 227 km/sa), 90° virajda 9,5 → 14,5 m/s, fren 14 → 24 m/s².
class RaceDriver extends Driver {
  constructor(game, v, race, skill) {
    const e = nearestEdge(game.world, v.pos.x, v.pos.z, Math.sin(v.heading), Math.cos(v.heading));
    super(game, v, e.from, e.to, { ignoreLights: true });
    this.race = race; this.skill = skill;
    // skill > 1: zor rakip (server/db.php hardSkill) — aracı da güçlü (begin), en yüksek hızı ve viraj hızı biraz daha fazla
    const s1 = Math.min(1, skill), boost = Math.max(1, skill);
    this.vmax = (30 + 33 * s1) * boost; this.vt90 = (8.5 + 4 * s1) * (1 + (boost - 1) * 0.5); this.dec = 14 + 10 * s1;
    // 90° viraj hızı 8,5 → 12,5 m/s (14,5'te geniş dönüp otoyolun karşı yönüne geçiyordu)
    this.checkT = 0; this.plan();
  }
  pickNext() { return this.to; }   // Driver kurucusu çağırır; rota plan()'da
  // bulunduğu yerden finişe köşe noktaları (sağ şeritte) + finişin 40 m ötesi
  plan() {
    const w = this.game.world, v = this.v, R = this.race, F = R.track.finish, RT = R.route.pts;
    // rotada bulunduğu parça (geri gitmez: önceki parçadan aranır)
    const [hx, hz] = moveDir(v), { k } = R.routeSeg(v.pos.x, v.pos.z, this.minSeg || 0, hx, hz);
    this.minSeg = k;
    const pts = [[v.pos.x, v.pos.z], ...RT.slice(k + 1).map((p) => p.slice())];
    if (pts.length < 2) pts.push([F.x, F.z]);
    // son doğrultuda finişi 40 m geç (çizgiyi hızla geçsin), sonra dur
    const a = pts[pts.length - 2], dx = F.x - a[0], dz = F.z - a[1], L = Math.hypot(dx, dz) || 1;
    pts.push([F.x + dx / L * 40, F.z + dz / L * 40]);
    // rota her parçada sağ şeride kaydırılır: otoyolda (yarı genişlik 10) kendi yönündeki iki şeridin ortası 5 m (2,8 m'de virajdan çıkarken ortadaki bariyerin başına çarpıyordu), diğer yollarda 1,6 m
    // (yolun tam ortası otoyolda beton bariyerin üstü: rakip ona çarpıp hurdaya dönüyordu). Viraj hızları açıya göre.
    const n = pts.length, vt = new Array(n).fill(this.vmax), off = [], dir = [];
    for (let i = 0; i < n - 1; i++) {
      let dx = pts[i + 1][0] - pts[i][0], dz = pts[i + 1][1] - pts[i][1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      const m = nearestEdge(w, (pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2, dx, dz);
      dir.push([dx, dz]); off.push(m && m.hw >= 10 ? 5 : 1.6);
    }
    // bulunduğu parçada kendi şeridinde kalır (yol ekseninden yana uzaklığı korunur), şerit ancak sonraki virajda değişir:
    // başlangıçta sol şeritteki rakip hemen sağa geçip yanında duran oyuncuya bindiriyordu (2026-12-03, telefon testi:
    // zor rakip oyuncuyu 125 m itip hurdaya çevirdi)
    if (RT[k + 1]) {
      const [ax, az] = RT[k], [bx, bz] = RT[k + 1], L0 = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / L0, uz = (bz - az) / L0;
      const lat = (v.pos.x - ax) * -uz + (v.pos.z - az) * ux, hw = off[0] >= 5 ? 10 : 7;
      off[0] = clamp(lat, -(hw - 1.5), hw - 1.5);
    }
    const out = pts.map((p) => p.slice());
    for (let i = 1; i < n; i++) {
      const [d1x, d1z] = dir[i - 1], o1 = off[i - 1];
      if (i === n - 1) { out[i][0] += -d1z * o1; out[i][1] += d1x * o1; break; }
      const [d2x, d2z] = dir[i], o2 = off[i];
      const th = Math.acos(clamp(d1x * d2x + d1z * d2z, -1, 1));
      if (th > 0.15) {
        // sağa dönüş (iç şerit, dar yarıçap) daha yavaş
        const right = d1x * d2z - d1z * d2x > 0;
        vt[i] = Math.min(this.vmax, this.vt90 * Math.sqrt((Math.PI / 2) / th) * (right ? 0.85 : 1));
        out[i][0] += -d1z * o1 - d2z * o2; out[i][1] += d1x * o1 + d2x * o2;   // iki kaydırılmış doğrunun kesişimi (90°)
      } else { const o = Math.max(o1, o2); out[i][0] += -d2z * o; out[i][1] += d2x * o; }
    }
    vt[pts.length - 1] = 0;
    this.pts = out; this.vt = vt; this.seg = 0;
  }
  update(dt) {
    const v = this.v, c = v.controls;
    if (v.wrecked || v.inWater || this.hold) { c.throttle = 0; c.brake = 0; c.handbrake = true; c.steer = 0; return; }
    const P = this.pts, px = v.pos.x, pz = v.pos.z;
    // izlenen parça: aracın izdüşümü parçanın sonunu geçtiyse sonrakine
    let i = this.seg, t = 0, lat = 0;
    for (;;) {
      const [ax, az] = P[i], [bx, bz] = P[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      t = ((px - ax) * dx + (pz - az) * dz) / L2;
      lat = Math.abs((px - ax) * dz - (pz - az) * dx) / Math.sqrt(L2);
      if (t >= 1 && i < P.length - 2) { i++; continue; }
      break;
    }
    this.seg = i;
    // çarpışmayla rotadan uzağa itildiyse bulunduğu yerden yeniden planla
    this.checkT -= dt;
    if (this.checkT <= 0) { this.checkT = 0.5; if (lat > 16) { this.plan(); return; } }
    // bir yere sürtünerek uzun süre yavaş (ör. bariyer boyunca 10 km/sa): geri çekilip yeniden planla
    this.slowT = v.speed < 3.5 && this.reverseT <= 0 ? (this.slowT || 0) + dt : 0;
    if (this.slowT > 1.5) { this.slowT = 0; this.reverseT = 1.2; this.plan(); }
    // ileriye bakış noktası (hızla uzar)
    const sp = Math.max(0, v.forwardSpeed);
    let look = 6 + sp * 0.45, j = i, tt = clamp(t, 0, 1), tx = 0, tz = 0;
    for (;;) {
      const [ax, az] = P[j], [bx, bz] = P[j + 1], L = Math.hypot(bx - ax, bz - az) || 1;
      const rem = (1 - tt) * L;
      if (look <= rem || j >= P.length - 2) { const k = Math.min(1, tt + look / L); tx = ax + (bx - ax) * k; tz = az + (bz - az) * k; break; }
      look -= rem; j++; tt = 0;
    }
    // hız: sonraki köşelere fren mesafesiyle (≤ 3 köşe, ≤ 300 m)
    let desired = this.vmax, d = (1 - clamp(t, 0, 1)) * Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]);
    for (let k = i + 1; k < P.length && k <= i + 3 && d < 300; k++) {
      desired = Math.min(desired, Math.sqrt(this.vt[k] ** 2 + 2 * this.dec * Math.max(0, d - 4)));
      if (k + 1 < P.length) d += Math.hypot(P[k + 1][0] - P[k][0], P[k + 1][1] - P[k][1]);
    }
    this.drive(dt, tx, tz, desired);
  }
}

// ---------- yarış ----------
export class Race {
  constructor(game) {
    this.game = game;
    this.state = 'idle';   // idle | lobby | search | found | count | run | result
    this.vis = new THREE.Group(); this.vis.userData.keep = true; this.vis.visible = false;
    game.scene.add(this.vis);
    this.makeDom();
    // lig ekranı / eşleşme / sonuç açıkken fare kilitlenmesin (düğmelere tıklanabilsin): geç gelen kilit hemen bırakılır
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement && ['lobby', 'search', 'found', 'result'].includes(this.state)) { game.wantLock = false; document.exitPointerLock(); }
    });
  }
  get active() { return this.state === 'count' || this.state === 'run' || this.state === 'result'; }
  get running() { return this.state === 'run'; }

  // ---------- lobi: lig durumu + YARIŞÇI BUL ----------
  showLobby() {
    const g = this.game, me = g.league.me, L = g.league.leagueName(me.league), last = me.league >= g.league.last;
    this.hideResult();
    this.state = 'lobby';
    const prom = g.league.promote;
    const pct = last ? 100 : clamp(me.points / prom * 100, 0, 100);
    const lb = this.dom.lobby;
    lb.querySelector('.lb-main').innerHTML =
      `<div class="lb-user">${esc(me.username)}${g.league.offline ? ' <i>(kayıt yok)</i>' : ''}</div>` +
      `<div class="lb-league"><b>${esc(L)} Ligi</b><span>${me.league}. lig / ${g.league.last}</span></div>` +
      `<div class="lb-bar"><div style="width:${pct}%"></div></div>` +
      `<div class="lb-pts"><b>${me.points}</b> ${last ? 'puan · en üst lig' : `/ ${prom} puan · ${prom}'ü geçince ${esc(g.league.leagueName(me.league + 1))} Ligi`}</div>` +
      `<div class="lb-wl">${me.wins} galibiyet · ${me.losses} yenilgi${me.rank ? ` · ligde ${me.rank}. / ${me.leaguePlayers}` : ''}</div>` +
      `<div class="lb-tracks">Bu ligin parkurları: ${TRACKS.filter((t) => t.league === me.league).map((t) => `<b>${esc(t.name)}</b> <small>${esc(t.desc.split(' · ').find((p) => p.endsWith(' m')) || '')}</small>`).join(' · ')}</div>` +
      `<button class="lb-go">YARIŞÇI BUL</button>` +
      `<div class="lb-rule">Rakibinden önce finişe var: <b>${g.league.win} puan</b>. Kaybeden puan almaz. Rota ikiniz için aynı: yan sokaklar konteynerlerle kapalı, GPS yolu gösterir.</div>`;
    lb.querySelector('.lb-go').onclick = () => this.find();
    lb.classList.remove('hidden');
    this.freeCursor();
    this.onKey = (e) => { if (e.code === 'Enter' && this.state === 'lobby') this.find(); };
    addEventListener('keydown', this.onKey);
    g.league.updateBadge();
  }
  hideLobby() {
    this.dom.lobby.classList.add('hidden');
    if (this.onKey) { removeEventListener('keydown', this.onKey); this.onKey = null; }
  }
  freeCursor() {
    const g = this.game;
    g.wantLock = false;   // imleç serbest (düğmeler); bu bırakma duraklatma sanılmasın (main.js pointerlockchange)
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // eşleşme: "Rakip aranıyor…" → sunucu rakip + parkur verir → "Rakip bulundu" → yarış
  async find() {
    const g = this.game;
    if (this.state === 'search' || this.state === 'found') return;
    if (this.running) g.league.quitRace(this.raceId);
    this.hideResult();
    this.state = 'search';
    const lb = this.dom.lobby;
    lb.classList.remove('hidden');
    lb.querySelector('.lb-main').innerHTML = `<div class="lb-search"><div class="lb-spin"></div>Rakip aranıyor…<small>${esc(g.league.leagueName(g.league.me.league))} Ligi'nden bir rakip</small></div>`;
    this.freeCursor();
    const t0 = performance.now();
    const m = await g.league.startRace();
    // arama en az ~1,5 sn sürsün (anında eşleşme yapay görünüyordu)
    const wait = 1500 + Math.random() * 1500 - (performance.now() - t0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (this.state !== 'search') return;
    if (!m.ok) {
      lb.querySelector('.lb-main').innerHTML = `<div class="lb-search">Eşleşme olmadı<small>${esc(m.error || 'Sunucuya ulaşılamadı.')}</small></div><button class="lb-go">TEKRAR DENE</button>`;
      lb.querySelector('.lb-go').onclick = () => { this.state = 'lobby'; this.find(); };
      return;
    }
    const tr = TRACKS.find((t) => t.id === m.track) || TRACKS[0];
    const me = g.league.me, o = m.opponent;
    this.state = 'found';
    const card = (name, lg, pts, wl, cls) => `<div class="vs-card ${cls}"><b>${esc(name)}</b><span>${esc(g.league.leagueName(lg))} Ligi · ${pts} puan</span><small>${wl}</small></div>`;
    lb.querySelector('.lb-main').innerHTML = `<div class="lb-found">RAKİP BULUNDU</div>` +   // zor rakip (her 3. yarış) ekranda belli edilmez (2026-12-03, kullanıcı)
      `<div class="vs">${card(me.username, me.league, me.points, `${me.wins} G · ${me.losses} Y`, 'me')}<div class="vs-x">VS</div>${card(o.name, o.league, o.points, `${o.wins} G · ${o.losses} Y`, 'opp')}</div>` +
      `<div class="lb-track"><b>${esc(tr.name)}</b><span>${esc(tr.desc)}</span></div>`;
    g.audio?.jingle?.('cp');
    setTimeout(() => { if (this.state === 'found') { this.hideLobby(); this.begin(tr, m); } }, 2600);
  }

  // ---------- yarışı kur ----------
  begin(tr, m) {
    const g = this.game, P = g.player, w = g.world;
    this.track = tr; this.raceId = m.id; this.opp = m.opponent;
    this.route = this.buildRoute(tr);
    this.placeBlocks();
    // telefon: rotadan 35 m'den uzak süs nesneleri ve tabelalar yarış boyunca gizli (kare hızı)
    if (TOUCH) w.keepNearRoute(this.route.pts, 35);
    // önceki araçlar
    if (P.vehicle) P.exitVehicle(true);
    for (const v of [this.car, this.bot, g.startCar]) if (v && g.vehicles.includes(v)) g.removeVehicle(v);
    g.startCar = null;
    const S = tr.start, fx = Math.sin(S.h), fz = Math.cos(S.h), rx = -fz, rz = fx;
    // dar yolda iki şeride yan yana (ortadan ±2,6 m); otoyolda ikisi de bariyerin sağında (2,8 ve 7,2 m)
    const hw = nearestEdge(w, S.x, S.z, fx, fz)?.hw || 7;
    const place = (side, color) => {
      const lat = hw >= 10 ? (side > 0 ? 7.2 : 2.8) : 2.6 * side;
      const x = S.x + rx * lat, z = S.z + rz * lat;
      const v = g.addVehicle('sport', { x, y: w.surfaceHeight(x, z), z, heading: S.h, color, persistent: true });
      v.persistent = true;
      const orig = v.damage.bind(v); v.damage = (a, gm) => orig(a * DMG, gm);
      v.prevX = x; v.prevZ = z;
      return v;
    };
    this.car = place(1, PLAYER_COLOR);
    this.bot = place(-1, OPP_COLOR);
    // zor rakip: aracın en yüksek hızı ve ivmesi skill katı (1,03–1,1)
    if ((this.opp.skill ?? 0) > 1) this.bot.cfg = { ...this.bot.cfg, maxSpeed: this.bot.cfg.maxSpeed * this.opp.skill, accel: this.bot.cfg.accel * this.opp.skill };
    this.bot.ai = new RaceDriver(g, this.bot, this, this.opp.skill ?? 0.3);
    this.bot.driver = 'ai';
    // 2026-12-03 (kullanıcı: "rakipte patlama özelliği yok sanırım, hep ben patlıyodum"): rakip de duvar çarpmasında oyuncu kadar hasar alır
    this.bot.fullDmg = true; this.oppOut = false;
    this.bot.ai.hold = true;
    this.addTag(this.bot, this.opp.name, g.league.leagueName(this.opp.league) + ' Ligi');
    P.respawn(this.car.pos.x, this.car.pos.z, S.h); P.enterVehicle(this.car);
    g.cam.yaw = S.h; g.cam.pitch = 0.2; g._camInit = false;
    this.buildVisuals();
    // GPS: finiş (küçük haritada sarı yol)
    g.missions.objective = { x: tr.finish.x, z: tr.finish.z, kind: 'ground', path: this.route.pts.slice(1, -1), from: [tr.start.x, tr.start.z] };
    if (g.hud) { g.hud.route = null; g.hud.routeT = 0; }
    g.env.hour = tr.hour ?? 13;
    g.env.setWeather(tr.weather || 'sun');
    if (tr.weather === 'rain') g.env.rain = g.env.rainTarget = 0.85;
    g.env.envTimer = 0;
    this.state = 'count'; this.cd = 3.2; this.t = 0; this.lastCount = null; this.wreckT = null; this.result = null;
    this.rem = { me: null, opp: null }; this.posT = 0;
    this.dom.hud.style.display = 'block'; this.dom.timer.textContent = clock(0);
    g.wantLock = true; g.lock();
    g.league.updateBadge();
  }

  // rota: başlangıç → (öndeki kavşak) → via köşeleri arasındaki düz caddelerin bütün kavşakları → finiş caddesi → finiş.
  // pts: [[x, z], …] (ilk: başlangıç ortası, son: finiş), cum: baştan uzaklık, edges: rotanın yol parçaları (kapatılmayacaklar)
  buildRoute(tr) {
    const w = this.game.world, S = tr.start, F = tr.finish, N = w.nodes;
    const e0 = nearestEdge(w, S.x, S.z, Math.sin(S.h), Math.cos(S.h));
    const corners = (tr.via || []).map(([x, z]) => nearestNode(w, x, z).id);
    const fe = nearestEdge(w, F.x, F.z, F.axis === 'x' ? 1 : 0, F.axis === 'x' ? 0 : 1);
    const prevC = corners.length ? N[corners[corners.length - 1]] : N[e0.to];
    const [finA, finB] = Math.hypot(N[fe.from].x - prevC.x, N[fe.from].z - prevC.z) <= Math.hypot(N[fe.to].x - prevC.x, N[fe.to].z - prevC.z) ? [fe.from, fe.to] : [fe.to, fe.from];
    const nodes = [e0.to];
    // düz caddede bir kavşaktan ötekine (yön en çok uyan komşu)
    const walk = (to) => {
      for (let guard = 0; guard < 40 && nodes[nodes.length - 1] !== to; guard++) {
        const cur = N[nodes[nodes.length - 1]], T = N[to];
        const L = Math.hypot(T.x - cur.x, T.z - cur.z) || 1, dx = (T.x - cur.x) / L, dz = (T.z - cur.z) / L;
        let best = null, bd = 0.9;
        for (const a of cur.adj) { const M = N[a.to], l = Math.hypot(M.x - cur.x, M.z - cur.z) || 1, d = ((M.x - cur.x) * dx + (M.z - cur.z) * dz) / l; if (d > bd) { bd = d; best = a.to; } }
        if (best == null) { console.warn('rota: düz yol yok', tr.name, cur, T); return; }
        nodes.push(best);
      }
    };
    for (const c of corners) walk(c);
    walk(finA);
    const key = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
    const edges = new Set([key(e0.from, e0.to), key(finA, finB)]);
    for (let i = 1; i < nodes.length; i++) edges.add(key(nodes[i - 1], nodes[i]));
    const pts = [[S.x, S.z], ...nodes.map((id) => [N[id].x, N[id].z]), [F.x, F.z]];
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    return { nodes, pts, cum, total: cum[cum.length - 1], edges, key, behind: e0.from, hw0: e0.hw };
  }
  // rotada (x, z)'ye en yakın parça (from'dan bir önceki parçadan başlayarak): { k, t (0–1), d }
  // hx, hz: aracın gidiş yönü (verilirse ters yöndeki parçalar 30 m cezalı: gidiş-dönüş parkurunda yollar üst üste)
  routeSeg(x, z, from = 0, hx = 0, hz = 0) {
    const P = this.route.pts;
    let best = { k: Math.max(0, from), t: 0, d: Infinity };
    for (let k = Math.max(0, from - 1); k < P.length - 1; k++) {
      const [ax, az] = P[k], [bx, bz] = P[k + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1);
      const d = Math.hypot(ax + dx * t - x, az + dz * t - z) + ((dx * hx + dz * hz) < 0 ? 30 : 0);
      if (d < best.d - 0.01) best = { k, t, d };
    }
    return best;
  }
  // aracın finişe kalan rota uzaklığı (sıra göstergesi)
  remaining(v) {
    const R = this.route, [hx, hz] = moveDir(v), { k, t } = this.routeSeg(v.pos.x, v.pos.z, v.rseg || 0, hx, hz);
    v.rseg = k;   // ilerleme geri gitmez
    const L = R.cum[k + 1] - R.cum[k];
    return (1 - t) * L + (R.total - R.cum[k + 1]);
  }

  // rotadan ayrılan sokaklar + başlangıcın arkası: konteyner duvarları (görüntü: tek InstancedMesh; çarpışma: world.addBox,
  // sonraki yarışta grid'den çıkarılır)
  placeBlocks() {
    const g = this.game, w = g.world, R = this.route, N = w.nodes, list = [];
    this.clearBlocks();
    // (cx, cz) noktasında (ux, uz) yönündeki yolu enlemesine kapatan duvar; yolun yarı genişliği hw (+ kaldırım payı)
    const wall = (cx, cz, ux, uz, hw) => {
      const span = 2 * hw + 2, n = Math.ceil(span / 11.5), step = span / n, px = -uz, pz = ux;
      for (let i = 0; i < n; i++) { const o = -span / 2 + step * (i + 0.5); list.push([cx + px * o, cz + pz * o, Math.abs(px) > 0.5]); }
    };
    for (const id of R.nodes) {
      const n = N[id];
      for (const a of n.adj) {
        if (R.edges.has(R.key(id, a.to))) continue;
        const M = N[a.to], L = Math.hypot(M.x - n.x, M.z - n.z) || 1, ux = (M.x - n.x) / L, uz = (M.z - n.z) / L;
        const d = (Math.abs(ux) > 0.5 ? n.hwx : n.hwz) + 4;   // kesişen caddenin kenarının biraz ötesi
        wall(n.x + ux * d, n.z + uz * d, ux, uz, a.hw);
      }
    }
    const S = this.track.start, fx = Math.sin(S.h), fz = Math.cos(S.h);
    if (!this.track.noBack) wall(S.x - fx * 14, S.z - fz * 14, fx, fz, R.hw0);
    if (this.track.turnWall) { const [x, z, ux, uz] = this.track.turnWall; wall(x, z, ux, uz, 7); }
    // görüntü
    if (!this.contMesh) {
      const c = document.createElement('canvas'); c.width = 256; c.height = 64;
      const x2 = c.getContext('2d'); x2.fillStyle = '#fff'; x2.fillRect(0, 0, 256, 64);
      for (let i = 0; i < 256; i += 8) { x2.fillStyle = 'rgba(0,0,0,.22)'; x2.fillRect(i, 0, 3, 64); }
      x2.fillStyle = 'rgba(0,0,0,.35)'; x2.fillRect(0, 0, 256, 4); x2.fillRect(0, 60, 256, 4);
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      this.contMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(12, 2.6, 2.5), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, metalness: 0.2 }), 600);
      this.contMesh.castShadow = true; this.contMesh.receiveShadow = true; this.contMesh.frustumCulled = false;
      this.contMesh.userData.keep = true;
      g.scene.add(this.contMesh);
    }
    const M = this.contMesh, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    const cols = ['#d9482b', '#2b6cd9', '#2bb07a', '#e0a526', '#7a3ad9', '#d92b7a', '#3a9ad9', '#ff7a1a'];
    this.blockBoxes = [];
    list.slice(0, M.count).forEach(([x, z, alongX], i) => {
      const y = w.surfaceHeight(x, z);
      q.setFromAxisAngle(up, alongX ? 0 : Math.PI / 2);
      m4.compose(new THREE.Vector3(x, y + 1.3, z), q, one); M.setMatrixAt(i, m4);
      M.setColorAt(i, col.set(cols[(((i * 7 + Math.round(x + z)) % cols.length) + cols.length) % cols.length]));
      const hx = alongX ? 6 : 1.25, hz = alongX ? 1.25 : 6;
      w.addBox(x - hx, x + hx, z - hz, z + hz, y - 5, y + 2.6, 'race');
      this.blockBoxes.push(w.boxes.length - 1);
    });
    M.count = Math.min(list.length, 600); M.instanceMatrix.needsUpdate = true; if (M.instanceColor) M.instanceColor.needsUpdate = true;
    M.visible = true;
  }
  clearBlocks() {
    const w = this.game.world, S = w.CELL;
    for (const idx of this.blockBoxes || []) {
      const b = w.boxes[idx];
      for (let gx = Math.floor(b.x0 / S); gx <= Math.floor(b.x1 / S); gx++)
        for (let gz = Math.floor(b.z0 / S); gz <= Math.floor(b.z1 / S); gz++) {
          const a = w.grid.get(gx * 10007 + gz); if (a) a.b = a.b.filter((i) => i !== idx);
        }
      b.y0 = b.y1 = -999;   // (dizide kalır, hiçbir şeye çarpmaz)
    }
    this.blockBoxes = [];
    if (this.contMesh) { this.contMesh.count = 600; this.contMesh.visible = false; }
  }

  // ---------- görseller: başlangıç çizgisi, finiş takı + damalı çizgi + uzaktan görünen ışık ----------
  buildVisuals() {
    const G = this.vis, w = this.game.world, tr = this.track;
    for (const c of G.children.slice()) { G.remove(c); c.traverse?.((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } }); }
    const line = (x, z, alongX, hw, finish) => {
      // damalı şerit (finiş) / beyaz şerit (başlangıç): yolun bir kenarından öbürüne
      const y = w.surfaceHeight(x, z) + 0.03, W = hw * 2;
      const c = document.createElement('canvas'); c.width = 256; c.height = 32;
      const x2 = c.getContext('2d');
      if (finish) for (let i = 0; i < 32; i++) for (let j = 0; j < 4; j++) { x2.fillStyle = (i + j) % 2 ? '#111' : '#fff'; x2.fillRect(i * 8, j * 8, 8, 8); }
      else { x2.fillStyle = '#fff'; x2.fillRect(0, 0, 256, 32); }
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(W, finish ? 2 : 0.6), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -3 }));
      // alongX: yol x boyunca uzanır → çizgi z boyunca (düzlemin genişliği döndürülür)
      m.rotation.x = -Math.PI / 2; m.rotation.z = alongX ? Math.PI / 2 : 0;
      m.position.set(x, y, z); G.add(m);
      return y;
    };
    const S = tr.start, sAlongX = Math.abs(Math.sin(S.h)) > 0.5;
    const sh = nearestEdge(w, S.x, S.z, Math.sin(S.h), Math.cos(S.h))?.hw || 7;
    // başlangıç çizgisi araçların burnunun hemen önünde
    line(S.x + Math.sin(S.h) * 3, S.z + Math.cos(S.h) * 3, sAlongX, sh, false);
    const F = tr.finish, fAlongX = F.axis === 'x';
    const fh = nearestEdge(w, F.x, F.z, fAlongX ? 1 : 0, fAlongX ? 0 : 1)?.hw || 7;
    this.finHw = fh;
    const y = line(F.x, F.z, fAlongX, fh, true);
    // tak: iki direk + üstte "FİNİŞ" pankartı (yolun iki kenarında)
    const span = fh + 1.2, ux = fAlongX ? 0 : 1, uz = fAlongX ? 1 : 0;
    const postMat = new THREE.MeshStandardMaterial({ color: '#d8d8d8', roughness: 0.5 });
    for (const s of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7, 0.5), postMat);
      p.position.set(F.x + ux * span * s, y + 3.5, F.z + uz * span * s); G.add(p);
    }
    const c = document.createElement('canvas'); c.width = 512; c.height = 96;
    const x2 = c.getContext('2d');
    for (let i = 0; i < 64; i++) for (let j = 0; j < 12; j++) { x2.fillStyle = (i + j) % 2 ? '#111' : '#fff'; x2.fillRect(i * 8, j * 8, 8, 8); }
    x2.fillStyle = 'rgba(10,10,20,.85)'; x2.fillRect(96, 12, 320, 72);
    x2.fillStyle = '#ffd21a'; x2.font = 'bold 60px Arial, sans-serif'; x2.textAlign = 'center'; x2.textBaseline = 'middle'; x2.fillText('FİNİŞ', 256, 50);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    // sırt sırta iki yüz (tek çift yüzlü düzlemde arkadan bakınca yazı aynalı görünüyordu)
    for (const back of [0, Math.PI]) {
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(span * 2 + 0.5, 1.8), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      banner.position.set(F.x, y + 6.4, F.z); banner.rotation.y = (fAlongX ? Math.PI / 2 : 0) + back; G.add(banner);
    }
    // uzaktan görünen ışık sütunu (yaklaşınca solar)
    this.beamMat = new THREE.MeshBasicMaterial({ color: '#ffd21a', transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 90, 20, 1, true), this.beamMat);
    beam.position.set(F.x, y + 45, F.z); G.add(beam);
    // dönüş noktası: camgöbeği ışık sütunu + yerde halka + "DÖNÜŞ" pankartı
    const T = tr.turn;
    this.turnMat = null;
    if (T) {
      const ty = w.surfaceHeight(T.x, T.z);
      this.turnMat = new THREE.MeshBasicMaterial({ color: '#22e6ff', transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      const tb = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 90, 20, 1, true), this.turnMat);
      tb.position.set(T.x, ty + 45, T.z); G.add(tb);
      const ring = new THREE.Mesh(new THREE.RingGeometry(T.r - 0.6, T.r, 48), new THREE.MeshBasicMaterial({ color: '#22e6ff', toneMapped: false, transparent: true, opacity: 0.7, polygonOffset: true, polygonOffsetFactor: -3 }));
      ring.rotation.x = -Math.PI / 2; ring.position.set(T.x, ty + 0.05, T.z); G.add(ring);
      const c2 = document.createElement('canvas'); c2.width = 512; c2.height = 128;
      const t2 = c2.getContext('2d'); t2.fillStyle = 'rgba(10,10,20,.85)'; t2.fillRect(0, 0, 512, 128);
      t2.fillStyle = '#22e6ff'; t2.font = 'bold 76px Arial, sans-serif'; t2.textAlign = 'center'; t2.textBaseline = 'middle'; t2.fillText('↶ DÖNÜŞ', 256, 66);
      const tx2 = new THREE.CanvasTexture(c2); tx2.colorSpace = THREE.SRGBColorSpace;
      for (const back of [0, Math.PI]) {   // iki yüz (arkadan aynalı görünmesin)
        const bn = new THREE.Mesh(new THREE.PlaneGeometry(8, 2), new THREE.MeshBasicMaterial({ map: tx2, toneMapped: false }));
        bn.position.set(T.x, ty + 5, T.z - 14); bn.rotation.y = back; G.add(bn);
      }
    }
    G.visible = true;
  }
  // rakibin üstünde ad etiketi
  addTag(v, name, league) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 128;
    const x2 = c.getContext('2d');
    x2.fillStyle = 'rgba(12,8,24,.72)'; x2.beginPath(); x2.roundRect?.(16, 14, 480, 100, 24); x2.fill();
    x2.textAlign = 'center'; x2.textBaseline = 'middle';
    x2.fillStyle = '#ff5a5a'; x2.font = 'bold 50px Arial, sans-serif'; x2.fillText(name, 256, 52, 460);
    x2.fillStyle = '#ddd'; x2.font = '28px Arial, sans-serif'; x2.fillText(league, 256, 94, 460);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, toneMapped: false, transparent: true }));
    s.scale.set(4, 1, 1); s.position.set(0, 2.6, 0); s.renderOrder = 10;
    v.mesh.add(s);
  }

  // ---------- kontroller (oyuncu girdisinden sonra, fizikten önce) ----------
  control() {
    const v = this.car;
    // lobide / eşleşmede / geri sayımda / sonuçta araç yerinde (fren değil el freni: duran araçta fren geri vitese geçiriyordu)
    const lock = this.state === 'count' || this.state === 'result' || this.state === 'lobby' || this.state === 'search' || this.state === 'found';
    const P = this.game.player.vehicle;
    if (lock && P) {
      const c = P.controls; c.throttle = 0; c.brake = 0; c.handbrake = true; c.steer = 0;
      if (this.state === 'count' && v) { v.vx = v.vz = 0; v.angVel = 0; }
    }
    if (this.state === 'count' && this.bot) { this.bot.vx = this.bot.vz = 0; this.bot.angVel = 0; }
  }

  // park/yarış dışında ölüm/tutuklanma paneli yok: yarıştaysa yenilgi
  playerDown(why) {
    const P = this.game.player;
    P.health = 100;
    const v = this.car;
    if (this.wreckT != null || (v && (v.wrecked || v.burning > 0))) return true;   // sonucu patlama gecikmesi verir
    if (this.running) this.finish(false, why);
    return true;
  }

  // ---------- her kare ----------
  update(dt) {
    const g = this.game;
    g.missions.cpMesh.visible = false;   // görevlerin hedef sütunu (kendi finiş ışığımız var)
    if (!this.active) return;
    const v = this.car, b = this.bot;
    if (this.beamMat && v) this.beamMat.opacity = clamp((Math.hypot(v.pos.x - this.track.finish.x, v.pos.z - this.track.finish.z) - 15) / 80, 0.04, 0.3);
    if (this.state === 'count') {
      this.cd -= dt;
      const n = Math.ceil(this.cd);
      if (n !== this.lastCount) {
        this.lastCount = n;
        if (n > 0 && n <= 3) { g.hud.big(String(n), this.track.name, '#ffd21a', 0.9); g.audio?.jingle?.('cp'); }
      }
      if (this.cd <= 0) {
        this.state = 'run';
        this.bot.ai.hold = false;
        g.hud.big('BAŞLA!', 'Finişe rakibinden önce var', '#22e6ff', 1.2);
        g.audio?.jingle?.('start');
        v.prevX = v.pos.x; v.prevZ = v.pos.z; b.prevX = b.pos.x; b.prevZ = b.pos.z;
        v.turned = b.turned = false; v.rseg = b.rseg = 0;
        if (this.track.turn) g.hud.notify('Caddenin sonundaki camgöbeği halkada dön, başlangıca geri gel', 4);
      }
      return;
    }
    if (this.state !== 'run') { this.crossed(b); return; }
    this.t += dt;
    this.dom.timer.textContent = clock(this.t);
    // dönüş noktası (Sahil Dönüşü): halkaya giren araç dönmüş sayılır; dönmeden finiş sayılmaz
    const T = this.track.turn;
    if (T) for (const c of [v, b]) {
      if (c.turned || Math.hypot(c.pos.x - T.x, c.pos.z - T.z) > T.r) continue;
      c.turned = true;
      if (c === v) {
        g.hud.big('DÖN!', 'Şimdi başlangıç çizgisine', '#22e6ff', 1.1); g.audio?.jingle?.('cp');
        if (this.turnMat) this.turnMat.opacity = 0;
        // GPS: artık yalnız dönüş yolu
        const P = this.route.pts, ti = P.findIndex((p) => Math.hypot(p[0] - T.x, p[1] - T.z) < T.r + 10);
        if (g.missions.objective && ti >= 0) { g.missions.objective.path = P.slice(ti + 1, -1); g.missions.objective.from = P[ti]; g.hud.routeT = 0; }
      }
    }
    // rakibin canı bitti: oyuncudaki gibi hemen patlar (yanarak sürmeye devam etmesin)
    if (b.burning > 0 && !b.wrecked && !b.inWater) b.explode(g);
    // finiş: önce kim geçti
    const meX = this.crossed(v), oppX = this.crossed(b);
    if (meX && !this.wreckT) return this.finish(true);
    if (oppX) return this.finish(false, `${this.opp.name} finişe senden önce vardı.`);
    // hurda / deniz: patlama görünsün, sonuç 2 sn sonra
    if (this.wreckT != null || v.wrecked || v.burning > 0 || v.inWater) {
      if (this.wreckT == null) { this.wreckT = 0; if (!v.wrecked && !v.inWater) v.explode(g); }
      this.wreckT += dt;
      if (this.wreckT >= WRECK_DELAY) return this.finish(false, v.inWater ? 'Araç denize düştü.' : 'Araç hurdaya döndü.');
      return;
    }
    if (g.player.vehicle !== v) return this.finish(false, 'Araçtan indin.');
    if (this.t > MAX_TIME) return this.finish(false, 'Süre doldu.');
    // sıra göstergesi (0,25 sn'de bir)
    this.posT -= dt;
    if (this.posT <= 0) {
      this.posT = 0.25;
      this.rem.me = this.remaining(v); this.rem.opp = b.wrecked || b.inWater ? Infinity : this.remaining(b);
      if (!isFinite(this.rem.opp) && !this.oppOut) { this.oppOut = true; g.hud.big(b.inWater ? 'RAKİP DENİZE DÜŞTÜ!' : 'RAKİP PATLADI!', 'Finişe ulaş, yarış senin', '#ffb000', 2); }
      const first = this.rem.me <= this.rem.opp, gap = Math.abs(this.rem.opp - this.rem.me);
      this.dom.pos.innerHTML = `<b class="${first ? 'p1' : 'p2'}">${first ? '1.' : '2.'}</b><span>Finişe ${Math.round(this.rem.me)} m<br><small>${isFinite(this.rem.opp) ? `Rakip ${Math.round(gap)} m ${first ? 'geride' : 'önde'}` : 'Rakip yarış dışı'}</small></span>`;
    }
  }
  // araç bu karede finiş çizgisini geçti mi (her iki yönden; yolun genişliği içinde)
  crossed(v) {
    if (!v) return false;
    if (this.track?.turn && !v.turned) { v.prevX = v.pos.x; v.prevZ = v.pos.z; return false; }
    const F = this.track.finish, X = F.axis === 'x';
    const a0 = X ? v.prevX - F.x : v.prevZ - F.z, a1 = X ? v.pos.x - F.x : v.pos.z - F.z;
    const lat = X ? v.pos.z - F.z : v.pos.x - F.x;
    v.prevX = v.pos.x; v.prevZ = v.pos.z;
    return a0 !== a1 && a0 * a1 <= 0 && Math.abs(lat) < (this.finHw || 7) + 2;
  }

  finish(won, why) {
    const g = this.game;
    if (this.state !== 'run') return;
    this.state = 'result';
    const R = this.result = { won, why, time: Math.round(this.t * 100) / 100, gap: won && isFinite(this.rem.opp ?? Infinity) ? Math.round(this.remaining(this.bot)) : null };
    if (this.bot?.ai) this.bot.ai.hold = !won;   // kazanırsa rakip de çizgiye gelip durur; kaybedersen o geçti zaten
    g.audio?.jingle?.(won ? 'win' : 'fail');
    g.missions.objective = null;
    this.dom.pos.innerHTML = '';
    this.showResult(R);
    this.submit(R);
  }
  async submit(R) {
    const g = this.game;
    const j = await g.league.finishRace(this.raceId, R.won, Math.round(R.time * 1000));
    if (this.result !== R) return;
    const el = this.dom.result.querySelector('.rs-league');
    if (!el) return;
    if (!j.ok) { el.innerHTML = `<span style="color:#ffb36b">${esc(j.error || 'Sonuç kaydedilemedi.')}</span>`; return; }
    const me = g.league.me, last = me.league >= g.league.last;
    el.innerHTML = (j.levelUp ? `<div class="rs-up">LİG ATLADIN! <b>${esc(g.league.leagueName(j.levelUp.to))} Ligi</b></div>` : '') +
      `<div>${esc(g.league.leagueName(me.league))} Ligi: <b>${me.points}</b>${last ? ' puan' : ` / ${g.league.promote} puan`}${me.rank ? ` · ${me.rank}. sıra` : ''}</div>` +
      `<div class="lb-bar"><div style="width:${last ? 100 : clamp(me.points / g.league.promote * 100, 0, 100)}%"></div></div>` +
      (j.note ? `<div style="color:#bbb;margin-top:6px">${esc(j.note)}</div>` : '');
    if (j.levelUp) g.audio?.jingle?.('win');
  }
  // ESC → Yarıştan çık: koşuyorsa yenilgi, lobiye döner
  quit() {
    const g = this.game;
    if (this.running || this.state === 'count') { g.league.quitRace(this.raceId); this.state = 'result'; }
    g.missions.objective = null;
    this.dom.hud.style.display = 'none';
    this.showLobby();
  }

  // ---------- ekran öğeleri ----------
  makeDom() {
    const el = (html, css, parent = document.body) => { const d = document.createElement('div'); if (css) d.style.cssText = css; d.innerHTML = html; parent.appendChild(d); return d; };
    const hud = el('', 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:6;display:none;pointer-events:none;text-align:center');
    const timer = el('', 'font:900 34px Georgia,serif;color:#ffe9b0;text-shadow:0 0 4px #000,0 0 10px #000', hud);
    const pos = el('', '', hud); pos.className = 'race-pos';
    const result = el('', 'display:none'); result.id = 'raceresult';
    const lobby = el('<div class="lbox"><div class="lb-logo">GRAND RACE <span>Master</span></div><div class="lb-main"></div></div>'); lobby.id = 'lobby'; lobby.className = 'hidden';
    this.dom = { hud, timer, pos, result, lobby };
  }
  showResult(R) {
    const box = this.dom.result;
    box.innerHTML = `<div class="rs-title ${R.won ? 'win' : 'lose'}">${R.won ? 'KAZANDIN!' : 'KAYBETTİN'}</div>` +
      `<div class="rs-why">${esc(R.won ? `${this.opp.name} adlı rakibini geçtin.` : R.why)}</div>` +
      `<div class="rs-row"><span>Süre</span><b>${clock(R.time)}</b></div>` +
      (R.won && R.gap != null ? `<div class="rs-row"><span>Rakip finişe</span><b>${R.gap} m uzaktaydı</b></div>` : '') +
      `<div class="rs-row"><span>Puan</span><b class="${R.won ? 'win' : ''}">${R.won ? '+' + this.game.league.win : '0'}</b></div>` +
      `<div class="rs-league">Kaydediliyor…</div>` +
      `<div class="rs-btns"><button data-a="again">${document.body.classList.contains('touch') ? 'Yeni yarış' : 'Yeni yarış (Enter)'}</button><button data-a="lobby">Lig</button></div>`;
    box.style.display = 'block';
    box.querySelector('[data-a=again]').onclick = () => this.find();
    box.querySelector('[data-a=lobby]').onclick = () => { this.dom.hud.style.display = 'none'; this.showLobby(); };
    this.freeCursor();
    this.onResKey = (e) => { if (e.code === 'Enter' && this.state === 'result') this.find(); };
    addEventListener('keydown', this.onResKey);
  }
  hideResult() {
    this.dom.result.style.display = 'none';
    if (this.onResKey) { removeEventListener('keydown', this.onResKey); this.onResKey = null; }
  }
}

// aracın gidiş yönü (hızlıysa hız vektörü, değilse burnunun yönü)
function moveDir(v) { const sp = Math.hypot(v.vx, v.vz); return sp > 2 ? [v.vx / sp, v.vz / sp] : [Math.sin(v.heading), Math.cos(v.heading)]; }
function clock(t) { return `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0').replace('.', ',')}`; }   // 1:07,3
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
