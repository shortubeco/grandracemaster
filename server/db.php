<?php
// Grand Race Master — veritabanı bağlantısı, tablolar, lig ve yarış kuralları.
// Ayarlar: proje kökündeki config.local.php (yayın paketine girmez; hostingte elle oluşturulur).
// Oyun (2026-12-03, kullanıcı): iki kişilik yarış. Başlangıçtan finişe ilk varan kazanır: 3 puan, kaybeden 0.
// 10 lig; ligde 100 puanı geçen üst lige çıkar (puanı sıfırlanır). Her ligde sınırsız yarış.
// Rakip seviyeye (lige) göre rastgele eşleşir; ilk aşamada rakipler sahte oyuncular (players.bot), gerçek oyuncular
// geldikçe eşleşmeye onlar girecek (2. aşama: Node.js WebSocket sunucusu).
declare(strict_types=1);

// ligler: 1 en alt, 10 en üst (en profesyoneller)
const LEAGUES = [
    1 => 'Çaylak', 2 => 'Acemi', 3 => 'Sokak', 4 => 'Asfalt', 5 => 'Turbo',
    6 => 'Nitro', 7 => 'Pist', 8 => 'Usta', 9 => 'Şampiyon', 10 => 'Efsane',
];
const LAST_LEAGUE = 10;
const WIN_POINTS = 3;
const PROMOTE_AT = 100;      // bu puanı GEÇEN (> 100) üst lige çıkar
const BOT_CAP = 99;          // sahte oyuncular alt liglerde lig atlamaz (puanları 99'da durur)
const RACE_MAX_MS = 300000;  // 5 dk: daha uzun süren yarış sayılmaz
// parkurlar (2026-12-03, kullanıcı: "her lig için 3 yarış, her ligin yarışları farklı, lig zorlaştıkça pist uzunluğu artsın"):
// id => [lig, en kısa makul süre (sn) ≈ uzunluk / 62 m/s]. Lig L'nin parkurları id 3L−2 … 3L. Yerleşim, ad, uzunluk: js/race.js TRACKS
const TRACKS = [1 => [1, 10], 2 => [1, 10], 3 => [1, 10], 4 => [2, 12], 5 => [2, 12], 6 => [2, 12], 7 => [3, 16], 8 => [3, 16], 9 => [3, 16],
    10 => [4, 20], 11 => [4, 20], 12 => [4, 20], 13 => [5, 24], 14 => [5, 24], 15 => [5, 24], 16 => [6, 29], 17 => [6, 29], 18 => [6, 29],
    19 => [7, 34], 20 => [7, 34], 21 => [7, 34], 22 => [8, 41], 23 => [8, 41], 24 => [8, 41], 25 => [9, 47], 26 => [9, 47], 27 => [9, 47],
    28 => [10, 54], 29 => [10, 54], 30 => [10, 54]];
function tracksFor(int $league): array { return array_keys(array_filter(TRACKS, fn($t) => $t[0] === $league)); }

// sahte oyuncunun sürüş becerisi (0–1): ligle artar, oyuncuya göre ±0,05 (sabit: id'den)
function botSkill(int $league, int $id): float {
    $base = 0.05 + ($league - 1) * 0.1;
    $j = (($id * 37) % 21 - 10) / 200;
    return round(max(0.0, min(1.0, $base + $j)), 3);
}
// zor rakip (2026-12-03, kullanıcı: "her 3 yarıştan birinde zor bir rakip gelsin, yarışçı yenemesin ya da yenerken çok zorlansın"):
// oyuncunun her HARD_EVERY. yarışında ligin en iyi sahte oyuncularından biri, en yüksek beceriyle. 1'in üstü = aracı da güçlü
// (js/race.js: en yüksek hız ve ivme × skill): üst liglerde oyuncular iyi olduğu için daha fazla
const HARD_EVERY = 3;
function hardSkill(int $league): float { return $league >= 9 ? 1.1 : ($league >= 6 ? 1.06 : ($league >= 3 ? 1.03 : 1.0)); }

function db(): PDO {
    static $pdo = null;
    if ($pdo) return $pdo;
    $file = __DIR__ . '/../config.local.php';
    if (!is_file($file)) throw new RuntimeException('config.local.php yok');
    $c = require $file;
    $pdo = new PDO("pgsql:host={$c['host']};port={$c['port']};dbname={$c['db']}", $c['user'], $c['pass'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    ]);
    if (!$pdo->query("SELECT to_regclass('public.races')")->fetchColumn()) {
        createTables($pdo);
        require_once __DIR__ . '/seed.php';
        seedBots($pdo);   // yeni kurulumda ligler boş görünmesin
    }
    return $pdo;
}

function createTables(PDO $pdo): void {
    $pdo->exec(<<<SQL
CREATE TABLE IF NOT EXISTS players (
  id         SERIAL PRIMARY KEY,
  username   VARCHAR(20) NOT NULL,
  uname_lc   VARCHAR(20) NOT NULL UNIQUE,
  pass_hash  TEXT NOT NULL,
  league     SMALLINT NOT NULL DEFAULT 1,
  points     INT NOT NULL DEFAULT 0,      -- bu ligdeki puan (lig atlayınca 0)
  wins       INT NOT NULL DEFAULT 0,
  losses     INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
  bot        BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS players_league_points ON players (league, points DESC);
CREATE TABLE IF NOT EXISTS races (
  id          BIGSERIAL PRIMARY KEY,
  player_id   INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  opponent_id INT REFERENCES players(id) ON DELETE SET NULL,
  track       SMALLINT NOT NULL,
  league      SMALLINT NOT NULL,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at    TIMESTAMPTZ,
  result      VARCHAR(10),                 -- win | loss | abandon | rejected
  time_ms     INT,
  points      SMALLINT
);
CREATE INDEX IF NOT EXISTS races_player ON races (player_id, id DESC);
CREATE TABLE IF NOT EXISTS app_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  player_id  INT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
SQL);
}

function startSession(): void {
    if (session_status() === PHP_SESSION_ACTIVE) return;
    session_name('grmsess');
    session_set_cookie_params([
        'lifetime' => 60 * 60 * 24 * 60, 'path' => '/', 'httponly' => true, 'samesite' => 'Lax',
        'secure' => !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off',
    ]);
    session_start();
}

// Android uygulaması: giriş/kayıtta verilen anahtar her istekte X-App-Token başlığıyla gelir (sunucuda yalnız sha256'sı durur)
function appToken(): string {
    $t = (string) ($_SERVER['HTTP_X_APP_TOKEN'] ?? '');
    return preg_match('/^[0-9a-f]{64}$/', $t) ? $t : '';
}
function issueAppToken(int $pid): string {
    $t = bin2hex(random_bytes(32));
    db()->prepare('INSERT INTO app_tokens (token_hash, player_id) VALUES (?, ?)')->execute([hash('sha256', $t), $pid]);
    return $t;
}
function dropAppToken(string $t): void {
    db()->prepare('DELETE FROM app_tokens WHERE token_hash = ?')->execute([hash('sha256', $t)]);
}
function currentPlayerId(): ?int {
    $t = appToken();
    if ($t !== '') {
        $st = db()->prepare('SELECT player_id FROM app_tokens WHERE token_hash = ?');
        $st->execute([hash('sha256', $t)]);
        $v = $st->fetchColumn();
        return $v ? (int) $v : null;
    }
    startSession();
    return isset($_SESSION['pid']) ? (int) $_SESSION['pid'] : null;
}

// ligdeki sıra: puan, sonra galibiyet
function playerState(int $pid): ?array {
    $pdo = db();
    $st = $pdo->prepare('SELECT id, username, league, points, wins, losses FROM players WHERE id = ?');
    $st->execute([$pid]);
    $p = $st->fetch();
    if (!$p) return null;
    $r = $pdo->prepare('SELECT 1 + COUNT(*) FROM players WHERE league = ? AND (points > ? OR (points = ? AND wins > ?))');
    $r->execute([$p['league'], $p['points'], $p['points'], $p['wins']]);
    $n = $pdo->prepare('SELECT COUNT(*) FROM players WHERE league = ?');
    $n->execute([$p['league']]);
    return [
        'id' => (int) $p['id'], 'username' => $p['username'], 'league' => (int) $p['league'], 'points' => (int) $p['points'],
        'wins' => (int) $p['wins'], 'losses' => (int) $p['losses'],
        'rank' => (int) $r->fetchColumn(), 'leaguePlayers' => (int) $n->fetchColumn(),
    ];
}

// lig tablosu (ana sayfa): ilk $n
function leagueBoard(int $league, int $n = 20): array {
    $st = db()->prepare('SELECT username, points, wins, losses FROM players WHERE league = ? ORDER BY points DESC, wins DESC, id ASC LIMIT ' . (int) $n);
    $st->execute([$league]);
    return $st->fetchAll();
}

function leaguesForClient(): array {
    $out = [];
    foreach (LEAGUES as $i => $name) $out[$i] = ['id' => $i, 'name' => $name];
    return ['leagues' => $out, 'last' => LAST_LEAGUE, 'win' => WIN_POINTS, 'promote' => PROMOTE_AT];
}
