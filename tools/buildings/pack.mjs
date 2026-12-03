// Bina verisini sıkıştırılmış v3 biçimine çevirir: buildings.json (v3) + buildings.pak (gzip).
// Kayıpsız: konum/UV Float32, normal Int8×4, renk Uint8×4 aynen kalır; yalnız
//  - bölümler türe göre art arda dizilir (önce tüm konumlar, sonra normaller, UV'ler, renkler, indeksler: gzip daha iyi bulur)
//  - indeksler fark olarak saklanır (idx[i] − idx[i−1], 16/32 bit taşmalı) → indeks bölümü ~6 kat küçülür
//  - tamamı gzip (tarayıcı DecompressionStream('gzip') ile açar; js/buildings.js loadBuildingKit)
// 32 MB → ~3 MB. Uzantı bilerek .gz değil: Apache .gz'ye Content-Encoding ekleyip tarayıcıya açılmış verebilir.
//
// Kullanım:
//   node tools/buildings/pack.mjs   assets/web/buildings.json (v2) + buildings.bin → v3 + buildings.pak;
//                                   eski buildings.bin tools/buildings/_eski/ altına taşınır (yayına girmesin)
//   gen.mjs de yazarken bu dosyadaki pack()'i kullanır (doğrudan v3 yazar).
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

const KINDS = ['pos', 'nor', 'uv', 'col', 'idx'];
const BYTES = { pos: 12, nor: 4, uv: 8, col: 4 };   // köşe başına

// manifest: v2 ({ models: { key: { groups: { g: { verts, count, pos, nor, uv, col, idx, idx32 } } } } }), bin: Buffer
// → { manifest: v3 (ofsetler açılmış veride), pak: gzip Buffer, raw: açılmış veri }
export function pack(manifest, bin) {
  const groups = [];   // [yeni grup tanımı, { tür: Buffer }]
  const models = {};
  for (const [key, m] of Object.entries(manifest.models)) {
    const ng = {};
    for (const [g, d] of Object.entries(m.groups)) {
      const src = {};
      for (const k of ['pos', 'nor', 'uv', 'col']) src[k] = bin.subarray(d[k], d[k] + d.verts * BYTES[k]);
      // indeks farkları (taşma serbest: açarken aynı genişlikte toplanır; typed array sarmayı kendisi yapar)
      const w = d.idx32 ? 4 : 2, n = d.count;
      const I = d.idx32 ? new Uint32Array(n) : new Uint16Array(n);
      Buffer.from(I.buffer).set(bin.subarray(d.idx, d.idx + n * w));
      const D = d.idx32 ? new Uint32Array(n) : new Uint16Array(n);
      let prev = 0;
      for (let i = 0; i < n; i++) { D[i] = I[i] - prev; prev = I[i]; }
      src.idx = Buffer.from(D.buffer);
      const nd = ng[g] = { verts: d.verts, count: d.count, idx32: !!d.idx32 };
      groups.push([nd, src]);
    }
    models[key] = { ...m, groups: ng };
  }
  // yerleşim: tür bölümleri art arda, her parça 4 bayta hizalı (Float32/Uint32 görünümleri için)
  let off = 0;
  const out = [];
  for (const k of KINDS) for (const [nd, src] of groups) {
    const b = src[k], pad = (4 - (b.length % 4)) % 4;
    nd[k] = off; out.push(b, Buffer.alloc(pad)); off += b.length + pad;
  }
  const raw = Buffer.concat(out);
  const pak = zlib.gzipSync(raw, { level: 9 });
  return { manifest: { ...manifest, version: 3, data: 'buildings.pak', rawBytes: raw.length, idxDelta: true, models }, pak, raw };
}

// komut satırı: assets/web'deki v2'yi çevir
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const dir = path.resolve(here, '../../assets/web');
  const jf = path.join(dir, 'buildings.json'), bf = path.join(dir, 'buildings.bin');
  const man = JSON.parse(fs.readFileSync(jf, 'utf8'));
  if (man.version !== 2) { console.error('buildings.json v2 değil (version ' + man.version + '); zaten çevrilmiş olabilir.'); process.exit(1); }
  const bin = fs.readFileSync(bf);
  const { manifest, pak, raw } = pack(man, bin);
  // doğrula: gzip açılıp indeks farkları toplanınca her grup baytı baytına aynı mı
  const back = zlib.gunzipSync(pak);
  for (const [key, m] of Object.entries(man.models)) for (const [g, d] of Object.entries(m.groups)) {
    const n = manifest.models[key].groups[g];
    for (const k of ['pos', 'nor', 'uv', 'col']) {
      const len = d.verts * BYTES[k];
      if (!bin.subarray(d[k], d[k] + len).equals(back.subarray(n[k], n[k] + len))) { console.error('DOĞRULAMA HATASI', key, g, k); process.exit(1); }
    }
    const w = d.idx32 ? 4 : 2;
    const A = d.idx32 ? new Uint32Array(d.count) : new Uint16Array(d.count), B = d.idx32 ? new Uint32Array(d.count) : new Uint16Array(d.count);
    Buffer.from(A.buffer).set(bin.subarray(d.idx, d.idx + d.count * w));
    Buffer.from(B.buffer).set(back.subarray(n.idx, n.idx + d.count * w));
    for (let i = 1; i < B.length; i++) B[i] += B[i - 1];
    for (let i = 0; i < A.length; i++) if (A[i] !== B[i]) { console.error('DOĞRULAMA HATASI', key, g, 'idx', i); process.exit(1); }
  }
  fs.writeFileSync(path.join(dir, 'buildings.pak'), pak);
  fs.writeFileSync(jf, JSON.stringify(manifest));
  const bak = path.join(here, '_eski');
  fs.mkdirSync(bak, { recursive: true });
  fs.writeFileSync(path.join(bak, 'buildings.v2.json'), JSON.stringify(man));
  fs.renameSync(bf, path.join(bak, 'buildings.v2.bin'));
  console.log(`doğrulandı · ham ${(bin.length / 1048576).toFixed(2)} MB → pak ${(pak.length / 1048576).toFixed(2)} MB (açılmış ${(raw.length / 1048576).toFixed(2)} MB) · eski dosyalar tools/buildings/_eski/`);
}
