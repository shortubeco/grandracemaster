// Grand Race Master Android APK'sı (internetsiz; rekor tabloları yalnız web sitesinde). Gradle'sız, yalnız Android SDK araçları.
//   node tools/apk/build.mjs            → tools/apk/out/GrandRaceMaster-<sürüm>.apk
// Gerekenler: Android SDK (ANDROID_HOME, yoksa %LOCALAPPDATA%\Android\Sdk; platforms;android-35 + build-tools;35.0.0),
// JDK 17+ (JAVA_HOME, yoksa PATH), php (oyun.php → index.html).
// Yeni sürüm: android/AndroidManifest.xml'de versionCode'u 1 artır (versionName'i de değiştir), sonra bu betiği çalıştır.
// İmza anahtarı projenin DIŞINDA: %USERPROFILE%\.grandracemaster\release.jks (+ sifre.txt). İlk çalıştırmada üretilir.
// Kaybolursa telefondaki uygulamanın üstüne kurulamaz (silip yeniden kurmak gerekir) → yedekle, depoya koyma.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SDK = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT || path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk');
const BT = path.join(SDK, 'build-tools', '35.0.0');
const JAR = path.join(SDK, 'platforms', 'android-35', 'android.jar');
const JBIN = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin') : '';
const jtool = (n) => (JBIN ? path.join(JBIN, n + '.exe') : n);
const B = path.join(HERE, 'build'), OUT = path.join(HERE, 'out'), WWW = path.join(B, 'assets', 'www');
const KEYDIR = path.join(process.env.USERPROFILE || process.env.HOME, '.grandracemaster');
const KS = path.join(KEYDIR, 'release.jks'), PWF = path.join(KEYDIR, 'sifre.txt');

const run = (cmd, args, opt = {}) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], ...opt });
// build-tools: .exe doğrudan; .bat cmd üzerinden (/s /c "..." : bütün satır bir kez daha tırnak içinde)
const bat = (name, args, opt = {}) => name.endsWith('.exe') ? run(path.join(BT, name), args, opt)
  : run('cmd.exe', ['/d', '/s', '/c', `""${path.join(BT, name)}" ${args.map((a) => `"${a}"`).join(' ')}"`], { windowsVerbatimArguments: true, ...opt });
const step = (s) => console.log('• ' + s);
for (const f of [BT, JAR]) if (!fs.existsSync(f)) throw new Error('Android SDK parçası yok: ' + f);

const manifest = fs.readFileSync(path.join(HERE, 'android', 'AndroidManifest.xml'), 'utf8');
const vName = manifest.match(/versionName="([^"]+)"/)[1], vCode = manifest.match(/versionCode="(\d+)"/)[1];

// 1) oyunun internetsiz kopyası
step('oyun dosyaları kopyalanıyor');
fs.rmSync(B, { recursive: true, force: true });
fs.mkdirSync(WWW, { recursive: true });
const html = run('php', [path.join(HERE, 'render.php')], { cwd: ROOT }).toString('utf8');
if (!html.includes('window.APP = true') || /Fatal error|Warning:|Notice:/.test(html)) throw new Error('index.html üretilemedi:\n' + html.slice(0, 600));
fs.writeFileSync(path.join(WWW, 'index.html'), html);
const copy = (rel, filter) => fs.cpSync(path.join(ROOT, rel), path.join(WWW, rel), { recursive: true, filter: (s) => !path.basename(s).startsWith('.') && (!filter || fs.statSync(s).isDirectory() || filter(s)) });
copy('js', (s) => s.endsWith('.js'));
copy('css/style.css');
copy('vendor/three');
copy('assets/web');
const size = (d) => fs.readdirSync(d, { withFileTypes: true }).reduce((t, e) => t + (e.isDirectory() ? size(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0);
console.log(`  ${(size(WWW) / 1048576).toFixed(1)} MB`);

// 2) kaynaklar + manifest → base.apk
step('APK iskeleti (aapt2)');
bat('aapt2.exe', ['compile', '--dir', path.join(HERE, 'android', 'res'), '-o', path.join(B, 'res.zip')]);
bat('aapt2.exe', ['link', '-o', path.join(B, 'base.apk'), '-I', JAR, '--manifest', path.join(HERE, 'android', 'AndroidManifest.xml'),
  '--min-sdk-version', '26', '--target-sdk-version', '35', path.join(B, 'res.zip')]);
// oyun dosyaları: aapt2 -A Windows'ta yolları "assets/www\js\..." diye (ters eğik çizgiyle) yazıyordu → telefonda bulunamadı
// (net::ERR_INVALID_RESPONSE, 2026-12-02). aapt add ile "/" ayraçlı göreli yollar verilir (jpg/png/pak sıkıştırılmadan durur).
const assetFiles = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else assetFiles.push(path.relative(B, p).split(path.sep).join('/')); } })(path.join(B, 'assets'));
for (let i = 0; i < assetFiles.length; i += 40) bat('aapt.exe', ['add', path.join(B, 'base.apk'), ...assetFiles.slice(i, i + 40)], { cwd: B });

// 3) Java → dex
step('Java derleniyor (javac + d8)');
const cls = path.join(B, 'classes');
fs.mkdirSync(cls, { recursive: true });
const srcs = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.java')) srcs.push(p); } })(path.join(HERE, 'android', 'src'));
run(jtool('javac'), ['--release', '17', '-nowarn', '-encoding', 'UTF-8', '-classpath', JAR, '-d', cls, ...srcs]);
const classes = [];
(function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith('.class')) classes.push(p); } })(cls);
const dex = path.join(B, 'dex');
fs.mkdirSync(dex, { recursive: true });
bat('d8.bat', ['--release', '--min-api', '26', '--lib', JAR, '--output', dex, ...classes]);
bat('aapt.exe', ['add', path.join(B, 'base.apk'), 'classes.dex'], { cwd: dex });

// 4) hizala + imzala
step('hizalanıyor ve imzalanıyor');
bat('zipalign.exe', ['-f', '-p', '4', path.join(B, 'base.apk'), path.join(B, 'aligned.apk')]);
if (!fs.existsSync(KS)) {
  fs.mkdirSync(KEYDIR, { recursive: true });
  const pw = crypto.randomBytes(18).toString('base64url');
  run(jtool('keytool'), ['-genkeypair', '-keystore', KS, '-alias', 'gdm', '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
    '-storepass', pw, '-keypass', pw, '-dname', 'CN=Grand Race Master']);
  fs.writeFileSync(PWF, pw + '\n');
  console.log('  yeni imza anahtarı: ' + KS + ' (şifre: ' + PWF + ') — YEDEKLE');
}
const pw = fs.readFileSync(PWF, 'utf8').trim();
fs.mkdirSync(OUT, { recursive: true });
const apk = path.join(OUT, `GrandRaceMaster-${vName}.apk`);
bat('apksigner.bat', ['sign', '--ks', KS, '--ks-key-alias', 'gdm', '--ks-pass', 'pass:' + pw, '--key-pass', 'pass:' + pw, '--out', apk, path.join(B, 'aligned.apk')]);
bat('apksigner.bat', ['verify', apk]);
fs.rmSync(apk + '.idsig', { force: true });
// sitedeki indirme bağlantısı (index.php): indir/GrandRaceMaster.apk (hostinge yüklenir; git'e girmez)
fs.mkdirSync(path.join(ROOT, 'indir'), { recursive: true });
fs.copyFileSync(apk, path.join(ROOT, 'indir', 'GrandRaceMaster.apk'));
console.log(`\nHazır: ${apk}\n  sürüm ${vName} (versionCode ${vCode}), ${(fs.statSync(apk).size / 1048576).toFixed(1)} MB`);
