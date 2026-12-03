// assets/web/vehicles.bin → vehicles.pak (gzip; bayt düzeni aynı, vehicles.json'daki konumlar değişmez)
// Tarayıcı DecompressionStream('gzip') ile açar (js/progress.js gunzip, js/vehicles.js loadVehicleKit).
// Uzantı bilerek .gz değil (Apache Content-Encoding ekleyip açılmış verebilir; okuyucu gzip imzası yoksa olduğu gibi kullanır).
// node tools/vehicles/pack.mjs   (yalnız assets/web/vehicles.bin varken; doğrulayıp .bin'i siler)
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export function pack(bin) { return zlib.gzipSync(bin, { level: 9 }); }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/web');
  const src = path.join(dir, 'vehicles.bin'), dst = path.join(dir, 'vehicles.pak');
  const bin = fs.readFileSync(src), pak = pack(bin);
  if (!zlib.gunzipSync(pak).equals(bin)) throw new Error('doğrulama başarısız');
  fs.writeFileSync(dst, pak);
  fs.unlinkSync(src);
  console.log(`vehicles.pak ${pak.length} bayt (${bin.length} → %${(100 * pak.length / bin.length).toFixed(1)}), bayt bayt doğrulandı, vehicles.bin silindi`);
}
