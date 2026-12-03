// Grand Race Master — ana oyun döngüsü
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { clamp, damp, dampAngle, wrapAngle, formatMoney } from './util.js';
import { World, WATER_Y } from './world.js';
import { Environment, randomStartHour } from './env.js';
import { Effects } from './effects.js';
import { Input } from './input.js';
import { setupTouch, TOUCH } from './touch.js';
import { Vehicle, loadVehicleKit } from './vehicles.js';
import { Traffic, Driver } from './traffic.js';
import { Police } from './police.js';
import { Player } from './player.js';
import { Missions } from './missions.js';
import { Race } from './race.js';
import { HUD } from './hud.js';
import { AudioSys } from './audio.js';
import { loadBuildingKit } from './buildings.js';
import { downloadProgress, setBar, assetUrl } from './progress.js';
// dokular (three.js yükleyicileri) da sürümlü adresle iner (önbellek: assets/web/.htaccess)
THREE.DefaultLoadingManager.setURLModifier(assetUrl);
import { League, fmtTime } from './league.js';

// yükleme çubuklarının saydığı dosyalar
const BOOT_FILES = ['buildings.json', 'buildings.pak', 'vehicles.json', 'vehicles.pak'];

// Çizgi film görünümü: son ekran rengi (ton eşlemeden sonra, ekran uzayında) — canlı, doygun, sıcak ışık / mor gölge.
// Tek tam ekran geçişi; kapatılınca (?toon=0) pass devre dışı, görüntü eskisiyle birebir aynı.
const TOON_GRADE = {
  uniforms: { tDiffuse: { value: null }, uSat: { value: 0.5 }, uContrast: { value: 0.32 }, uNight: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: `
uniform sampler2D tDiffuse; uniform float uSat, uContrast, uNight; varying vec2 vUv;
void main(){
  vec4 tex = texture2D(tDiffuse, vUv);
  vec3 c = clamp(tex.rgb, 0.0, 1.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // canlılık: soluk renkler çok, zaten doygun olanlar az artar; çok karanlıkta artmaz (gürültü olmasın)
  float s = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float k = uSat * (1.0 - s * 0.7) * smoothstep(0.03, 0.2, l);
  c = clamp(mix(vec3(l), c, 1.0 + k), 0.0, 1.0);
  // S eğrisi karşıtlık (gece yumuşak, yoksa karanlık yerler kapkara olur)
  c = mix(c, c * c * (3.0 - 2.0 * c), uContrast * (1.0 - uNight * 0.6));
  // ayrık ton: gölgeler mor-maviye, ışıklar sıcak sarıya
  float w = smoothstep(0.15, 0.75, l);
  c += vec3(0.025, -0.01, 0.06) * (1.0 - w) * (1.0 - l);
  c += vec3(0.05, 0.025, -0.03) * w * l;
  gl_FragColor = vec4(clamp(c, 0.0, 1.0), tex.a);
}`,
};

const params = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);

class Game {
  constructor(kit) {
    // oyuncunun ligi ve parası sunucuda (oyun.php gömer: window.PLAYER); ödül/harcama league.js üzerinden
    this.league = new League(this);
    this.money = this.league.me.money;
    this.quality = params.get('q') || localStorageGet('pn_quality') || 'low';
    this.time = 0;
    this.state = 'title';
    this.vehicles = []; this.peds = [];
    this.camForward = new THREE.Vector3(0, 0, -1);

    const canvas = $('game');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: this.quality !== 'low', powerPreference: 'high-performance' });
    r.setPixelRatio(this.quality === 'high' ? Math.min(devicePixelRatio, 1.5) : this.quality === 'low' ? 0.8 : 1);
    r.setSize(innerWidth, innerHeight);
    // gölgeler her kalitede açık; düşükte ucuz filtre + küçük harita + dar alan (aşağıda, env kurulunca)
    // telefon/tablet (dokunmatik): gölge yok — Galaxy A03s'te 16 → 23 kare/sn (2026-12-02); ?shadows=1 zorla açar
    r.shadowMap.enabled = !TOUCH || params.get('shadows') === '1';
    r.shadowMap.type = this.quality === 'low' ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.1, 2600);
    this.camera.position.set(260, 30, 80);

    this.world = new World(kit, { quality: this.quality });
    this.world.build(this.scene);
    this.world.finalize();
    if (this.world.city) this.world.city.finalize(r, this.scene, this.quality);
    // telefon (2026-12-02, A03s ölçümü: 190 km/sa'te 32 yakın bina = 508k üçgen): tam model mesafesi 120 → 75 m, ötesi uzak görünüm kutusu
    if (this.world.city && TOUCH) this.world.city.nearDist = Math.min(this.world.city.nearDist, 75);
    this.env = new Environment(r, this.scene, this.world);
    // telefon (2026-12-03, kullanıcı: "uzak binaları daha erken basit modele geçir, görüş mesafesini kısalt"): tam model 75 → 55 m,
    // 450 m ötesindeki binalar çizilmez; kesilme görünmesin diye sis 1,8 kat. A03s, Kısa Kaçamak (rota dışı süs gizlemeyle birlikte,
    // race.js keepNearRoute): 177 → 115 çizim, 307k → 143k üçgen, ~23 → ~30 kare/sn
    if (this.world.city && TOUCH) { this.world.city.nearDist = 55; this.world.city.farDist = 450; this.env.fogScale = 1.8; }
    if (this.quality === 'medium') this.env.sunLight.shadow.mapSize.set(1024, 1024);
    if (this.quality === 'low') {   // düşük: oyuncunun çevresinde ±40 m, 1024² (yakın gölgeler yine net)
      const sh = this.env.sunLight.shadow, sc = sh.camera;
      sh.mapSize.set(1024, 1024);
      sc.left = -40; sc.right = 40; sc.top = 40; sc.bottom = -40; sc.updateProjectionMatrix();
    }
    // yeni üye (hiç görev başlatmamış): ilk oyun 15:00'te; sonraki açılışlarda saat rastgele (env.randomStartHour)
    // hava da açılışta rastgele (yeni üyenin ilk oyunu güneşli)
    this.env.randomWeather();
    if (params.get('t')) this.env.hour = parseFloat(params.get('t'));
    if (params.get('rain')) this.env.forceRain();
    this.effects = new Effects(this.scene);
    this.input = new Input(canvas);
    this.audio = new AudioSys(params.get('mute') === '1');
    this.env.onThunder = () => this.audio.thunder();

    const sp = params.get('pos') ? params.get('pos').split(',').map(Number) : [190.5, 52];
    this.player = new Player(this, sp[0], sp[1]);
    // Grand Race Master: şehirde trafik, yaya, park etmiş araç ve polis yok (2026-12-03, kullanıcı): yalnız iki yarışçı
    this.traffic = new Traffic(this);
    this.traffic.off = true;
    for (const s of this.world.parkingSpots) s.has = false;
    this.noPolice = true;
    this.police = new Police(this);
    this.hud = new HUD(this);
    this.league.updateBadge();
    this.missions = new Missions(this);
    this.race = new Race(this);   // iki kişilik yarış (js/race.js)

    // başlangıç araçları
    // lobide oyuncunun beklediği araç (yarış başlayınca kaldırılır)
    this.startCar = this.addVehicle('sport', { x: 186.2, y: 0, z: 56, heading: Math.PI, color: '#f5f5f5' });
    this.lastCar = null;

    // farlar
    this.headlight = new THREE.SpotLight('#fff1d6', 0, 80, 0.6, 0.45, 1.5);
    this.headlight.castShadow = false;
    this.scene.add(this.headlight, this.headlight.target);

    // son işlem
    this.composer = new EffectComposer(r);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.7, 0.55, 0.85);
    if (this.quality !== 'low') this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.toonPass = new ShaderPass(TOON_GRADE);
    this.composer.addPass(this.toonPass);
    // çizgi film görünümü: varsayılan açık; ?toon=0 / ?toon=1 ya da localStorage pn_toon ('off' / 'on')
    const tq = params.get('toon');
    this.setToon(tq != null ? tq !== '0' : localStorageGet('pn_toon') !== 'off');

    this.cam = { yaw: -Math.PI / 2, pitch: 0.18, lookT: 0, dist: 1 };
    this.effects.setScale(innerHeight, this.camera.fov);
    addEventListener('resize', () => this.resize());
    this.clock = new THREE.Clock();
    this.mapOpen = false; this.paused = false; this.steerAssist = true;
    this.setupUI();
    setupTouch(this);   // telefon/tablet: ekrandaki düğmeler (js/touch.js)
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
    if (TOUCH) { this.env.envEvery = 20; this.warmUp(); }
    if (params.get('autostart') === '1') this.start();
    else if (window.APP) { if (!$('sound').checked) this.audio.muted = true; this.start(); }   // uygulama: başlık yok, doğrudan oyun kartları
    if (params.get('debug') === '1') window.game = this;
  }

  setupUI() {
    const q = $('quality');
    q.value = this.quality;
    q.addEventListener('change', () => { localStorageSet('pn_quality', q.value); location.search = updateParam('q', q.value); });
    const snd = $('sound');
    snd.checked = params.get('mute') !== '1' && localStorageGet('pn_sound') !== 'off';
    snd.addEventListener('change', () => localStorageSet('pn_sound', snd.checked ? 'on' : 'off'));
    $('play').addEventListener('click', () => { if (!snd.checked) this.audio.muted = true; this.start(); });
    $('resume').addEventListener('click', () => this.setPaused(false));
    $('introX').addEventListener('click', () => this.closeIntro());
    $('introGo').addEventListener('click', () => this.closeIntro());
    // uygulama: menüde Çıkış yap (girişsizken Giriş yap) → giriş penceresi → kartlar
    $('plogout')?.addEventListener('click', async () => {
      if (!this.league.offline) await this.league.appLogout();
      this.appHome();
    });
    // ESC → Yarıştan çık: yarış sürüyorsa yenilgi sayılır, lig ekranına döner
    // büyük harita: sağ üstteki ✕ kapatır (M tuşuyla aynı; tıklama haritaya geçmesin: touch.js haritaya dokununca da kapatıyor)
    $('mapclose').addEventListener('click', (e) => { e.stopPropagation(); if (this.mapOpen) this.input.pressed.add('KeyM'); });
    $('prestart').addEventListener('click', () => { this.setPaused(false); this.race.quit(); });
    $('psound').addEventListener('click', () => { this.soundOff = !this.soundOff; this.audio.setMasterMuted(this.soundOff); $('psound').textContent = this.soundOff ? 'Ses: Kapalı' : 'Ses: Açık'; });
    document.addEventListener('pointerlockchange', () => {
      if (!document.pointerLockElement && this.state === 'play' && !this.mapOpen && !this.paused && this.wantLock && performance.now() > (this.lockGrace || 0)) this.setPaused(true);
    });
  }
  start() {
    if (this.state === 'play') return;
    this.state = 'play';
    $('title').classList.add('hidden');
    $('hud').classList.remove('hidden');
    this.audio.init(); this.audio.resume();
    // lobide başlangıç arabasının içinde bekler (arkada şehir)
    if (!params.get('pos') && this.startCar) { this.player.enterVehicle(this.startCar); this.cam.yaw = this.startCar.heading; this._camInit = false; }
    // açıklama penceresi yok; fare kilitlenmez (lig ekranında YARIŞ BUL'a tıklanabilsin: OYNA tıklaması kilit isteyince
    // tarayıcı kilidi lig ekranı açıldıktan sonra veriyordu, imleç kameraya kilitli kalıyordu — 2026-12-03, kullanıcı)
    $('intro').classList.add('hidden'); this.introOpen = false;
    this.input.pressed.clear(); this.clock.getDelta();
    this.wantLock = false;
    // Android uygulaması: açılışta giriş/kayıt, sonra lig ekranı
    if (window.APP) { this.appHome(); return; }
    // test: ?race=1 doğrudan eşleşme
    if (params.get('race') === '1') { this.race.find(); return; }
    this.race.showLobby();
  }
  // telefon: shader derleme + doku yükleme yükleme ekranında olsun (2026-12-02, A03s: yoksa karta basınca ilk ~10 sn 1–8 kare/sn,
  // 3 sn'lik donmalar; duraklatılmışken hiç çizilmediği için hepsi oyunun ilk saniyelerine yığılıyordu). Her araç türünden
  // (polis dahil) birer örnek kameranın önüne konur, derlenir, bir kare çizilir, silinir (telefonda ~8 sn).
  // Tuzak: çevre yansıma haritası (env.js PMREM) ilk karede üretilir ve sahneye girince bütün Standard malzemeler yansımalı
  // çeşitle yeniden derlenir → önce harita üretilir. Gizli (örnek sayısı 0) bina parçaları da derlensin diye geçici görünür yapılır.
  warmUp() {
    const P = this.player.pos, tmp = [], cam = this.camera, C = this.world.city;
    for (const [i, t] of ['sport'].entries()) {
      try { tmp.push(this.addVehicle(t, { x: P.x + 4 + i * 3, z: P.z + 6, heading: 0 })); } catch (e) { /* tür yoksa geç */ }
    }
    try {
      cam.position.set(P.x, P.y + 4, P.z + 12); cam.lookAt(P.x, P.y + 1, P.z); cam.updateMatrixWorld();
      this.env.update(1 / 60, P, cam);   // envTimer 0 → çevre haritası şimdi üretilir
      if (C?.byKind) { C.update(cam); for (const K of Object.values(C.byKind)) { K.meshes.forEach((m) => { m.visible = true; }); K.far.visible = true; } }
      this.renderer.compile(this.scene, cam);
      if (C?.byKind) C.update(cam);
      this.composer.render();   // dokular ekran kartına yüklensin
    } catch (e) { console.warn('ısındırma:', e); }
    for (const v of tmp) this.removeVehicle(v);
  }
  // uygulama: giriş penceresi (kayıtlı oturum varsa atlanır) → lig ekranı
  async appHome() {
    if (this.race.running || this.race.state === 'count') this.race.quit();
    this.race.hideLobby(); this.race.hideResult();
    await this.league.appAuth();
    this.updateLoginBtn();
    this.race.showLobby();
  }
  updateLoginBtn() { const b = $('plogout'); if (b) b.textContent = this.league.offline ? 'Giriş yap' : 'Çıkış yap'; }
  // açıklama penceresini kapat ve oyunu başlat (tıklama / tuş basışı kullanıcı hareketi → fare kilidi alınabilir)
  closeIntro() {
    $('intro').classList.add('hidden');
    this.introOpen = false;
    this.input.pressed.clear();
    this.wantLock = true;
    this.lock();
    this.clock.getDelta();
  }
  // kilit zaten varsa yeniden isteme; isteğin hemen ardından gelen "kilit yok" olayı ESC sanılmasın (lockGrace).
  // (2026-11-28: ESC → "Oyunun başına dön" iki kez kilit istiyordu — setPaused + drift.hideResult — aradaki bırakma olayı menüyü yeniden açıyordu)
  lock() {
    if (TOUCH) return;   // dokunmatikte fare kilidi yok (kamera araca bağlı)
    if (document.pointerLockElement === this.input.canvas) return;
    this.lockGrace = performance.now() + 600;
    try { const r = this.input.canvas.requestPointerLock?.(); if (r && r.catch) r.catch(() => {}); } catch (e) { /* jest gerekli */ }
  }
  setPaused(p) {
    this.paused = p;
    // duraklatan tuş basışı aynı anda devam ettirmesin
    if (p) { this.pausedAt = performance.now(); this.input.pressed.clear(); this.touchRelease?.(); this.league.showRank(); }
    $('pause').classList.toggle('hidden', !p);
    if (!p) { if (this.wantLock) this.lock(); this.clock.getDelta(); }   // sonuç paneli açıkken imleç serbest kalsın
    this.audio.ctx && (p ? this.audio.ctx.suspend() : this.audio.ctx.resume());
  }
  // çizgi film görünümü aç/kapa: son renk geçişi + boyalı gökyüzü + daha az sis (kapalıyken eski görüntü)
  setToon(on) {
    this.toon = !!on;
    this.toonPass.enabled = this.toon;
    this.env.toon = this.toon;
    this.env.skyUniforms.uToon.value = this.toon ? 1 : 0;
    this.env.envTimer = 0;   // çevre haritası (yansımalar) yeni gökyüzüyle yenilensin
  }
  resize() {
    this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight); this.composer.setSize(innerWidth, innerHeight);
    this.effects.setScale(innerHeight, this.camera.fov);
  }

  // ---------- varlık yönetimi ----------
  addVehicle(type, opts) {
    const v = new Vehicle(type, opts);
    v.pos.y = this.world.surfaceHeight(v.pos.x, v.pos.z, (opts.y ?? 0) + 5);
    if (type === 'boat') v.pos.y = WATER_Y;
    this.scene.add(v.mesh); this.vehicles.push(v);
    v.update(0.0001, this);
    return v;
  }
  removeVehicle(v) {
    if (this.player.vehicle === v) return;
    const i = this.vehicles.indexOf(v); if (i >= 0) this.vehicles.splice(i, 1);
    this.scene.remove(v.mesh);
    v.mesh.traverse((o) => { if (o.isMesh && o.geometry && !o.geometry.userData.shared) o.geometry.dispose(); });
    v.parts.paint.dispose(); v.parts.brake.dispose();
    if (this.lastCar === v) this.lastCar = null;
  }
  // para yalnız sunucudan artar (görev ödülü); burada yalnız harcanır: reason 'ticket' | 'hospital' | 'fine'
  spend(n, reason) { this.league.spend(n, reason); }

  // ---------- olaylar ----------
  onEnterVehicle(v) {
    this.lastCar = v;
    this.cam.lookT = 0;
  }
  onExitVehicle() {}
  onPlayerHurt() { $('hurt').classList.remove('flash'); void $('hurt').offsetWidth; $('hurt').classList.add('flash'); }
  onPedKilled(p, byPlayer) {
    if (byPlayer) this.police.crime(p.role === 'cop' ? 'copKill' : 'kill', p.pos.x, p.pos.z);
  }
  onPedHurt(p, byPlayer) {
    if (byPlayer) this.police.crime(p.role === 'cop' ? 'cophurt' : 'assault', p.pos.x, p.pos.z);
  }
  onVehicleImpact(v, imp, x, y, z, nx, nz) {
    if (imp > 6) this.effects.sparks(x, y, z, Math.min(30, imp), nx, nz);
    this.audio.crash(imp, { x, y, z });
    const P = this.player;
    if (P.vehicle === v) {
      this.effects.shake = Math.max(this.effects.shake, Math.min(0.8, imp / 30));
      if (v.type === 'moto' && imp > 12) {
        const vx = v.vx, vz = v.vz;
        P.exitVehicle(true);
        P.vx = vx * 0.4; P.vz = vz * 0.4; P.vy = 5; P.fallT = 1.4;
        P.damage(imp * 1.2, 'crash');
      } else if (imp > 18) P.damage((imp - 18) * 1.5, 'crash');
    }
  }
  onExplosion(x, y, z, src) {
    this.effects.explosion(x, y, z);
    this.env.explosionFlash(x, y, z);
    this.audio.explosion({ x, y, z });
    this.traffic.alarm(x, z, 60);
    const P = this.player;
    // yarışta araç patlayınca sürücü araçta kalır (kamera patlamayı göstersin; sonuç 2 sn sonra, race.js wreckT)
    if (P.vehicle === src && !(this.race.active && this.race.car === src)) { P.exitVehicle(true); P.damage(200, 'explosion'); }
    for (const v of this.vehicles) {
      if (v === src || v.wrecked) continue;
      const d = Math.hypot(v.pos.x - x, v.pos.z - z);
      if (d < 9) { v.damage(700 * (1 - d / 9), this); const k = (1 - d / 9) * 8; v.vx += (v.pos.x - x) / (d || 1) * k; v.vz += (v.pos.z - z) / (d || 1) * k; v.vy = k * 0.6; }
    }
    for (const p of this.peds) {
      const d = Math.hypot(p.pos.x - x, p.pos.z - z);
      if (d < 7 && p.state !== 'dead') p.hit((p.pos.x - x) / (d || 1) * 8, (p.pos.z - z) / (d || 1) * 8, 200 * (1 - d / 7), !!(src && src.playerHitT > this.time - 15));
    }
    if (!P.vehicle) {
      const d = Math.hypot(P.pos.x - x, P.pos.z - z);
      if (d < 8) { P.damage(90 * (1 - d / 8), 'explosion'); P.fallT = 1; P.vx = (P.pos.x - x) / (d || 1) * 6; P.vz = (P.pos.z - z) / (d || 1) * 6; P.vy = 4; }
    }
    if (src && (src.playerHitT > this.time - 15 || src === P.vehicle || src === this.lastCar)) this.police.crime(src.type === 'police' ? 'copKill' : 'explode', x, z);
  }
  onVehicleSunk(v) {
    if (this.player.vehicle === v) { this.player.exitVehicle(true); this.player.pos.y = WATER_Y - 1.2; this.player.swimming = true; this.hud.notify('Araç battı!'); }
  }
  onWantedCleared(lvl) { if (this.state === 'play' && !this.player.dead) this.hud.notify(lvl >= 3 ? 'Polisten kurtuldun! Temiz iş.' : 'Aranma seviyesi sıfırlandı.'); }

  wasted() {
    const P = this.player;
    if (P.dead) return;
    if (this.race.playerDown('Ağır kaza yaptın.')) return;   // yarış: ölüm paneli yerine yenilgi
    if (P.vehicle) P.exitVehicle(true);
    P.dead = true;
    this.retryMission = this.missions.active ? this.missions.active.m : null;
    this.missions.onPlayerDown(true);
    const failed = this.retryMission ? 'Görev başarısız sayıldı. ' : '';
    this.hud.big('ÖLDÜN', '', '#ff3b4f', 2.4);
    this.audio.jingle('fail');
    setTimeout(() => this.showOver('ÖLDÜN', failed + 'Hastane masrafı $250.', '#ff3b4f', this.paidOptions(
      { label: 'Hastanede uyan (−$250)', fn: () => this.respawnAt('hospital', 250, 'hospital') }, 250, 'hospital'), true), 2200);
  }
  busted() {
    const P = this.player;
    if (P.dead) return;
    if (this.race.playerDown('Yakalandın.')) { this.clearPolice(); return; }
    if (P.vehicle) P.exitVehicle(true);
    P.dead = true;
    this.retryMission = this.missions.active ? this.missions.active.m : null;
    this.missions.onPlayerDown(true);
    const fine = Math.max(100, Math.floor(this.money * 0.1));
    const failed = this.retryMission ? 'Görev başarısız sayıldı. ' : '';
    this.hud.big('TUTUKLANDIN', '', '#5d8bff', 2.4);
    this.audio.jingle('fail');
    setTimeout(() => this.showOver('TUTUKLANDIN', `${failed}Ceza $${fine}.`, '#5d8bff', this.paidOptions(
      { label: `Karakoldan çık (ceza −$${fine})`, fn: () => this.respawnAt('police', fine, 'fine') }, fine, 'fine'), true), 2200);
  }
  // ölüm / tutuklanma: hangi seçenek seçilirse seçilsin masraf ödenir (para sıralamayı etkiler, kaçamak olmasın)
  paidOptions(main, cost, reason) {
    const opts = [main];
    const m = this.retryMission;
    if (m) opts.push({ label: `Görevi tekrar dene: "${m.name}" (−$${cost})`, fn: () => { this.spend(cost, reason); this.restartGame(m); } });
    opts.push({ label: `Oyunun başına dön (−$${cost})`, fn: () => { this.spend(cost, reason); this.restartGame(); } });
    return opts;
  }
  // başarısız görev: ceza yok, hemen yeniden denenebilir
  onMissionFailed(m, msg) {
    if (this.player.dead) return; // ölüm/tutuklanma paneli zaten açılıyor
    this.retryMission = m;
    setTimeout(() => {
      if (this.player.dead || this.overOpen) return;
      this.showOver('GÖREV BAŞARISIZ', msg || '', '#ff4f6d', [{ label: 'Oynamaya devam et', fn: () => this.hideOver() }]);
    }, 1200);
  }
  // lig atlama: tebrik + yeni ligin bilgisi
  onLevelUp(u) {
    this.retryMission = null;
    this.showOver(u.from === u.to ? 'YENİ GÖREV AÇILDI!' : 'LİG ATLADIN!', this.league.levelUpText(u), '#ffd23f', [
      { label: 'Devam et', fn: () => this.hideOver() },
    ], true);
    this.audio.jingle('win');
  }
  // aranma seviyesini ve polis helikopterini temizle
  clearPolice() {
    this.police.level = 0; this.police.clear();
    if (this.police.heli) { this.scene.remove(this.police.heli.g); this.police.heli = null; this.police.spot.intensity = 0; this.police.cone.visible = false; this.audio.heli(null); }
  }
  respawnAt(where, cost, reason) {
    this.hideOver();
    this.police.level = 0; this.police.clear();
    this.spend(cost, reason);
    const p = this.world.poi[where];
    this.player.respawn(p.x, p.z, 0);
    this.cam.yaw = 0; this._camInit = false;
  }
  // ---------- sonuç paneli (ölüm / tutuklanma / başarısız görev) ----------
  showOver(title, sub, color, options, only = false) {
    const opts = [...options];
    if (!only && this.retryMission) { const m = this.retryMission; opts.push({ label: `Görevi tekrar dene: "${m.name}"`, fn: () => this.restartGame(m) }); }
    if (!only) opts.push({ label: 'Oyunun başına dön', fn: () => this.restartGame() });
    this.overOpen = true; this.overOpts = opts;
    this.wantLock = false;
    try { document.exitPointerLock?.(); } catch (e) { /* yok */ }
    $('overT').textContent = title; $('overT').style.color = color; $('overS').textContent = sub;
    $('ohelp').textContent = 'Fareyle tıkla ya da numara tuşuna bas';
    const box = $('overBtns'); box.innerHTML = '';
    opts.forEach((o, i) => {
      const b = document.createElement('button');
      b.innerHTML = `<span class="okey">${i + 1}</span>${o.label}`;
      b.addEventListener('click', () => o.fn());
      box.appendChild(b);
    });
    $('over').classList.remove('hidden');
  }
  hideOver() {
    if (!this.overOpen) return;
    this.overOpen = false; this.overOpts = null;
    $('over').classList.add('hidden');
    this.wantLock = true; this.lock(); this.clock.getDelta();
  }
  // Oyunun başlangıç durumuna dön (para ve tamamlanan görevler korunur). m verilirse o görevi baştan başlat.
  restartGame(m, silent = false) {
    this.hideOver();
    if (this.paused) { this.paused = false; $('pause').classList.add('hidden'); this.audio.ctx?.resume(); }
    if (this.mapOpen) { this.mapOpen = false; $('bigmap').classList.add('hidden'); }
    const P = this.player;
    this.missions.cancel();
    this.clearPolice();
    if (P.vehicle) P.exitVehicle(true);
    for (const v of this.vehicles.slice()) this.removeVehicle(v);
    for (const s of this.world.parkingSpots) { s.vehicle = null; s.cooldown = 0; }
    for (const p of this.peds) p.dispose();
    this.peds.length = 0;
    this.startCar = this.addVehicle('sport', { x: 186.2, y: 0, z: 56, heading: Math.PI, color: '#d4d4cf' });
    // hava yalnız oyunun başına dönüşte değişir (görevi yeniden başlatınca olduğu gibi kalır)
    if (m) {
      P.respawn(m.start.x, m.start.z, 0);
      this.cam.yaw = 0;
      this.missions.start(m);
    } else {
      P.respawn(190.5, 52, -Math.PI / 2);
      P.enterVehicle(this.startCar);   // başlangıç arabasının içinde
      this.cam.yaw = this.startCar.heading; this.env.hour = randomStartHour(); this.env.randomWeather(); this.env.envTimer = 0;
      if (!silent) this.hud.notify('Oyunun başına döndün.', 4);
    }
    this.cam.pitch = 0.18; this._camInit = false;
    this.retryMission = null;
    this.wantLock = true; this.lock(); this.clock.getDelta();
  }
  // ---------- fizik etkileşimleri ----------
  collideVehicles() {
    const V = this.vehicles;
    for (let i = 0; i < V.length; i++) {
      const a = V[i];
      for (let j = i + 1; j < V.length; j++) {
        const b = V[j];
        if (Math.abs(a.pos.x - b.pos.x) > 8 || Math.abs(a.pos.z - b.pos.z) > 8 || Math.abs(a.pos.y - b.pos.y) > 2) continue;
        let done = false;
        for (const ca of a.circles()) {
          if (done) break;
          for (const cb of b.circles()) {
            const dx = ca.x - cb.x, dz = ca.z - cb.z, rr = ca.r + cb.r;
            const d2 = dx * dx + dz * dz;
            if (d2 >= rr * rr || d2 < 1e-6) continue;
            const d = Math.sqrt(d2), nx = dx / d, nz = dz / d, pen = rr - d;
            const ma = a.cfg.mass * (a.driver ? 1 : 1.5), mb = b.cfg.mass * (b.driver ? 1 : 1.5);
            const ia = 1 / ma, ib = 1 / mb, s = ia + ib;
            a.pos.x += nx * pen * ia / s; a.pos.z += nz * pen * ia / s;
            b.pos.x -= nx * pen * ib / s; b.pos.z -= nz * pen * ib / s;
            const vrel = (a.vx - b.vx) * nx + (a.vz - b.vz) * nz;
            if (vrel < 0) {
              a.flip = null; b.flip = null;   // burun etrafında yarım tur çarpışmada biter (vehicles.js flip)
              const jimp = -(1.3) * vrel / s;
              a.vx += nx * jimp * ia; a.vz += nz * jimp * ia;
              b.vx -= nx * jimp * ib; b.vz -= nz * jimp * ib;
              const oax = ca.x - a.pos.x, oaz = ca.z - a.pos.z, obx = cb.x - b.pos.x, obz = cb.z - b.pos.z;
              a.angVel += clamp((oax * nz - oaz * nx) * jimp * ia * 0.35, -2.5, 2.5);
              b.angVel -= clamp((obx * nz - obz * nx) * jimp * ib * 0.35, -2.5, 2.5);
              const imp = -vrel;
              if (imp > 3) {
                const dmg = (imp - 3) * 14;
                a.damage(dmg * (mb / (ma + mb)) * 2, this); b.damage(dmg * (ma / (ma + mb)) * 2, this);
                const cx = (ca.x + cb.x) / 2, cz = (ca.z + cb.z) / 2;
                const pv = a.driver === 'player' ? a : b.driver === 'player' ? b : null;
                const other = pv === a ? b : a;
                if (pv) {
                  other.playerHitT = this.time;
                  this.onVehicleImpact(pv, imp, cx, a.pos.y + 0.7, cz, nx, nz);
                  if (other.type === 'police' && imp > 5 && pv.speed > 6 && pv.speed > other.speed) this.police.crime('ram', cx, cz);
                  if (other.ai instanceof Driver && !other.ai.isCop && Math.random() < 0.35) other.ai.angry = 10;
                } else if (imp > 6) { this.effects.sparks(cx, a.pos.y + 0.7, cz, 8); this.audio.crash(imp * 0.6, { x: cx, y: a.pos.y, z: cz }); }
              }
            }
            done = true; break;
          }
        }
      }
    }
  }
  collidePeds() {
    const P = this.player;
    for (const v of this.vehicles) {
      const sp = v.speed;
      if (sp < 2.5) continue;
      const fx = Math.sin(v.heading), fz = Math.cos(v.heading), rx = -fz, rz = fx;
      const hl = v.cfg.len / 2 + 0.35, hw = v.cfg.wid / 2 + 0.35;
      for (const p of this.peds) {
        if (p.state === 'dead' || p.state === 'down') continue;
        const dx = p.pos.x - v.pos.x, dz = p.pos.z - v.pos.z;
        if (Math.abs(dx) > 5 || Math.abs(dz) > 5 || Math.abs(p.pos.y - v.pos.y) > 1.8) continue;
        const lf = dx * fx + dz * fz, lr = dx * rx + dz * rz;
        if (Math.abs(lf) < hl && Math.abs(lr) < hw) {
          p.hit(v.vx, v.vz, sp * 9, v.driver === 'player');
          this.audio.crash(sp * 0.5, p.pos);
          if (v.driver === 'player') this.effects.shake = Math.max(this.effects.shake, 0.2);
        }
      }
      if (!P.vehicle && !P.dead && v.driver !== 'player') {
        const dx = P.pos.x - v.pos.x, dz = P.pos.z - v.pos.z;
        if (Math.abs(dx) < 5 && Math.abs(dz) < 5 && Math.abs(P.pos.y - v.pos.y) < 1.8) {
          const lf = dx * fx + dz * fz, lr = dx * rx + dz * rz;
          if (Math.abs(lf) < hl && Math.abs(lr) < hw && sp > 3.5 && P.fallT <= 0) {
            P.vx = v.vx * 0.7; P.vz = v.vz * 0.7; P.vy = 3 + sp * 0.15; P.fallT = 1.3;
            P.damage(sp * 3.2, 'car');
            this.audio.crash(sp, P.pos);
          }
        }
      }
    }
  }

  // ---------- kamera ----------
  updateCamera(dt) {
    const P = this.player, cam = this.camera, c = this.cam, inp = this.input;
    const sens = 0.0023;
    if (inp.mouseDX || inp.mouseDY) {
      c.yaw -= inp.mouseDX * sens; c.pitch = clamp(c.pitch + inp.mouseDY * sens, -0.45, 1.15);
      c.lookT = 1.6;
    }
    // klavyeyle dönüş: J/L her zaman, ←/→ yürürken (araçta ←/→ direksiyondur)
    let turn = (inp.down('KeyJ') ? 1 : 0) - (inp.down('KeyL') ? 1 : 0);
    if (!P.vehicle) turn += (inp.down('ArrowLeft') ? 1 : 0) - (inp.down('ArrowRight') ? 1 : 0);
    // kısa dokunuşta az, basılı tutunca hızlı döner; bırakınca hemen durur
    c.turnVel = damp(c.turnVel || 0, clamp(turn, -1, 1) * 2.6, turn ? 4 : 14, dt);
    if (Math.abs(c.turnVel) > 0.01) { c.yaw += c.turnVel * dt; if (turn) c.lookT = 1.6; }
    if (inp.mouseDX) c.mouseT = 1.6;
    c.mouseT = Math.max(0, (c.mouseT || 0) - dt);
    // yaya hizalama yardımı: yürürken/koşarken, tuş ve fare bırakılınca yola paralel hale getir
    if (!P.vehicle && this.steerAssist && !turn && c.mouseT <= 0 && P.speedNow > 0.5) {
      const axis = Math.round(c.yaw / (Math.PI / 2)) * (Math.PI / 2);
      const diff = wrapAngle(axis - c.yaw);
      if (Math.abs(diff) < 0.27) c.yaw += diff * (1 - Math.exp(-5 * dt));
    }
    c.lookT = Math.max(0, c.lookT - dt);
    let target, dist, height, lookAhead, shoulder = 0;
    const v = P.vehicle;
    if (v) {
      if (c.lookT <= 0) {
        const behind = v.forwardSpeed < -3 && !inp.down('KeyS') ? v.heading : v.heading;
        c.yaw = dampAngle(c.yaw, behind, v.speed > 2 ? 3.2 : 1.2, dt);
        c.pitch = damp(c.pitch, 0.2, 2, dt);
      }
      const big = { moto: 4.6, boat: 10, pickup: 7.6, sport: 6.4, police: 7, sedan: 6.8, taxi: 6.8 }[v.type] || 6.8;
      dist = big + Math.min(2.5, v.speed * 0.045);
      if (inp.hit('KeyC')) c.far = !c.far;
      if (c.far) dist *= 1.6;
      target = new THREE.Vector3(v.pos.x, v.pos.y + (v.type === 'boat' ? 1.6 : 1.3), v.pos.z);
      height = 1.1; lookAhead = 3;
      cam.fov = damp(cam.fov, 68 + clamp(v.speed - 12, 0, 45) * 0.32, 3, dt);
    } else {
      target = new THREE.Vector3(P.pos.x, P.pos.y + 1.55, P.pos.z);
      dist = P.swimming ? 4.2 : 3.4 + (P.speedNow > 6 ? 0.6 : 0);
      height = 0.3; shoulder = 0.6; lookAhead = 0;
      cam.fov = damp(cam.fov, P.speedNow > 6 ? 74 : 68, 4, dt);
      if (P.dead) { dist = 6; shoulder = 0; }
    }
    cam.updateProjectionMatrix();
    const fx = Math.sin(c.yaw), fz = Math.cos(c.yaw), rx = -fz, rz = fx;
    const cp = Math.cos(c.pitch), spch = Math.sin(c.pitch);
    const desired = new THREE.Vector3(
      target.x - fx * dist * cp + rx * shoulder,
      target.y + dist * spch + height,
      target.z - fz * dist * cp + rz * shoulder);
    const pivot = new THREE.Vector3(target.x + rx * shoulder * 0.6, target.y, target.z + rz * shoulder * 0.6);
    const frac = this.world.rayFraction(pivot.x, pivot.y, pivot.z, desired.x, desired.y, desired.z);
    desired.lerpVectors(pivot, desired, Math.max(0.12, frac * 0.94));
    const gy = this.world.surfaceHeight(desired.x, desired.z, desired.y);
    if (desired.y < gy + 0.4) desired.y = gy + 0.4;
    if (desired.y < WATER_Y + 0.3 && !P.swimming) desired.y = WATER_Y + 0.3;
    if (!this._camInit) { cam.position.copy(desired); this._camInit = true; }
    const k = v ? 14 : 22;
    cam.position.x = damp(cam.position.x, desired.x, k, dt);
    cam.position.y = damp(cam.position.y, desired.y, k, dt);
    cam.position.z = damp(cam.position.z, desired.z, k, dt);
    if (v) cam.position.lerp(desired, Math.min(1, dt * 8));
    const look = new THREE.Vector3(fx * cp, -spch * 0.6 - 0.05, fz * cp);
    const lp = v ? new THREE.Vector3(target.x + fx * lookAhead, target.y + 0.3, target.z + fz * lookAhead) : cam.position.clone().addScaledVector(look, 10);
    if (!v) lp.y += 0.35;
    const sh = this.effects.shake;
    if (sh > 0) cam.position.add(new THREE.Vector3((Math.random() - 0.5) * sh * 0.4, (Math.random() - 0.5) * sh * 0.4, (Math.random() - 0.5) * sh * 0.4));
    cam.lookAt(lp);
    cam.getWorldDirection(this.camForward);
    this.camForward.y = 0; this.camForward.normalize();
    this.effects.setScale(innerHeight, cam.fov);
  }
  titleCamera(dt) {
    const t = this.time * 0.04;
    const cx = 120, cz = -40;
    this.camera.position.set(cx + Math.cos(t) * 160 + 120, 38 + Math.sin(t * 0.7) * 10, cz + Math.sin(t) * 220);
    this.camera.lookAt(60, 25, -60 + Math.sin(t) * 60);
    this.camera.getWorldDirection(this.camForward); this.camForward.y = 0; this.camForward.normalize();
  }

  // ---------- döngü ----------
  loop() {
    requestAnimationFrame(this.loop);
    const t0 = performance.now();
    let dt = Math.min(this.clock.getDelta(), 1 / 20);
    if (this.paused) {
      if ((this.input.hit('KeyP') || this.input.hit('Escape')) && performance.now() - (this.pausedAt || 0) > 250) this.setPaused(false);
      this.input.endFrame(); return;
    }
    if (this.introOpen) {
      // oyun başı açıklama penceresi: oyun bekler, sahne çizilir; Enter / Space da başlatır
      if (this.input.hit('Enter') || this.input.hit('NumpadEnter') || this.input.hit('Space')) this.closeIntro();
      this.updateCamera(dt);   // arkada oyuncunun başlayacağı yer görünsün
      this.input.endFrame(); this.composer.render(); return;
    }
    if (this.overOpen) {
      // panel açıkken oyun durur; 1/2/3 tuşlarıyla da seçilebilir
      for (let i = 0; i < (this.overOpts || []).length; i++) if (this.input.hit('Digit' + (i + 1)) || this.input.hit('Numpad' + (i + 1))) { this.overOpts[i].fn(); break; }
      this.input.endFrame(); this.composer.render(); return;
    }
    if (this.state === 'play' && !this.mapOpen && this.input.hit('Escape')) { this.setPaused(true); this.input.endFrame(); return; }
    this.frame(dt, true);
    this.frameMs = (this.frameMs || 16) * 0.9 + (performance.now() - t0) * 0.1;
  }
  // test/hata ayıklama: render etmeden simülasyonu ilerlet
  simulate(seconds, dt = 1 / 30) { for (let t = 0; t < seconds; t += dt) this.frame(dt, false); }
  frame(dt, render) {
    const inp = this.input;
    if (this.state === 'play') {
      if (inp.hit('KeyM')) { this.mapOpen = !this.mapOpen; this.mapOpenedAt = performance.now(); $('bigmap').classList.toggle('hidden', !this.mapOpen); if (this.mapOpen) this.hud.drawBigMap(); }
      if (inp.hit('KeyP')) this.setPaused(true);
    }
    if (this.mapOpen) { this.hud.update(0); this.input.endFrame(); if (render) this.composer.render(); return; }
    this.time += dt;
    const P = this.player;
    if (this.state === 'play') {
      if (inp.hit('KeyV')) {
        this.steerAssist = !this.steerAssist;
        this.hud.notify(this.steerAssist ? 'Yola hizalama yardımı: AÇIK (araç ve yürüyüş yola kendiliğinden paralel olur)' : 'Yola hizalama yardımı: KAPALI');
      }
      P.update(dt, inp, this.cam.yaw);
      this.race.control();   // yarış: lobide / geri sayımda / sonuçta araç kilitli
    }
    // araçlar
    const PP = P.vehicle ? P.vehicle.pos : P.pos;
    for (const v of this.vehicles) {
      // uzaktaki polis (oyuncudan > 120 m; Büyük Kaçış'ta 50 kovalayan): yapay zekâ + fizik 3 karede bir, biriken süreyle
      // (2026-11-30: 50 polisle kare süresinin çoğu polis fiziği ve yapay zekâsıydı). Yakındakiler her kare.
      let vdt = dt, lod = false;
      if (v.ai && v.ai.isCop && Math.abs(v.pos.x - PP.x) + Math.abs(v.pos.z - PP.z) > 120 && Math.hypot(v.pos.x - PP.x, v.pos.z - PP.z) > 120) {
        v.lodAcc = (v.lodAcc || 0) + dt; v.lodN = ((v.lodN || 0) + 1) % 3;
        if (v.lodN) continue;
        vdt = Math.min(v.lodAcc, 0.15); v.lodAcc = 0; lod = true;
      } else if (v.lodAcc) { vdt = Math.min(v.lodAcc + dt, 0.15); v.lodAcc = 0; }
      if (v.ai) v.ai.update(vdt);
      // alt adım: normalde eskisi gibi (28 m/s üstü 2); seyrek güncellenen uzak polis adım başına ≤ 2,5 m
      const sub = lod ? Math.max(1, Math.ceil(v.speed * vdt / 2.5)) : v.speed > 28 ? 2 : 1;
      // Büyük Kaçış: yol kenarında bekleyen polis 1 sn oturduktan sonra fiziği atlanır, yalnız tepe lambası yanıp söner
      // barikat araçları da (AI yok) dururken atlanır; çarpılınca (collideVehicles hız verir) fizik yeniden çalışır
      if (v.dormant || (v.roadblock && !v.ai && v.speed < 0.05)) { v.idleT = (v.idleT || 0) + vdt; if (v.idleT > 1) { v.vx = v.vz = 0; v.sirenLights(this); continue; } } else v.idleT = 0;
      for (let s = 0; s < sub; s++) v.update(vdt / sub, this);
    }
    this.collideVehicles();
    this.collidePeds();
    for (const p of this.peds) p.update(dt);
    this.traffic.update(dt);
    if (this.state === 'play') { this.police.update(dt); this.missions.update(dt); this.race.update(dt); }
    this.cleanupVehicles();
    // çevre
    const focus = P.vehicle ? P.vehicle.pos : P.pos;
    if (this.state === 'play') this.updateCamera(dt); else this.titleCamera(dt);
    this.env.update(dt, this.state === 'play' ? focus : this.camera.position, this.camera);
    this.env.tickFlash(dt);
    this.world.update(dt, this.env, this.time);
    this.effects.update(dt);
    this.bloom.strength = 0.38 + this.env.night * 0.42 + this.env.wet * 0.08;
    // gündüz eşik yüksek: güneşteki beyaz yol çizgileri/yaya geçidi/kaldırım 0.92'yi aşıp parlıyordu (orta/yüksek kalite); gece eskisi gibi 0.82
    this.bloom.threshold = 1.5 - this.env.night * 0.68;
    this.toonPass.uniforms.uNight.value = this.env.night;
    // oyuncu farları
    const hv = P.vehicle;
    if (hv && this.env.night > 0.15 && !hv.wrecked) {
      const fx = Math.sin(hv.heading), fz = Math.cos(hv.heading);
      this.headlight.position.set(hv.pos.x + fx * hv.cfg.len * 0.5, hv.pos.y + 0.9, hv.pos.z + fz * hv.cfg.len * 0.5);
      this.headlight.target.position.set(hv.pos.x + fx * 25, hv.pos.y - 1, hv.pos.z + fz * 25);
      this.headlight.intensity = 70 * this.env.night;
    } else this.headlight.intensity = 0;
    // araç far havuzları
    const vehHeadPool = this.env.night * 0.55;
    if (this.vehicles[0]) this.vehicles[0].parts && (this.vehiclesHeadPoolOpacity = vehHeadPool);
    const anyPool = this.vehicles.find((v) => v.mesh.children.length);
    if (anyPool) { const m = findPoolMat(anyPool); if (m) m.opacity = vehHeadPool; }
    // ses
    if (this.audio.ctx) {
      this.audio.listener = { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z };
      let siren = 0;
      for (const v of this.vehicles) if (v.siren && !v.wrecked) siren = Math.max(siren, 1 - Math.hypot(v.pos.x - P.pos.x, v.pos.z - P.pos.z) / 140);
      const ev = hv ? { rpm: rpmOf(hv), throttle: hv.controls.throttle, type: hv.type } : null;
      this.audio.updateLoops({ engine: ev, siren, skid: hv && hv.skidding, rain: this.env.rain, wind: hv ? hv.speed * hv.speed * 0.02 : 0, inCar: !!hv });
    }
    if (this.state === 'play') {
      this.hud.update(dt);
      $('lockhint').classList.toggle('hidden', this.input.locked || this.mapOpen);
    }
    if (render) {
      if (this.world.city) this.world.city.update(this.camera);
      // telefon: neon tabelaların her biri ayrı çizim (ayrı doku); uzun caddede 100+ görünüyordu → yalnız 90 m içindekiler
      if (TOUCH) {
        this.signT = (this.signT || 0) - dt;
        if (this.signT <= 0) {
          this.signT = 0.25; const cp = this.camera.position;
          this.world.cullSigns(cp, 90);
          // yayalar (plajda 55 yaya × ~18 parça = 450+ çizim): 22 m'den uzakta göz/ağız/ayakkabı vb. gizli
          for (const q of this.peds) { const d = q.h?.details; if (!d) continue; const on = (q.pos.x - cp.x) ** 2 + (q.pos.z - cp.z) ** 2 < 484; if (d[0] && d[0].visible !== on) for (const m of d) m.visible = on; }
        }
      }
      this.composer.render();
    }
    this.input.endFrame();
  }
  cleanupVehicles() {
    const P = this.player.pos;
    for (const v of this.vehicles.slice()) {
      if (v.driver === 'player' || v.persistent || v.roadblock) continue;
      const d = Math.hypot(v.pos.x - P.x, v.pos.z - P.z);
      const isCop = (v.ai && v.ai.isCop) || v.copCar;
      if (isCop) continue;
      if (v === this.lastCar && d < 400) continue;
      const parked = this.world.parkingSpots.some((s) => s.vehicle === v);
      if (parked) continue;
      const lim = v.wrecked ? 120 : 250;
      if (d > lim) this.removeVehicle(v);
      else if (v.ai instanceof Driver && d > 170 && !this.traffic.visibleFrom(v.pos.x, v.pos.z)) this.removeVehicle(v);
    }
  }
}

function rpmOf(v) {
  const sp = Math.abs(v.forwardSpeed), max = v.cfg.maxSpeed;
  // tekne: su sürtünmesi yüzünden gerçek en yüksek hız waterTop (~63 km/sa)
  if (v.type === 'boat') return clamp(sp / (v.cfg.waterTop || max), 0, 1) * 0.8 + v.controls.throttle * 0.2;
  const gears = v.cfg.gears || 5, span = max / gears;
  const g = Math.min(gears - 1, Math.floor(sp / span));
  return clamp(0.2 + ((sp - g * span) / span) * 0.75 + (g === 0 ? 0 : 0.05), 0.15, 1);
}
let poolMatCache = null;
function findPoolMat(v) {
  if (poolMatCache) return poolMatCache;
  v.mesh.traverse((o) => { if (o.isMesh && o.material.blending === THREE.AdditiveBlending && o.material.map) poolMatCache = o.material; });
  return poolMatCache;
}
function localStorageGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function localStorageSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* yok */ } }
function updateParam(k, v) { const p = new URLSearchParams(location.search); p.set(k, v); return p.toString(); }
void wrapAngle;

// açılış çubuğu: indirme %90'a kadar, şehir kurulumu son dilim; bitince tamamen yeşil, sonra ekran kaybolur
const bootBar = document.querySelector('#loading .ld-bar div');
let bootFloor = 0, bootDone = false;
(function tickBoot() {
  if (bootDone) return;
  setBar(bootBar, Math.max(bootFloor, 0.9 * downloadProgress(BOOT_FILES)));
  requestAnimationFrame(tickBoot);
})();
function hideLoading() {
  const ld = document.getElementById('loading');
  if (!ld || ld.classList.contains('done')) return;
  bootDone = true; setBar(bootBar, 1);
  setTimeout(() => { ld.classList.add('done'); setTimeout(() => ld.remove(), 700); }, 450);
}
// "Yükleniyor..." ekranı önce boyansın, ağır şehir kurulumu sonra başlasın
requestAnimationFrame(() => setTimeout(async () => {
  // hazır bina modelleri (yüklenemezse şehir eski kutu binalarla kurulur)
  let kit = null;
  // araç modelleri binalarla aynı anda iner (yüklenemezse kodla çizilen araçlar kullanılır)
  const vkit = params.get('vkit') === '0' ? null
    : loadVehicleKit().catch((e) => { console.warn('Araç modelleri yüklenemedi, basit araçlar kullanılıyor:', e); });
  if (params.get('kit') !== '0') {
    try { kit = await loadBuildingKit(params.get('q') || localStorageGet('pn_quality') || 'low'); }
    catch (e) { console.warn('Bina modelleri yüklenemedi, basit binalar kullanılıyor:', e); }
  }
  await vkit;
  // indirmeler bitti: çubuk kurulum dilimine geçsin ve boyansın, sonra (eşzamanlı, ağır) kurulum
  bootFloor = 0.92;
  await new Promise((res) => requestAnimationFrame(() => setTimeout(res, 60)));
  try {
    const game = new Game(kit);
    // ilk kare çizildikten sonra yükleme ekranını kaldır
    requestAnimationFrame(() => requestAnimationFrame(hideLoading));
    void game;
  } catch (e) {
    console.error(e);
    hideLoading();
    const el = document.getElementById('fatal');
    if (el) { el.textContent = 'Oyun başlatılamadı: ' + e.message; el.classList.remove('hidden'); }
  }
}, 30));
