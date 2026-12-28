/**
 * Schritt 1b: Gelände (Mapterhorn) und Gebäude (Overture) mit dem Code des Tools holen.
 * Aufruf im Projektordner: npx tsx nuerburgring-wallart/gelaende.ts [--gebaeude]
 * Die Werte unten müssen zu konfig.py passen.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import decodeWebp, { init } from '@jsquash/webp/decode';

const MX = 775075.3, MY = 6507359.7, BREITE_M = 7000, KACHELN = 8, KACHEL_MM = 150, RASTER = 0.25;
const hier = fileURLToPath(new URL('.', import.meta.url)), O = process.env.ARBEIT ?? hier + 'arbeit';
mkdirSync(O, { recursive: true });
// Das Tool lädt höchstens 49 Höhenkacheln (reicht für den Browser). Hier darf es feiner sein, deshalb eine angepasste Kopie.
const kopie = hier + '.src';
rmSync(kopie, { recursive: true, force: true }); cpSync(hier + '../src', kopie, { recursive: true });
const dem = readFileSync(kopie + '/dem.ts', 'utf8'), mehr = dem.replace('<= 49 || z <= 1', '<= 120 || z <= 1');
if (mehr === dem) throw new Error('Kachelgrenze in src/dem.ts nicht gefunden, bitte diese Stelle anpassen.');
writeFileSync(kopie + '/dem.ts', mehr);
const [{ cityPreset }, { lonOf, latOf, Frame }, { buildField }, { refine }, { loadOverture }, { buildingHeight }] = await Promise.all(
  ['params', 'geo', 'terrain', 'dem', 'overture', 'osm'].map((m) => import(`${kopie}/${m}.ts`))) as any[];
await init(await WebAssembly.compile(readFileSync(hier + '../node_modules/@jsquash/webp/codec/dec/webp_dec.wasm')));
const p = { ...cityPreset(), lat: latOf(MY), lon: lonOf(MX), groundWidth: BREITE_M, shape: 'rect', cols: KACHELN, rows: KACHELN, tileW: KACHEL_MM, tileH: KACHEL_MM, gap: 0, zMult: 1, smooth: 0, dem: 'mapterhorn', clampSea: false, peaks: false };

let info: any;
const { z, ...m } = await buildField(p, RASTER, () => {}, async (g: any, h: Float32Array) => { info = await refine(p, g, h, { decode: decodeWebp as any, local: [], origin: '' }, () => {}); });
writeFileSync(O + '/dem.f32', new Uint8Array(z.buffer, z.byteOffset, z.byteLength));
writeFileSync(O + '/dem.json', JSON.stringify({ ...m, n: new Frame(p).n, lat: p.lat }));
console.log(info.notes, info.credits, `${m.minElev.toFixed(0)} bis ${m.maxElev.toFixed(0)} m`);
if (process.argv.includes('--gebaeude')) {
  const b = ((await loadOverture(p, () => {})) as any[]).filter((q) => q.polygons && (q.tags?.building || q.tags?.['building:part']));
  writeFileSync(hier + 'daten/gebaeude.json.gz', gzipSync(JSON.stringify(b.map((q) => ({ t: q.tags, h: buildingHeight(q.tags), p: q.polygons })))));
  console.log('Gebäude', b.length);
}
rmSync(kopie, { recursive: true, force: true });
