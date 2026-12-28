import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { FetchSource, PMTiles } from 'pmtiles';
import { Frame, layout } from './geo';
import type { Params } from './params';

/** Feinere Höhenquellen, die über das weltweite 30-m-Gelände gelegt werden. */
const MH = 'https://download.mapterhorn.com/';
const HALF = Math.PI * 6378137, WORLD = 2 * HALF;
/** gröber als das gilt nicht als Verbesserung */
export const FINE = 15;

export interface MhSource { source: string; name: string; resolution: number; license: string; producer?: string; website?: string }
export interface LocalSource { id: string; name: string; file: string; license: string; kind: string; files: number; errors: string[]; bbox?: [number, number, number, number]; resolution?: number; /** Karte der unsicheren Stellen vorhanden */ uncertain?: boolean; min?: number; max?: number; rings?: [number, number][][] }
/** Höhenraster in Web-Mercator, Zeile 0 im Norden, NaN = keine Daten */
export interface Raster { x0: number; y1: number; res: number; w: number; h: number; z: Float32Array }
export interface Grid { x0: number; y0: number; step: number; nx: number; ny: number }

const once = <T>(f: () => Promise<T>) => { let p: Promise<T> | undefined; return () => (p ??= f().catch((e) => { p = undefined; throw e; })); };
const archives = new Map<string, PMTiles>();
const archive = (n: string) => archives.get(n) ?? archives.set(n, new PMTiles(new FetchSource(`${MH}${n}.pmtiles`))).get(n)!;
export const mhSources = once(async () => {
  const r = await fetch(`${MH}attribution.json`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return new Map(((await r.json()) as MhSource[]).map((s) => [s.source, s]));
});

const covTiles = new Map<string, Promise<VectorTile | null>>();
/** Abdeckungskarte von Mapterhorn als Vektorkachel */
export function coverageTile(z: number, x: number, y: number): Promise<VectorTile | null> {
  const k = `${z}/${x}/${y}`; let t = covTiles.get(k);
  if (!t) {
    t = archive('coverage').getZxy(z, x, y).then((r) => (r ? new VectorTile(new PbfReader(new Uint8Array(r.data))) : null));
    t.catch(() => covTiles.delete(k)); covTiles.set(k, t);
    if (covTiles.size > 300) covTiles.delete(covTiles.keys().next().value!);
  }
  return t;
}

export function inRings(rings: { x: number; y: number }[][], x: number, y: number): boolean {
  let c = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i].y > y) !== (r[j].y > y) && x < ((r[j].x - r[i].x) * (y - r[i].y)) / (r[j].y - r[i].y) + r[i].x) c = !c;
  return c;
}

/** Feine Mapterhorn-Quellen im Ausschnitt mit Flächenanteil, feinste zuerst. Geprüft an 9 × 9 Punkten. */
export async function mhInFrame(p: Params): Promise<{ s: MhSource; share: number }[]> {
  const meta = await mhSources(), F = new Frame(p), L = layout(p), Z = Math.max(2, Math.min(12, Math.floor(Math.log2(40_000_000 / p.groundWidth)))), n = 2 ** Z, hits = new Map<string, number>(), N = 9;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const [X, Y] = F.merc((i / (N - 1) - 0.5) * L.width * 0.98, (j / (N - 1) - 0.5) * L.height * 0.98), u = ((X + HALF) / WORLD) * n, v = ((HALF - Y) / WORLD) * n;
    const layer = (await coverageTile(Z, Math.floor(u), Math.floor(v)))?.layers.coverage, here = new Set<string>();
    for (let k = 0; layer && k < layer.length; k++) {
      const f = layer.feature(k), id = String(f.properties.source);
      if (!here.has(id) && (meta.get(id)?.resolution ?? 99) <= FINE && inRings(f.loadGeometry(), (u % 1) * layer.extent, (v % 1) * layer.extent)) here.add(id);
    }
    for (const id of here) hits.set(id, (hits.get(id) ?? 0) + 1);
  }
  return [...hits].map(([id, c]) => ({ s: meta.get(id)!, share: c / N ** 2 })).sort((a, b) => a.s.resolution - b.s.resolution);
}

export type DecodeWebp = (b: ArrayBuffer) => Promise<{ data: Uint8ClampedArray; width: number; height: number }>;
const T = 512;
const mhTiles = new Map<string, Promise<Float32Array | null>>();
function mhTile(decode: DecodeWebp, z: number, x: number, y: number): Promise<Float32Array | null> {
  const k = `${z}/${x}/${y}`; let t = mhTiles.get(k);
  if (!t) {
    t = (async () => {
      // Bis Zoom 12 eine Weltdatei, darüber je Zoom-6-Kachel ein eigenes Archiv, sofern es dort feine Daten gibt
      const a = z <= 12 ? 'planet' : `6-${x >> (z - 6)}-${y >> (z - 6)}`;
      let r;
      try { r = await archive(a).getZxy(z, x, y); } catch (e) { if (z > 12 && /404|403/.test(String(e))) return null; throw e; }
      if (!r) return null;
      const { data: d, width } = await decode(r.data);
      if (width !== T) throw new Error('Unerwartete Kachelgröße');
      const out = new Float32Array(T * T);
      for (let i = 0; i < out.length; i++) out[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
      return out;
    })();
    t.catch(() => mhTiles.delete(k)); mhTiles.set(k, t);
    if (mhTiles.size > 90) mhTiles.delete(mhTiles.keys().next().value!);
  }
  return t;
}

const box = (F: Frame, g: Grid) => {
  const c = [[g.x0, g.y0], [g.x0 + (g.nx - 1) * g.step, g.y0], [g.x0, g.y0 + (g.ny - 1) * g.step], [g.x0 + (g.nx - 1) * g.step, g.y0 + (g.ny - 1) * g.step]].map(([x, y]) => F.merc(x, y));
  const X = c.map((q) => q[0]), Y = c.map((q) => q[1]);
  return { x0: Math.min(...X), x1: Math.max(...X), y0: Math.min(...Y), y1: Math.max(...Y), cell: Math.hypot(F.merc(g.step, 0)[0] - F.merc(0, 0)[0], F.merc(g.step, 0)[1] - F.merc(0, 0)[1]) };
};

export async function mhRaster(F: Frame, g: Grid, decode: DecodeWebp, progress: (f: number) => void, finest = 17): Promise<Raster> {
  const b = box(F, g); let z = Math.max(1, Math.min(finest, Math.ceil(Math.log2(WORLD / T / b.cell)))), tx0 = 0, tx1 = 0, ty0 = 0, ty1 = 0;
  for (; ; z--) {
    const s = 2 ** z / WORLD, m = 3 / T;
    tx0 = Math.floor((b.x0 + HALF) * s - m); tx1 = Math.floor((b.x1 + HALF) * s + m); ty0 = Math.floor((HALF - b.y1) * s - m); ty1 = Math.floor((HALF - b.y0) * s + m);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 49 || z <= 1) break;
  }
  const cols = tx1 - tx0 + 1, rows = ty1 - ty0 + 1, w = cols * T, h = rows * T, out = new Float32Array(w * h).fill(NaN), jobs: [number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) jobs.push([c, r]);
  let done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let j; (j = jobs.shift());) {
      const [c, r] = j, x = tx0 + c, y = ty0 + r;
      // Wo es die Zoomstufe nicht gibt, hilft die nächstgröbere Kachel aus
      for (let up = 0; z - up >= 1; up++) {
        const d = await mhTile(decode, z - up, x >> up, y >> up);
        if (!d) continue;
        const k = 2 ** up, ox = (x % k) * (T / k), oy = (y % k) * (T / k);
        for (let i = 0; i < T; i++) for (let q = 0; q < T; q++) {
          const u = Math.max(0, Math.min(T - 1.001, ox + (q + 0.5) / k - 0.5)), v = Math.max(0, Math.min(T - 1.001, oy + (i + 0.5) / k - 0.5)), a = Math.floor(u), e = Math.floor(v), fu = u - a, fv = v - e, o = e * T + a;
          out[(r * T + i) * w + c * T + q] = up ? (d[o] * (1 - fu) + d[o + 1] * fu) * (1 - fv) + (d[o + T] * (1 - fu) + d[o + T + 1] * fu) * fv : d[i * T + q];
        }
        break;
      }
      progress(++done / (cols * rows));
    }
  }));
  const res = WORLD / T / 2 ** z;
  return { x0: tx0 * T * res - HALF, y1: HALF - ty0 * T * res, res, w, h, z: out };
}

export async function localSources(): Promise<LocalSource[] | null> {
  if (!location.protocol.startsWith('http')) return null;
  try {
    const r = await fetch(new URL('api/sources', location.href)), j = await r.json();
    return j.server === 'layerland' ? j.sources : null;
  } catch { return null; }
}
export async function localRaster(origin: string, id: string, F: Frame, g: Grid): Promise<Raster> {
  const b = box(F, g), res = Math.max(b.cell * 0.8, (b.x1 - b.x0) / 5900, (b.y1 - b.y0) / 5900), x0 = b.x0 - 3 * res, y1 = b.y1 + 3 * res, w = Math.ceil((b.x1 - x0) / res) + 3, h = Math.ceil((y1 - b.y0) / res) + 3;
  const r = await fetch(`${origin}/api/dem/${id}?x0=${x0}&y0=${y1 - h * res}&x1=${x0 + w * res}&y1=${y1}&w=${w}&h=${h}`);
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`);
  return { x0, y1, res, w, h, z: new Float32Array(await r.arrayBuffer()) };
}
export const overlaps = (p: Params, s: LocalSource) => {
  const L = layout(p), [s0, w, n, e] = new Frame(p).geoBounds(L.width, L.height), b = s.bbox;
  return !!b && b[0] < e && b[2] > w && b[1] < n && b[3] > s0;
};

const w4 = (t: number) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((-3 * t + 4) * t + 1) * t / 2, ((t - 1) * t * t) / 2];
/** Catmull-Rom um die Rasterstelle k */
const cubic = (r: Raster, k: number, u: number, t: number) => { const a = w4(u), b = w4(t); let s = 0; for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) s += b[j] * a[i] * r.z[k + (j - 1) * r.w + i - 1]; return s; };

/** Copernicus GLO-30 steckt in der Weltdatei von Mapterhorn. Gegenüber den alten Kacheln vor allem in schlecht vermessenen Gebirgen genauer. */
const GLO_CREDIT = 'Copernicus DEM GLO-30, © DLR e.V. 2010-2014 und © Airbus Defence and Space GmbH 2014-2018, bereitgestellt im Rahmen von COPERNICUS durch die Europäische Union und die ESA (über Mapterhorn)';

/** Legt ein Raster über das Gelände `z` (Meter). Ränder werden überblendet, ein fester Höhenversatz wird ausgeglichen. */
export function overlay(z: Float32Array, g: Grid, F: Frame, r: Raster, o: { align?: boolean; feather?: number; /** grobe Daten ohne Facetten */ cubic?: boolean } = {}): { share: number; shift: number } {
  const { nx, ny } = g, v = new Float32Array(nx * ny).fill(NaN);
  let n = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [X, Y] = F.merc(g.x0 + i * g.step, g.y0 + j * g.step), a = (X - r.x0) / r.res - 0.5, b = (r.y1 - Y) / r.res - 0.5, c = Math.floor(a), d = Math.floor(b);
    if (c < 0 || d < 0 || c >= r.w - 1 || d >= r.h - 1) continue;
    const u = a - c, t = b - d, k = d * r.w + c, soft = o.cubic && c > 0 && d > 0 && c < r.w - 2 && d < r.h - 2, q = soft ? cubic(r, k, u, t) : (r.z[k] * (1 - u) + r.z[k + 1] * u) * (1 - t) + (r.z[k + r.w] * (1 - u) + r.z[k + r.w + 1] * u) * t;
    if (Number.isFinite(q)) { v[j * nx + i] = q; n++; }
  }
  if (!n) return { share: 0, shift: 0 };
  let shift = 0;
  if (o.align) { // Satellitenmodelle zählen oft ab Ellipsoid statt ab Meeresspiegel (bis ±100 m)
    const d: number[] = [], every = Math.max(1, Math.floor(n / 20000));
    let c = 0; for (let i = 0; i < v.length; i++) if (v[i] === v[i] && c++ % every === 0) d.push(v[i] - z[i]);
    d.sort((a, b) => a - b); const m = d[d.length >> 1]; if (Math.abs(m) >= 4) shift = m;
  }
  // Abstand zum Rand der Daten in Rasterschritten (3-4-Chamfer)
  const full = n === v.length, k = Math.max(3, Math.round((o.feather ?? 3) / g.step)), D = new Float32Array(v.length);
  if (!full) {
    for (let i = 0; i < v.length; i++) D[i] = v[i] === v[i] ? 1e6 : 0;
    const rel = (i: number, j: number, a: number, b: number, w: number) => { if (a >= 0 && a < nx && b >= 0 && b < ny) D[j * nx + i] = Math.min(D[j * nx + i], D[b * nx + a] + w); };
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { rel(i, j, i - 1, j, 1); rel(i, j, i, j - 1, 1); rel(i, j, i - 1, j - 1, 1.4); rel(i, j, i + 1, j - 1, 1.4); }
    for (let j = ny - 1; j >= 0; j--) for (let i = nx - 1; i >= 0; i--) { rel(i, j, i + 1, j, 1); rel(i, j, i, j + 1, 1); rel(i, j, i + 1, j + 1, 1.4); rel(i, j, i - 1, j + 1, 1.4); }
  }
  for (let i = 0; i < v.length; i++) if (v[i] === v[i]) { const t = full ? 1 : Math.min(1, D[i] / (k + 1)), w = t * t * (3 - 2 * t); z[i] = z[i] * (1 - w) + (v[i] - shift) * w; }
  return { share: n / v.length, shift };
}

export interface Refined { notes: string[]; credits: string[]; /** Anteil mit mindestens 5 m Auflösung */ fine: number; /** Anteil mit mindestens 12 m Auflösung */ measured: number }
/** Wendet die gewählte Höhenquelle an. `p.dem`: auto, standard, mapterhorn oder lokal:<id> */
export async function refine(p: Params, g: Grid, z: Float32Array, env: { decode: DecodeWebp; local: LocalSource[]; origin: string }, progress: (s: string, f: number) => void): Promise<Refined> {
  const out: Refined = { notes: [], credits: [], fine: 0, measured: 0 }, F = new Frame(p), pct = (v: number) => (v >= 0.995 ? '' : ` für ${Math.max(1, Math.round(v * 100))} % der Fläche`);
  if (p.dem === 'standard') return out;
  const m = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: v < 3 ? 1 : 0 });
  {
    const own = p.dem !== 'auto' && p.dem !== 'mapterhorn'; // eigene Datei: hier zählt nur das Grundgelände
    try {
      const found = await mhInFrame(p);
      if (!found.length) {
        overlay(z, g, F, await mhRaster(F, g, env.decode, (f) => progress('Höhendaten laden', f), 12), { cubic: true }); out.credits.push(GLO_CREDIT);
        if (p.dem === 'mapterhorn') out.notes.push('Mapterhorn hat hier keine feineren Daten, das Gelände stammt aus dem 30-m-Modell.');
      } else if (!own) {
        const r = await mhRaster(F, g, env.decode, (f) => progress('Feine Höhendaten laden', f));
        overlay(z, g, F, r);
        out.measured = Math.max(0, ...found.filter((q) => q.s.resolution <= 12).map((q) => q.share));
        const best = found[0]; out.fine = Math.max(0, ...found.filter((q) => q.s.resolution <= 5).map((q) => q.share));
        out.notes.push(`Höhen aus amtlichen Daten, Auflösung ${m(best.s.resolution)} m${pct(best.share)}.`);
        for (const { s } of found) out.credits.push(`${s.name}, ${s.producer ?? ''}, ${s.license}, ${s.website ?? ''} (über Mapterhorn)`);
      }
    } catch (e) { console.warn('Mapterhorn', e); if (!own) out.notes.push('Mapterhorn war nicht erreichbar, das Gelände stammt aus dem 30-m-Modell.'); }
  }
  const pick = p.dem.startsWith('lokal:') ? env.local.filter((s) => s.id === p.dem.slice(6)) : p.dem === 'auto' ? env.local.filter((s) => overlaps(p, s) && s.resolution! < 28).sort((a, b) => b.resolution! - a.resolution!) : [];
  if (p.dem.startsWith('lokal:') && !pick.length) throw new Error('Die gewählte Höhendatei ist nicht erreichbar. Läuft der Layerland-Server und liegt die Datei noch im Datenordner?');
  for (const s of pick) {
    progress(`${s.name} laden`, 0.9);
    // Grobe eigene Dateien sollen feinere amtliche Daten nicht verdrängen
    if (p.dem === 'auto' && out.fine > 0.95 && s.resolution! > 5) continue;
    const { share, shift } = overlay(z, g, F, await localRaster(env.origin, s.id, F, g), { align: true });
    if (!share) { if (p.dem !== 'auto') out.notes.push(`„${s.name}“ deckt diesen Ausschnitt nicht ab, das Gelände stammt aus dem 30-m-Modell.`); continue; }
    if (s.resolution! <= 12) out.measured = Math.max(out.measured, share);
    if (s.resolution! <= 5) out.fine = Math.max(out.fine, share);
    out.notes.push(`Höhen aus „${s.name}“${pct(share)}${shift ? `, um ${m(Math.abs(shift))} m ${shift > 0 ? 'abgesenkt' : 'angehoben'} (anderer Höhenbezug)` : ''}.`);
    out.credits.push(`${s.name}${s.license ? `, ${s.license}` : ', Lizenz bitte beim Anbieter prüfen'}`);
  }
  return out;
}
