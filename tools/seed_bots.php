<?php
// Sahte oyuncuları (yarış rakipleri) siler / yeniden oluşturur (yalnız komut satırından).
//   php tools/seed_bots.php          → botları sil + yeniden oluştur
//   php tools/seed_bots.php --sil    → yalnız botları sil
// Yeni kurulumda (hosting) tablolar ilk açılışta botlarla birlikte kurulur; bu araç yereldeki mevcut veritabanı için.
declare(strict_types=1);
if (PHP_SAPI !== 'cli') exit;
require __DIR__ . '/../server/db.php';
require_once __DIR__ . '/../server/seed.php';

$pdo = db();
echo 'silinen bot: ', deleteBots($pdo), "\n";
if (in_array('--sil', $argv, true)) exit;
echo 'eklenen bot: ', seedBots($pdo, random_int(1, 1 << 30)), "\n";
foreach (LEAGUES as $i => $name) {
    $n = $pdo->query("SELECT count(*) FROM players WHERE league = $i")->fetchColumn();
    echo str_pad($name, 10), " oyuncu $n\n";
}
