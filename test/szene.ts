/** Ausschnitt ohne Browser berechnen: npx tsx test/szene.ts <params.json> <name> <ausgabe> [single|color|beide] [Rasterweite] */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import Module from 'manifold-3d';
import { to3mf, toStl } from '../src/export';
import { generalize, shouldGeneralize } from '../src/generalize';
import { Frame, layout } from '../src/geo';
import { ModelBuilder } from '../src/model';
import { extract } from '../src/osm';
import { loadOverture } from '../src/overture';
import { addPeaks } from '../src/peaks';
import { mountainPreset, overviewPreset } from '../src/params';
import { rasterize } from '../src/trees';
import { buildField, type Field } from '../src/terrain';
import { fromFile } from 'geotiff';
import * as opentype from 'opentype.js';

const [file, name, out, mode = 'color', res] = process.argv.slice(2);
const { preset, layers = {}, dem, grid, steep, falls, peaks, ...rest } = JSON.parse(readFileSync(file, 'utf8'))[name] as Record<string, any>;
const start = preset === 'overview' ? overviewPreset() : mountainPreset();
const p = { ...start, shape: 'circle' as const, cols: 1, rows: 1, tileW: 200, tileH: 200, ...rest };
if (res) p.resolution = +res;
if (Object.keys(layers).length) for (const [id, l] of Object.entries(p.layers)) {
  const s = layers[id] as [string, number] | undefined;
  p.layers[id] = s ? { on: true, color: s[0], relief: s[1] } : { ...l, on: false };
}
/** Höhen aus einem einzelnen GeoTIFF in Längen-/Breitengrad (`grid`) */
async function single(file: string, step: number): Promise<Field> {
  const im = await (await fromFile(file)).getImage(), w = im.getWidth(), h = im.getHeight(), d = (await im.readRasters({ interleave: true })) as Float32Array;
  const [ox, oy] = im.getOrigin(), [rx, ry] = im.getResolution(), L = layout(p), F = new Frame(p), nx = Math.ceil(L.width / step) + 5, x0 = -L.width / 2 - 2 * step, e = new Float32Array(nx * nx);
  let min = Infinity, max = -Infinity;
  for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) {
    const [lo, la] = F.toLonLat(x0 + i * step, x0 + j * step), X = (lo - ox) / rx - 0.5, Y = (la - oy) / ry - 0.5, a = Math.floor(X), b = Math.floor(Y), u = X - a, v = Y - b;
    const inside = Math.hypot(x0 + i * step, x0 + j * step) < L.width / 2 + 2 * step, at = (q: number, k: number) => d[Math.max(0, Math.min(h - 1, k)) * w + Math.max(0, Math.min(w - 1, q))];
    const z = (at(a, b) * (1 - u) + at(a + 1, b) * u) * (1 - v) + (at(a, b + 1) * (1 - u) + at(a + 1, b + 1) * u) * v;
    if (Number.isNaN(z) && inside) throw new Error('Höhenmodell deckt den Ausschnitt nicht ab');
    e[j * nx + i] = z; if (inside) { min = Math.min(min, z); max = Math.max(max, z); }
  }
  const f = (1000 / F.n) * p.zMult;
  return { x0, y0: x0, step, nx, ny: nx, z: e.map((v) => (Number.isNaN(v) ? 0 : Math.max(0, (v - min) * f))), max: (max - min) * f, minElev: min, maxElev: max };
}
/** Höhen aus lokalen Copernicus-GLO-30-Dateien (Ordner `dem`), z. B. S51W074.tif */
async function copernicus(dir: string, step: number): Promise<Field> {
  const L = layout(p), F = new Frame(p), nx = Math.ceil(L.width / step) + 5, x0 = -L.width / 2 - 2 * step;
  const tiles = new Map<string, { w: number; h: number; d: Float32Array }>(), lonlat: [number, number][] = [];
  for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) lonlat.push(F.toLonLat(x0 + i * step, x0 + j * step) as [number, number]);
  const key = (la: number, lo: number) => `${la < 0 ? 'S' : 'N'}${String(Math.abs(la)).padStart(2, '0')}${lo < 0 ? 'W' : 'E'}${String(Math.abs(lo)).padStart(3, '0')}`;
  for (const k of new Set(lonlat.map(([x, y]) => key(Math.floor(y), Math.floor(x))))) {
    const im = await (await fromFile(`${dir}/${k}.tif`)).getImage();
    tiles.set(k, { w: im.getWidth(), h: im.getHeight(), d: (await im.readRasters({ interleave: true })) as Float32Array });
  }
  // Globales Pixelraster: Pixel 0 liegt genau auf der Nordwestecke der Gradkachel
  const at = (la: number, col: number, row: number, w: number, h: number) => {
    const lo = Math.floor(col / w), top = Math.ceil(-row / h - 1e-9), t = tiles.get(key(top - 1, lo));
    void la; return t ? t.d[(row + top * h) * t.w + (col - lo * w)] : NaN;
  };
  const w4 = (t: number) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((-3 * t + 4) * t + 1) * t / 2, ((t - 1) * t * t) / 2];
  const e = new Float32Array(nx * nx), { w, h } = [...tiles.values()][0];
  lonlat.forEach(([lo, la], q) => {
    const X = lo * w, Y = -la * h, ix = Math.floor(X), iy = Math.floor(Y), wx = w4(X - ix), wy = w4(Y - iy);
    let v = 0;
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) v += wx[a] * wy[b] * at(la, ix + a - 1, iy + b - 1, w, h);
    e[q] = v;
  });
  let z = e; const r = p.smooth / step;
  if (r > 0.3) { // Gauß, getrennt nach Achsen
    const R = Math.ceil(r * 2.5), g = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * r * r))), s = g.reduce((a, b) => a + b);
    for (const [a, b] of [[1, nx], [nx, 1]]) { const o = new Float32Array(z.length); for (let j = 0; j < nx; j++) for (let i = 0; i < nx; i++) { let v = 0; for (let k = -R; k <= R; k++) v += g[k + R] * z[j * b + Math.max(0, Math.min(nx - 1, i + k)) * a]; o[j * b + i * a] = v / s; } z = o; }
  }
  let min = Infinity, max = -Infinity; for (const v of z) { if (Number.isNaN(v)) throw new Error('Höhenkachel fehlt'); min = Math.min(min, v); max = Math.max(max, v); }
  const f = (1000 / F.n) * p.zMult;
  return { x0, y0: x0, step, nx, ny: nx, z: z.map((v) => (v - min) * f), max: (max - min) * f, minElev: min, maxElev: max };
}
if (falls) {
  const els = JSON.parse(readFileSync(falls.file, 'utf8')).elements.filter((e: any) => e.type === 'way' && e.tags.waterway === 'waterfall' && e.geometry[0].lon < (falls.maxLon ?? 180));
  p.tours = [{ name: 'Wasserfälle', color: falls.color, on: true, segments: els.map((e: any) => e.geometry.map((g: any) => [g.lon, g.lat])) }];
  console.log('Fallkanten:', els.length);
}
const { parse } = (opentype as unknown as { default?: typeof opentype }).default ?? opentype, ttf = readFileSync('src/fonts/modern.ttf');
const font = parse(ttf.buffer.slice(ttf.byteOffset, ttf.byteOffset + ttf.byteLength) as ArrayBuffer);
const wasm = await Module(); wasm.setup();
const n = new Frame(p).n, t = performance.now();
const [field, els] = await Promise.all([grid ? single(grid, p.resolution) : dem ? copernicus(dem, p.resolution) : buildField(p, p.resolution, () => {}), loadOverture(p, () => {})]);
if (peaks) {
  const r = addPeaks(p, field, JSON.parse(readFileSync(peaks, 'utf8')).elements.map((e: any) => ({ name: e.tags.name ?? '?', lon: e.lon, lat: e.lat, ele: parseFloat(e.tags.ele) })));
  console.log('Gipfel:', r.added.length, '| ausgelassen:', r.skipped.map(([n, m]) => `${n} (${Math.round(m)} m)`).join(', ') || '–');
}
const simple = shouldGeneralize(p, n);
let feat = extract(p, els, simple);
if (simple) feat = generalize(wasm, p, feat, () => {});
if (grid) for (const a of feat.areas.water ?? []) { // große Seen eben machen
  const m = rasterize(a.rings, { x0: field.x0, y0: field.y0, step: field.step, nx: field.nx, ny: field.ny }), h = field.z.filter((_, i) => m[i]).sort();
  if (h.length * field.step ** 2 < 150) continue;
  const level = h[Math.floor(h.length * 0.1)];
  field.z.forEach((_, i) => { if (m[i]) field.z[i] = level; });
}
if (steep && feat.areas.glacier) { // Steilwände sind Fels, auch wenn die Karte dort Gletscher einträgt
  const cross = (r: unknown) => new (wasm.CrossSection as unknown as new (r: unknown, rule: string) => InstanceType<typeof wasm.CrossSection>)(r, 'EvenOdd');
  const F = new Frame(p), wall = cross(JSON.parse(readFileSync(steep, 'utf8')).map((ring: [number, number][]) => ring.map(([x, y]) => F.toModel(x, y))));
  feat.areas.glacier = feat.areas.glacier.flatMap((a) => {
    const rest = cross(a.rings).subtract(wall).offset(-0.4, 'Round').offset(0.4, 'Round').toPolygons() as [number, number][][];
    return rest.length ? [{ ...a, rings: rest }] : [];
  });
}
console.log(name, `1:${Math.round(n)}`, `${Math.round(field.minElev)}–${Math.round(field.maxElev)} m, Relief ${field.max.toFixed(1)} mm`,
  Object.entries(feat.areas).map(([k, v]) => `${k}:${v.length}`).join(' '), Object.entries(feat.lines).map(([k, v]) => `${k}-Linien:${v.length}`).join(' '), feat.notes.join(' '));
mkdirSync(out, { recursive: true });
for (const m of mode === 'beide' ? ['single', 'color'] as const : [mode as 'single' | 'color']) {
  const bodies = new ModelBuilder(wasm, p, field, feat, font).build(layout(p).tiles[0], m);
  if (m === 'single') writeFileSync(`${out}/${name}.stl`, toStl(bodies[0])); else writeFileSync(`${out}/${name}.3mf`, new Uint8Array(await to3mf(name, bodies).arrayBuffer()));
}
console.log(name, 'fertig', Math.round((performance.now() - t) / 1000), 's');
