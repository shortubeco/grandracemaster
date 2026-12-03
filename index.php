<?php
// Grand Race Master — sitenin ana sayfası: oyunun kısa anlatımı, OYNA, 10 ligin tabloları (ilk 20), giriş / kayıt.
// Oyunun kendisi oyun.php'de.
declare(strict_types=1);
require __DIR__ . '/server/db.php';

$boards = []; $me = null; $dbError = false;
try {
    $pid = currentPlayerId();
    session_write_close();
    if ($pid) $me = playerState($pid);
    foreach (LEAGUES as $i => $_) $boards[$i] = leagueBoard($i, 20);
} catch (Throwable $e) {
    $dbError = true;
    error_log('index.php: ' . $e->getMessage());
}
$active = $me ? $me['league'] : 1;   // açık gelen lig sekmesi: oyuncunun ligi
$openAuth = !$me && isset($_GET['giris']);
$css = filemtime(__DIR__ . '/css/landing.css');

function h(string $s): string { return htmlspecialchars($s, ENT_QUOTES, 'UTF-8'); }
?><!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Grand Race Master — Ligler</title>
<link rel="stylesheet" href="css/landing.css?v=<?= $css ?>">
</head>
<body>
<header class="top" id="top">
  <div class="logo"><span class="l1">GRAND RACE</span><span class="l2">Master</span></div>
  <div class="who">
    <?php if ($me): ?>
      <span><b><?= h($me['username']) ?></b> · <?= h(LEAGUES[$me['league']]) ?> Ligi · <?= $me['points'] ?> puan</span>
      <button id="logout" class="link">Çıkış</button>
    <?php else: ?>
      <button id="login" class="link">Giriş yap</button>
    <?php endif; ?>
  </div>
</header>

<section class="hero">
  <div class="sun"></div>
  <p class="tag"><span lang="en">Palmera City</span>'de bire bir yarış</p>
  <a class="play" id="play" href="oyun.php">OYNA</a>
  <!-- nasıl oynanır: üç adım -->
  <div class="how">
    <div><b>1</b><span>Seviyene göre bir <em>rakiple eşleş</em>.</span></div>
    <div><b>2</b><span><em>Finiş çizgisine ilk varan</em> kazanır. Köşelerde <em>drift yapıp</em> hızlıca köşeyi geçebilirsin.</span></div>
    <div><b>3</b><span>Galibiyet <em><?= WIN_POINTS ?> puan</em>, yenilgi 0. <em><?= PROMOTE_AT ?> puanı geçen</em> üst lige çıkar.</span></div>
  </div>
  <?php $apk = __DIR__ . '/indir/GrandRaceMaster.apk'; if (is_file($apk)): ?>
  <!-- Android uygulaması (tools/apk/build.mjs → indir/GrandRaceMaster.apk) -->
  <div class="apkbox">
    <a class="apk" href="indir/GrandRaceMaster.apk?v=<?= filemtime($apk) ?>" download="GrandRaceMaster.apk">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10h10v7a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1z"/><path d="M7 9a5 5 0 0 1 10 0z"/><path d="M9 18v3M15 18v3M4.5 10.5v5M19.5 10.5v5M9 5L7.5 3M15 5l1.5-2"/></svg>
      <span><b>Android uygulamasını indir</b><small>APK · <?= number_format(filesize($apk) / 1048576, 1, ',', '') ?> MB</small></span>
    </a>
    <p>Kurarken telefon "bilinmeyen kaynaklardan yükleme" izni ister. Uygulamada da hesabınla girersin, puanların burada görünür.</p>
  </div>
  <?php endif; ?>
</section>

<main>
  <!-- oyundan 3 ekran görüntüsü (img/ekran/1–3.jpg, 1280×720; 2026-12-03, kullanıcı) -->
  <div class="shots ekran">
    <?php foreach ([1 => 'Rakibinle yan yana başla', 2 => 'Yan sokaklar konteynerlerle kapalı: rota ikiniz için aynı', 3 => 'Gece yarışında finişe son düzlük'] as $n => $cap): $f = __DIR__ . "/img/ekran/$n.jpg"; if (!is_file($f)) continue; ?>
    <figure><img src="img/ekran/<?= $n ?>.jpg?v=<?= filemtime($f) ?>" alt="<?= h($cap) ?>" loading="lazy" width="1280" height="720"><figcaption><?= h($cap) ?></figcaption></figure>
    <?php endforeach; ?>
  </div>
  <h1>Ligler</h1>
  <?php if ($dbError): ?><p class="err">Lig tabloları şu an yüklenemedi.</p><?php endif; ?>
  <!-- 10 lig sekmesi: en alttan (Çaylak) en üste (Efsane); açık gelen oyuncunun ligi -->
  <nav class="ltabs" id="ltabs">
    <?php foreach (LEAGUES as $i => $name): ?>
    <button type="button" data-l="<?= $i ?>" class="lgt-<?= $i ?><?= $i === $active ? ' on' : '' ?><?= $me && $i === $me['league'] ? ' mine' : '' ?>"><small><?= $i ?>.</small> <?= h($name) ?></button>
    <?php endforeach; ?>
  </nav>
  <?php $mine = fn($r) => $me && $r['username'] === $me['username'] ? ' class="me"' : ''; ?>
  <?php foreach (LEAGUES as $i => $name): $B = $boards[$i] ?? []; ?>
  <section class="league lgt-<?= $i ?><?= $i === $active ? '' : ' hidden' ?>" id="lig-<?= $i ?>">
    <div class="linfo"><b><?= h($name) ?> Ligi</b><span><?= $i ?>. lig / <?= LAST_LEAGUE ?><?= $i === LAST_LEAGUE ? ' · en profesyoneller' : ' · ' . PROMOTE_AT . ' puanı geçen ' . h(LEAGUES[$i + 1]) . ' Ligi\'ne çıkar' ?></span></div>
    <div class="boards one">
      <table>
        <thead><tr><th>#</th><th>Oyuncu</th><th>G</th><th>Y</th><th>Puan</th></tr></thead>
        <tbody>
        <?php foreach ($B as $k => $r): ?>
          <tr<?= $mine($r) ?>><td><?= $k + 1 ?></td><td><?= h($r['username']) ?></td><td><?= (int) $r['wins'] ?></td><td><?= (int) $r['losses'] ?></td><td><?= (int) $r['points'] ?></td></tr>
        <?php endforeach; ?>
        <?php if (!$B): ?><tr class="empty"><td colspan="5">Bu ligde henüz oyuncu yok.</td></tr><?php endif; ?>
        </tbody>
      </table>
      <?php if ($me && $me['league'] === $i && $me['rank'] > 20): ?><p class="myrank">Sen: <b><?= $me['rank'] ?>.</b> sıra · <?= $me['points'] ?> puan</p><?php endif; ?>
    </div>
  </section>
  <?php endforeach; ?>
</main>

<footer class="foot">
  <div class="logo small"><span class="l1">GRAND RACE</span><span class="l2">Master</span></div>
  <p>Bire bir yarış · Tarayıcıda oynanır, kurulum gerekmez.</p>
  <nav>
    <a href="oyun.php" id="footplay">Oyna</a>
    <a href="#top">Başa dön</a>
  </nav>
  <p class="copy">© <?= date('Y') ?> Grand Race Master. Tüm hakları saklıdır.</p>
</footer>

<div id="auth" class="modal<?= $openAuth ? '' : ' hidden' ?>">
  <form class="box" id="authform" autocomplete="on">
    <h2>Giriş yap</h2>
    <p class="sub">Yarışmak için hesabınla gir. Hesabın yoksa aynı bilgilerle "Kayıt ol"a bas: Çaylak Ligi'nden başlarsın.</p>
    <label>Kullanıcı adı <input name="u" maxlength="20" autocomplete="username" required></label>
    <label>Şifre <input name="p" type="password" minlength="6" maxlength="72" autocomplete="current-password" required></label>
    <p class="msg" id="authmsg"></p>
    <div class="row">
      <button type="submit" data-a="login" class="play small">Giriş</button>
      <button type="submit" data-a="register" class="play small alt">Kayıt ol</button>
    </div>
    <button type="button" class="link" id="authclose">Kapat</button>
  </form>
</div>

<script>
(() => {
  const logged = <?= $me ? 'true' : 'false' ?>;
  const $ = (id) => document.getElementById(id);
  const openAuth = () => { $('auth').classList.remove('hidden'); $('authform').u.focus(); };
  // OYNA: girişliyse oyun; değilse giriş penceresi, girişten sonra oyun
  for (const a of [$('play'), $('footplay')]) a.addEventListener('click', (e) => { if (logged) return; e.preventDefault(); openAuth(); });
  // lig sekmeleri
  document.querySelectorAll('#ltabs button').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('#ltabs button').forEach((x) => x.classList.toggle('on', x === b));
    document.querySelectorAll('main .league').forEach((s) => s.classList.toggle('hidden', s.id !== 'lig-' + b.dataset.l));
  }));
  $('login')?.addEventListener('click', openAuth);
  $('authclose').addEventListener('click', () => $('auth').classList.add('hidden'));
  $('logout')?.addEventListener('click', async () => {
    await fetch('lig.php', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{"a":"logout"}' });
    location.href = './';
  });
  // giriş / kayıt: hangi düğmeye basıldıysa o
  let action = 'login';
  document.querySelectorAll('#authform [data-a]').forEach((b) => b.addEventListener('click', () => { action = b.dataset.a; }));
  $('authform').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target, msg = $('authmsg');
    msg.textContent = action === 'register' ? 'Hesap açılıyor…' : 'Giriş yapılıyor…';
    try {
      const r = await fetch('lig.php', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ a: action, u: f.u.value.trim(), p: f.p.value }) });
      const j = await r.json();
      if (j.ok) { location.href = 'oyun.php'; return; }
      msg.textContent = j.error || 'Bir hata oldu.';
    } catch (err) { msg.textContent = 'Sunucuya ulaşılamadı.'; }
  });
  if (!$('auth').classList.contains('hidden')) $('authform').u.focus();
})();
</script>
</body>
</html>
