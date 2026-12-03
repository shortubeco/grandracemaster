<?php
// Grand Race Master — oyun sayfası. Giriş yapmış oyuncunun lig durumunu (sunucu, PostgreSQL) sayfaya gömer.
// Giriş yoksa sitenin ana sayfasına (sıralamalar + giriş) gönderir. Yalnız yerelde ?nosave=1: kayıtsız test oyunu.
declare(strict_types=1);
require __DIR__ . '/server/db.php';

$local = in_array($_SERVER['REMOTE_ADDR'] ?? '', ['127.0.0.1', '::1'], true);
// Android uygulaması (tools/apk/build.ps1 bu sayfayı APP_BUILD tanımlı olarak index.html'e yazar): girişsiz, kayıtsız;
// rekor tabloları yalnız web sitesinde (APP_SITE)
$app = defined('APP_BUILD');
$site = $app ? APP_SITE : './';
$offline = $app || ($local && ($_GET['nosave'] ?? '') === '1');
$player = null;
if (!$offline) {
    try {
        $pid = currentPlayerId();
        session_write_close();
        $player = $pid ? playerState($pid) : null;
    } catch (Throwable $e) {
        error_log('oyun.php: ' . $e->getMessage());
        http_response_code(503);
        exit('Sunucuya şu an ulaşılamıyor. Biraz sonra yeniden dene.');
    }
    if (!$player) { header('Location: ./?giris=1'); exit; }
}
// Her JS modülü değiştiğinde tarayıcı önbelleği atlansın diye import map'e sürüm ekle
// Yayın kopyasında three.js eklentileri kökteki jsm/ klasöründedir (hosting zip açıcısı derin yolları atlıyordu)
$addons = is_dir(__DIR__ . '/jsm') ? './jsm/' : './vendor/three/jsm/';
$imports = ['three' => './vendor/three/build/three.module.js', 'three/addons/' => $addons];
$latest = 0;
foreach (glob(__DIR__ . '/js/*.js') ?: [] as $js) {
    $t = filemtime($js);
    $latest = max($latest, $t);
    $rel = substr(str_replace('\\', '/', $js), strlen(str_replace('\\', '/', __DIR__)) + 1);   // js/x.js
    $imports['./' . $rel] = './' . $rel . '?v=' . $t;
}
$latest = max($latest, filemtime(__DIR__ . '/css/style.css'));
$version = '1.0.' . $latest;
// yükleme çubuğu için veri dosyalarının gerçek boyutları (gzip'li sunucuda Content-Length sıkıştırılmış boyutu verir)
$sizes = [];
foreach (glob(__DIR__ . '/assets/web/*.{json,bin,pak}', GLOB_BRACE) ?: [] as $f) $sizes[basename($f)] = filesize($f);
// model/doku sürümleri (assets/web altındaki her dosyanın değişme zamanı): adrese ?v= eklenir, dosya değişince adres değişir.
// assets/web/.htaccess bu dosyaları 1 yıl önbellekte tutar; değişmeyenler bir daha indirilmez.
$assetVer = [];
$aw = __DIR__ . '/assets/web/';
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($aw, FilesystemIterator::SKIP_DOTS)) as $f) {
    if ($f->getFilename()[0] === '.') continue;
    $assetVer[strtr(substr($f->getPathname(), strlen($aw)), '\\', '/')] = $f->getMTime();
}
?><!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<title>Grand Race Master</title>
<link rel="stylesheet" href="css/style.css?v=<?= htmlspecialchars($version) ?>">
<script type="importmap">
<?= json_encode(['imports' => $imports], JSON_UNESCAPED_SLASHES) ?>
</script>
<script>window.APP = <?= $app ? 'true' : 'false' ?>;<?php if ($app): ?>
window.APP_API = <?= json_encode(APP_API, JSON_UNESCAPED_SLASHES) ?>;   // uygulama: giriş/kayıt ve rekorlar (MainActivity GDMNet köprüsü)<?php endif; ?>

window.PLAYER =<?= json_encode($player, JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) ?>;
window.LEAGUE_CFG = <?= json_encode(leaguesForClient(), JSON_UNESCAPED_UNICODE | JSON_HEX_TAG) ?>;
window.ASSET_SIZES = <?= json_encode((object) $sizes) ?>;
window.ASSET_VER = <?= json_encode((object) $assetVer, JSON_UNESCAPED_SLASHES) ?>;</script>
</head>
<body>
<canvas id="game"></canvas>
<div id="hurt"></div>
<div id="loading">
  <div class="ld-logo">GRAND RACE <span>Master</span></div>
  <div class="ld-text">Yükleniyor<span class="ld-dots"><i>.</i><i>.</i><i>.</i></span></div>
  <div class="ld-bar"><div></div></div>
  <div class="ld-sub">Şehir inşa ediliyor, lastikler ısınıyor…</div>
</div>

<div id="title">
  <div class="sun"></div>
  <div class="logo">
    <div class="logo-top">GRAND RACE</div>
    <div class="logo-bottom">Master</div>
    <div class="logo-sub"><span lang="en">Palmera City</span>'de bire bir yarış: finişe ilk var, ligde yüksel</div>
  </div>
  <div class="menu">
    <button id="play">OYNA</button>
    <label>Grafik
      <select id="quality">
        <option value="high">Yüksek</option>
        <option value="medium">Orta</option>
        <option value="low">Düşük</option>
      </select>
    </label>
    <label class="chk"><input type="checkbox" id="sound" checked> Ses</label>
  </div>
  <div class="controls pcontrols car">
    <div class="ph">Tuşlar</div>
    <div><kbd>↑</kbd> gaz · <kbd>↓</kbd> geri</div><div><kbd>←</kbd><kbd>→</kbd> direksiyon</div>
    <div><kbd class="wide">Space</kbd> el freni (drift)</div><div><kbd class="wide">Ctrl</kbd> ön fren (180 derece dönüş)</div>
    <div><kbd>C</kbd> kamera</div><div><kbd>M</kbd> harita</div>
  </div>
  <div class="tplayer"><?php if ($player): ?><?= htmlspecialchars($player['username']) ?> · <a href="./">Rekorlar</a><?php elseif ($app): ?><a href="<?= htmlspecialchars($site) ?>">Rekor tabloları web sitesinde</a><?php else: ?>Çevrimdışı test (kayıt yok) · <a href="./">Rekorlar</a><?php endif; ?></div>
</div>

<div id="hud" class="hidden">
  <div id="topright">
    <div id="leaguebadge"></div>
    <div id="stars"></div>
    <div id="money" style="display:none">$0</div><!-- para kalktı (Drift Park); HUD hâlâ yazdığı için gizli duruyor -->
    <div id="clockrow">Saat: <span id="clock">18:00</span></div>
  </div>
  <div id="mapwrap">
    <canvas id="minimap" width="220" height="220"></canvas>
    <div id="hpbar"><div id="hpfill"></div></div>
  </div>
  <div id="speedo">
    <div><span id="speed">0</span><small> km/sa</small></div>
    <div id="vehname"></div>
  </div>
  <div id="keyhelp"><div><b>M</b> büyük harita</div><div><b>ESC</b> menü ve tuşlar</div></div>
  <div id="objective"></div>
  <div id="mtimer"></div>
  <div id="mreward"><div id="mrmoney"></div><div id="mrtime"></div></div>
  <div id="prompt"></div>
  <div id="notify"></div>
  <div id="radiopop"></div>
  <div id="missioncard"></div>
  <div id="big"><div id="bigtitle"></div><div id="bigsub"></div><div id="bignote"></div></div>
  <div id="lockhint" class="hidden">Fare ile bakmak için oyuna tıkla</div>
</div>

<div id="bigmap" class="hidden">
  <button id="mapclose" type="button" aria-label="Haritayı kapat" title="Haritayı kapat">✕</button>
  <canvas id="bigmapcanvas"></canvas>
</div>

<div id="pause" class="hidden">
  <div class="pbox">
    <h2>DURAKLATILDI</h2>
    <button id="resume">Devam et</button>
    <button id="psound">Ses: Açık</button>
    <button id="prestart">Yarıştan çık</button>
    <?php if ($app): ?><button id="plogout">Çıkış yap</button><?php endif; ?>
    <div class="controls pcontrols car">
      <div class="ph">Tuşlar</div>
      <div><kbd>↑</kbd> gaz · <kbd>↓</kbd> geri</div><div><kbd>←</kbd><kbd>→</kbd> direksiyon</div>
      <div><kbd class="wide">Space</kbd> el freni (drift)</div><div><kbd class="wide">Ctrl</kbd> ön fren (180 derece dönüş)</div>
      <div><kbd>C</kbd> kamera</div><div><kbd>M</kbd> harita</div>
    </div>
    <?php if ($app): ?><p>Rekor tabloları web sitesinde: <a href="<?= htmlspecialchars($site) ?>" target="_blank">Sıralamalar</a></p>
    <?php else: ?><p>Yarıştan çıkmak yenilgi sayılır. Puanların hesabına kaydedilir. <a href="./" target="_blank">Lig tabloları</a></p><?php endif; ?>
  </div>
</div>
<?php if ($app): ?>
<!-- Android uygulaması: açılışta giriş / kayıt (js/league.js appAuth); sonra oyun kartları -->
<div id="applogin" class="hidden">
  <div class="albox">
    <div class="al-logo">GRAND RACE <span>Master</span></div>
    <div class="al-tabs"><button type="button" data-m="login" class="on">Giriş yap</button><button type="button" data-m="register">Kayıt ol</button></div>
    <form id="alform" autocomplete="on">
      <input id="aluser" name="username" autocomplete="username" autocapitalize="off" spellcheck="false" maxlength="20" placeholder="Kullanıcı adı">
      <input id="alpass" name="password" type="password" autocomplete="current-password" maxlength="72" placeholder="Şifre (en az 6 karakter)">
      <div id="alerr"></div>
      <button type="submit" id="algo">Giriş yap</button>
    </form>
    <button type="button" id="alguest">Giriş yapmadan oyna (rekor kaydedilmez)</button>
  </div>
</div>
<?php endif; ?>
<div id="intro" class="hidden">
  <div class="ibox">
    <button class="iclose" id="introX" title="Kapat ve başla">✕</button>
    <h2>Hoş geldin!</h2>
    <ul id="introList"></ul>
    <button class="istart" id="introGo">BAŞLA</button>  </div>
</div>
<div id="over" class="hidden">
  <div class="obox">
    <h2 id="overT"></h2>
    <p id="overS"></p>
    <div id="overBtns"></div>
    <p class="ohelp" id="ohelp"></p>
  </div>
</div>
<div id="fatal" class="hidden"></div>

<script type="module" src="./js/main.js"></script>
</body>
</html>
