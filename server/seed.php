<?php
// Sahte oyuncular (players.bot = true): ilk aşamada gerçek oyuncu olmadığından yarış rakipleri bunlar (lig.php rstart);
// gerçek oyuncular geldikçe eşleşmede onların yerini alacaklar. Botlarla giriş yapılamaz (geçersiz şifre özeti).
// Hepsi yeniden: php tools/seed_bots.php   (yalnız silmek: --sil)
declare(strict_types=1);

const BOTS_PER_LEAGUE = 30;

function seedBots(PDO $pdo, int $seed = 2026): int {
    mt_srand($seed);
    $rnd = fn(): float => mt_rand() / mt_getrandmax();
    $names = botNames(BOTS_PER_LEAGUE * LAST_LEAGUE, $rnd);
    $ins = $pdo->prepare("INSERT INTO players (username, uname_lc, pass_hash, league, points, wins, losses, bot, created_at, last_seen)
                          VALUES (?, ?, '!bot', ?, ?, ?, ?, true, now() - make_interval(secs => ?), now() - make_interval(secs => ?))
                          ON CONFLICT (uname_lc) DO NOTHING");
    $pdo->beginTransaction();
    $made = 0; $k = 0;
    foreach (LEAGUES as $league => $_) {
        for ($i = 0; $i < BOTS_PER_LEAGUE; $i++) {
            $name = $names[$k++];
            // puan: üst ligde (Efsane) sınır yok; diğerlerinde 0–99, çoğu alt yarıda
            $points = $league === LAST_LEAGUE ? (int) round(300 * $rnd() ** 1.6) : (int) round(BOT_CAP * $rnd() ** 1.3);
            $points -= $points % WIN_POINTS;
            $wins = intdiv($points, WIN_POINTS);
            $losses = (int) round($wins * (0.4 + 1.2 * $rnd()));
            $age = (int) (86400 * (10 + 60 * $rnd()));
            $seen = (int) (86400 * 12 * $rnd() ** 2);
            $ins->execute([$name, mb_strtolower($name), $league, $points, $wins, $losses, $age, $seen]);
            $made += $ins->rowCount();
        }
    }
    $pdo->commit();
    return $made;
}
function deleteBots(PDO $pdo): int { return $pdo->exec('DELETE FROM players WHERE bot'); }

function botNames(int $n, callable $rnd): array {
    $pick = fn(array $a) => $a[(int) ($rnd() * count($a))];
    $tr1 = ['Gece', 'Neon', 'Kartal', 'Palmiye', 'Turbo', 'Hayalet', 'Mavi', 'Kızıl', 'Şimşek', 'Gölge', 'Çakal', 'Asi', 'Deli', 'Sessiz', 'Vahşi', 'Altın', 'Kara', 'Fırtına', 'Sahil', 'Gri'];
    $tr2 = ['Kurt', 'Avcı', 'Reis', 'Kaptan', 'Pilot', 'Usta', 'Joker', 'Şahin', 'Panter', 'Tilki', 'Aslan', 'Kobra', 'Kartal', 'Yolcu', 'Sürücü'];
    $first = ['emre', 'burak', 'selin', 'mert', 'ayse', 'can', 'zeynep', 'okan', 'deniz', 'efe', 'kerem', 'elif', 'baris', 'onur', 'ece', 'arda', 'irem', 'tolga', 'yusuf', 'melis', 'serkan', 'ozan', 'berk', 'gizem', 'kaan', 'cem', 'ilker', 'eda', 'umut', 'sinan'];
    $last = ['kaya', 'yilmaz', 'demir', 'sahin', 'celik', 'aydin', 'ozturk', 'arslan', 'dogan', 'kilic', 'koc', 'kurt', 'polat', 'erdem', 'aksoy'];
    $en = ['drift', 'nitro', 'viper', 'ghost', 'shadow', 'rider', 'blaze', 'storm', 'racer', 'neo', 'vice', 'sunset', 'palm', 'turbo', 'wolf', 'hawk', 'rogue', 'ace', 'zero', 'flash', 'apex', 'slick'];
    $en2 = ['king', 'boy', 'queen', 'master', 'hunter', 'x', 'pro', 'lord', 'kid', 'runner'];
    $out = []; $seen = [];
    while (count($out) < $n) {
        $r = $rnd();
        if ($r < 0.22) $s = $pick($tr1) . $pick($tr2) . ($rnd() < 0.4 ? (string) mt_rand(1, 99) : '');
        elseif ($r < 0.52) $s = $pick($first) . $pick(['_', '.', '', '_']) . ($rnd() < 0.5 ? (string) mt_rand(1, 99) : $pick(['34', '06', '35', '1907', '1903', '61', '16', '07', '2000', '98', '01']));
        elseif ($r < 0.68) $s = $pick($first) . $pick(['_', '.']) . $pick($last);
        elseif ($r < 0.9) $s = $pick($en) . $pick(['_', '', '']) . $pick($en2) . ($rnd() < 0.5 ? (string) mt_rand(1, 999) : '');
        else $s = ucfirst($pick($en)) . ucfirst($pick($tr2));
        $s = mb_substr($s, 0, 20);
        $lc = mb_strtolower($s);
        if (mb_strlen($s) < 3 || isset($seen[$lc])) continue;
        $seen[$lc] = true; $out[] = $s;
    }
    return $out;
}
