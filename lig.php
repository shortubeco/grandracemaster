<?php
// Grand Race Master — API (JSON): hesap, yarış eşleşmesi ve sonucu, lig tabloları.
// Puanı ve lig atlamayı sunucu hesaplar; tarayıcı yalnız "yarış başladı / kazandım-kaybettim + süre" der.
declare(strict_types=1);
require __DIR__ . '/server/db.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function out(array $d, int $code = 200): never {
    http_response_code($code);
    echo json_encode($d, JSON_UNESCAPED_UNICODE);
    exit;
}
function fail(string $msg, int $code = 400): never { out(['ok' => false, 'error' => $msg], $code); }

try {
    $pdo = db();
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $a = $_GET['a'] ?? '';
        if ($a === 'board') {
            $l = (int) ($_GET['league'] ?? 1);
            if (!isset(LEAGUES[$l])) fail('Böyle bir lig yok.');
            out(['ok' => true, 'league' => $l, 'board' => leagueBoard($l)]);
        }
        if ($a === 'me') {
            $pid = currentPlayerId();
            if (!$pid) fail('Giriş yapılmadı.', 401);
            out(['ok' => true, 'me' => playerState($pid)]);
        }
        fail('Bilinmeyen istek.');
    }
    // yazma istekleri yalnız JSON (başka sitedeki bir form bu isteği gönderemez)
    if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) fail('JSON gerekli.', 415);
    $in = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($in)) fail('Geçersiz istek.');
    $a = (string) ($in['a'] ?? '');

    // ---------- hesap ----------
    if ($a === 'register' || $a === 'login') {
        $u = trim((string) ($in['u'] ?? ''));
        $p = (string) ($in['p'] ?? '');
        $len = mb_strlen($u);
        if ($len < 3 || $len > 20 || !preg_match('/^[\p{L}\p{N}_.\-]+$/u', $u)) fail('Kullanıcı adı 3–20 karakter olmalı (harf, rakam, _ . -).');
        if (strlen($p) < 6 || strlen($p) > 72) fail('Şifre en az 6 karakter olmalı.');
        $lc = mb_strtolower($u);
        startSession();
        if ($a === 'register') {
            $st = $pdo->prepare('INSERT INTO players (username, uname_lc, pass_hash) VALUES (?, ?, ?) ON CONFLICT (uname_lc) DO NOTHING RETURNING id');
            $st->execute([$u, $lc, password_hash($p, PASSWORD_DEFAULT)]);
            $id = $st->fetchColumn();
            if (!$id) fail('Bu kullanıcı adı alınmış.');
        } else {
            $st = $pdo->prepare('SELECT id, pass_hash FROM players WHERE uname_lc = ? AND NOT bot');
            $st->execute([$lc]);
            $row = $st->fetch();
            if (!$row || !password_verify($p, $row['pass_hash'])) { usleep(400000); fail('Kullanıcı adı ya da şifre yanlış.'); }
            $id = $row['id'];
        }
        // Android uygulaması: çerez yerine oturum anahtarı
        if (!empty($in['app'])) out(['ok' => true, 'me' => playerState((int) $id), 'token' => issueAppToken((int) $id)]);
        session_regenerate_id(true);
        $_SESSION['pid'] = (int) $id;
        out(['ok' => true, 'me' => playerState((int) $id)]);
    }
    if ($a === 'logout') {
        if (appToken() !== '') { dropAppToken(appToken()); out(['ok' => true]); }
        startSession();
        $_SESSION = [];
        session_destroy();
        out(['ok' => true]);
    }

    // ---------- buradan sonrası giriş ister ----------
    $pid = currentPlayerId();
    if (!$pid) fail('Giriş yapılmadı.', 401);
    $pdo->prepare('UPDATE players SET last_seen = now() WHERE id = ?')->execute([$pid]);

    // bitmemiş yarışları terk sayar (yenilgi, 0 puan)
    $abandon = function () use ($pdo, $pid): void {
        $st = $pdo->prepare("UPDATE races SET ended_at = now(), result = 'abandon', points = 0 WHERE player_id = ? AND ended_at IS NULL");
        $st->execute([$pid]);
        if ($st->rowCount()) $pdo->prepare('UPDATE players SET losses = losses + ? WHERE id = ?')->execute([$st->rowCount(), $pid]);
    };

    switch ($a) {
        case 'me':
            out(['ok' => true, 'me' => playerState($pid)]);

        case 'rstart': {   // eşleşme: aynı ligden rastgele rakip + rastgele parkur; yarış kaydı açılır
            $pdo->beginTransaction();
            $p = $pdo->prepare('SELECT league FROM players WHERE id = ? FOR UPDATE');
            $p->execute([$pid]);
            $league = (int) $p->fetchColumn();
            $abandon();
            // her HARD_EVERY. yarış (3., 6., 9. …): zor rakip — ligin en çok puanlı 5 sahte oyuncusundan biri, en yüksek beceriyle
            $c = $pdo->prepare('SELECT COUNT(*) FROM races WHERE player_id = ?');
            $c->execute([$pid]);
            $hard = ((int) $c->fetchColumn() + 1) % HARD_EVERY === 0;
            // ilk aşama: rakip sahte oyuncu (2. aşamada önce aynı ligde bekleyen gerçek oyuncular)
            $o = $pdo->prepare($hard
                ? 'SELECT * FROM (SELECT id, username, league, points, wins, losses FROM players WHERE bot ORDER BY abs(league - ?), points DESC LIMIT 5) t ORDER BY random() LIMIT 1'
                : 'SELECT id, username, league, points, wins, losses FROM players WHERE bot ORDER BY abs(league - ?), random() LIMIT 1');
            $o->execute([$league]);
            $opp = $o->fetch();
            if (!$opp) { $pdo->rollBack(); fail('Şu an rakip bulunamadı.'); }
            $ids = tracksFor($league);   // oyuncunun liginin 3 parkurundan biri
            $track = $ids[array_rand($ids)];
            $st = $pdo->prepare('INSERT INTO races (player_id, opponent_id, track, league) VALUES (?, ?, ?, ?) RETURNING id');
            $st->execute([$pid, $opp['id'], $track, $league]);
            $id = (int) $st->fetchColumn();
            $pdo->commit();
            out(['ok' => true, 'id' => $id, 'track' => $track, 'opponent' => [
                'name' => $opp['username'], 'league' => (int) $opp['league'], 'points' => (int) $opp['points'],
                'wins' => (int) $opp['wins'], 'losses' => (int) $opp['losses'], 'bot' => true, 'hard' => $hard,
                'skill' => $hard ? hardSkill($league) : botSkill((int) $opp['league'], (int) $opp['id']),
            ]]);
        }

        case 'rfinish': {  // yarış bitti: kazanan 3 puan; 100'ü geçen üst lige çıkar
            $id = (int) ($in['id'] ?? 0);
            $won = !empty($in['won']);
            $ms = (int) ($in['ms'] ?? 0);
            $pdo->beginTransaction();
            $at = $pdo->prepare('SELECT track, opponent_id, EXTRACT(EPOCH FROM (clock_timestamp() - started_at)) * 1000 AS server_ms
                                 FROM races WHERE id = ? AND player_id = ? AND ended_at IS NULL FOR UPDATE');
            $at->execute([$id, $pid]);
            $race = $at->fetch();
            if (!$race) { $pdo->rollBack(); fail('Yarış kaydı bulunamadı (yeni bir yarış başlatılmış olabilir).'); }
            // kazanma süresi: parkurun en kısa makul süresinden kısa, sunucunun ölçtüğünden (+3 sn) uzun olamaz
            if ($won && ($ms < (TRACKS[(int) $race['track']][1] ?? 10) * 1000 || $ms > (float) $race['server_ms'] + 3000 || $ms > RACE_MAX_MS)) {
                $pdo->prepare("UPDATE races SET ended_at = now(), result = 'rejected', time_ms = ?, points = 0 WHERE id = ?")->execute([$ms, $id]);
                $pdo->commit();
                fail('Yarış süresi geçersiz sayıldı.');
            }
            $p = $pdo->prepare('SELECT league, points FROM players WHERE id = ? FOR UPDATE');
            $p->execute([$pid]);
            $pl = $p->fetch();
            $league = (int) $pl['league']; $points = (int) $pl['points'];
            $levelUp = null;
            if ($won) {
                $points += WIN_POINTS;
                if ($points > PROMOTE_AT && $league < LAST_LEAGUE) {
                    $levelUp = ['from' => $league, 'to' => $league + 1, 'points' => $points];
                    $league++; $points = 0;
                }
                $pdo->prepare('UPDATE players SET league = ?, points = ?, wins = wins + 1 WHERE id = ?')->execute([$league, $points, $pid]);
            } else {
                $pdo->prepare('UPDATE players SET losses = losses + 1 WHERE id = ?')->execute([$pid]);
            }
            $pdo->prepare('UPDATE races SET ended_at = now(), result = ?, time_ms = ?, points = ? WHERE id = ?')
                ->execute([$won ? 'win' : 'loss', $ms > 0 ? $ms : null, $won ? WIN_POINTS : 0, $id]);
            // sahte rakibin kaydı da işlenir (alt liglerde lig atlamaz)
            if ($race['opponent_id']) {
                if ($won) $pdo->prepare('UPDATE players SET losses = losses + 1 WHERE id = ? AND bot')->execute([$race['opponent_id']]);
                else $pdo->prepare('UPDATE players SET wins = wins + 1, points = CASE WHEN league < ? THEN LEAST(points + ?, ?) ELSE points + ? END WHERE id = ? AND bot')
                    ->execute([LAST_LEAGUE, WIN_POINTS, BOT_CAP, WIN_POINTS, $race['opponent_id']]);
            }
            $pdo->commit();
            out(['ok' => true, 'won' => $won, 'points' => $won ? WIN_POINTS : 0, 'levelUp' => $levelUp, 'me' => playerState($pid)]);
        }

        case 'rquit': {    // yarıştan çıktı: yenilgi (0 puan)
            $pdo->beginTransaction();
            $abandon();
            $pdo->commit();
            out(['ok' => true, 'me' => playerState($pid)]);
        }
    }
    fail('Bilinmeyen istek.');
} catch (Throwable $e) {
    if (isset($pdo) && $pdo->inTransaction()) $pdo->rollBack();
    error_log('lig.php: ' . $e->getMessage());
    fail('Sunucu hatası.', 500);
}
