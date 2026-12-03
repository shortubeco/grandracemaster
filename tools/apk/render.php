<?php
// Android uygulamasının index.html'i: oyun.php'yi uygulama modunda (girişsiz, kayıtsız) çalıştırıp çıktısını yazar.
// php tools/apk/render.php > <hedef>/index.html   (tools/apk/build.mjs çağırır)
declare(strict_types=1);
define('APP_BUILD', true);
define('APP_SITE', getenv('APP_SITE') ?: 'https://grm.trthabercanli.com/');   // Grand Race Master sitesi: lig tabloları (uygulama dışında tarayıcıda açılır)
// giriş/kayıt/rekor kaydı bu sitenin lig.php'sine (MainActivity Net köprüsü). Test: APP_API=http://localhost:8099/ + adb reverse
define('APP_API', (getenv('APP_API') ?: APP_SITE) . 'lig.php');
$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
chdir(dirname(__DIR__, 2));
require dirname(__DIR__, 2) . '/oyun.php';
