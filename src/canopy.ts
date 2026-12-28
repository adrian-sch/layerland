import { Frame, bboxOf, layout, signedArea, simplify, type Pt } from './geo';
import type { Raster } from './dem';
import type { Area } from './osm';
import type { Params } from './params';
import { rnd, type Grid, type TreeStyle } from './trees';

/**
 * Gemessene Bäume: Die Höhenkarte von Meta/WRI (rund 1 m) sagt, wo Bäume stehen und wie hoch sie sind.
 * Kronen sitzen auf den örtlichen Maxima; weil die Karte dafür zu glatt ist, füllt ein versetztes Zufallsraster die Lücken.
 * Lage und Höhe des Bestands sind also gemessen, die einzelne Krone nicht immer.
 */
export interface Canopy { /** Modell-mm */ g: Grid; /** Baumhöhe in mm im Druck */ h: Float32Array; low: Float32Array; x: Float32Array; y: Float32Array; z: Float32Array; r: Float32Array; cells: Map<number, number[]>; size: number; floor: number; top: number; areas: Area[] }

const MIN_M = 3; // m: darunter Büsche und Rauschen
export const CANOPY_CREDIT = 'Baumhöhen: Meta und World Resources Institute (WRI), 2024, High Resolution Canopy Height Maps, CC BY 4.0, Bilddaten © 2016 Maxar, bearbeitet, https://registry.opendata.aws/dataforgood-fb-forests/';

/** Größter Ausschnitt in Metern, für den der Server Baumhöhen liest */
export const CANOPY_MAX = 10000;
/** Lädt die Baumhöhen des Ausschnitts vom Layerland-Server. */
export async function loadCanopy(p: Params, origin: string): Promise<Raster> {
  const F = new Frame(p), L = layout(p), w0 = L.width / 2 + 3, h0 = L.height / 2 + 3;
  const c = [[-w0, -h0], [w0, -h0], [w0, h0], [-w0, h0]].map(([x, y]) => F.merc(x, y)), X = c.map((q) => q[0]), Y = c.map((q) => q[1]);
  const [x0, x1, y0, y1] = [Math.min(...X), Math.max(...X), Math.min(...Y), Math.max(...Y)], cell = Math.hypot(F.merc(0.25, 0)[0] - F.merc(0, 0)[0], F.merc(0.25, 0)[1] - F.merc(0, 0)[1]);
  const res = Math.max(1.2, cell, (x1 - x0) / 2900, (y1 - y0) / 2900), w = Math.ceil((x1 - x0) / res), h = Math.ceil((y1 - y0) / res);
  const r = await fetch(`${origin}/api/baeume?x0=${x0}&y0=${y1 - h * res}&x1=${x0 + w * res}&y1=${y1}&w=${w}&h=${h}`);
  if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `HTTP ${r.status}`);
  return { x0, y1, res, w, h, z: Float32Array.from(new Uint8Array(await r.arrayBuffer()), (v) => v / 4) };
}

/** Weichzeichnen: zwei Durchgänge gleitendes Mittel über 2r+1 Punkte */
function soft(a: Float32Array, nx: number, ny: number, r: number): Float32Array {
  for (let k = 0; k < 2; k++) for (const [n, m, s, t] of [[nx, ny, 1, nx], [ny, nx, nx, 1]]) {
    const o = new Float32Array(a.length);
    for (let j = 0; j < m; j++) { const at = (i: number) => a[j * t + Math.max(0, Math.min(n - 1, i)) * s]; let v = 0; for (let i = -r; i <= r; i++) v += at(i); for (let i = 0; i < n; i++) { o[j * t + i * s] = v / (2 * r + 1); v += at(i + r + 1) - at(i - r); } }
    a = o;
  }
  return a;
}

export function buildCanopy(p: Params, r: Raster, style: TreeStyle): Canopy {
  const F = new Frame(p), L = layout(p), W = L.width + 6, H = L.height + 6, step = Math.max(0.25, Math.sqrt((W * H) / 4e6)), nx = Math.ceil(W / step) + 1, ny = Math.ceil(H / step) + 1;
  const g: Grid = { x0: -W / 2, y0: -H / 2, step, nx, ny }, m = new Float32Array(nx * ny), mm = (1000 / F.n) * p.buildingMult;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [X, Y] = F.merc(g.x0 + i * step, g.y0 + j * step), a = Math.max(0, Math.min(r.w - 1.001, (X - r.x0) / r.res - 0.5)), b = Math.max(0, Math.min(r.h - 1.001, (r.y1 - Y) / r.res - 0.5)), c = Math.floor(a), d = Math.floor(b), u = a - c, v = b - d, k = d * r.w + c;
    m[j * nx + i] = (r.z[k] * (1 - u) + r.z[k + 1] * u) * (1 - v) + (r.z[k + r.w] * (1 - u) + r.z[k + r.w + 1] * u) * v;
  }
  // Baumgröße gilt als Mindestmaß: In großen Maßstäben zählt die echte Kronenbreite (rund 6 m)
  const D = Math.max(p.treeSize, 6000 / F.n), gap = D * (style === 'rough' ? 0.62 : { loose: 1.25, medium: 0.9, dense: 0.74 }[p.treeDensity]) * 0.85, size = gap, key = (a: number, b: number) => a * 65536 + b;
  const x: number[] = [], y: number[] = [], z: number[] = [], R: number[] = [], cells = new Map<number, number[]>();
  const cell = (v: number, o: number) => Math.floor((v - o) / size) + 8;
  const free = (px: number, py: number, d: number) => {
    const a = cell(px, g.x0), b = cell(py, g.y0);
    for (let q = a - 1; q <= a + 1; q++) for (let s = b - 1; s <= b + 1; s++) for (const i of cells.get(key(q, s)) ?? []) if ((x[i] - px) ** 2 + (y[i] - py) ** 2 < d * d) return false;
    return true;
  };
  const add = (px: number, py: number, hm: number, k: number) => {
    const c = key(cell(px, g.x0), cell(py, g.y0)); (cells.get(c) ?? cells.set(c, []).get(c)!).push(x.length);
    // Hohe Bäume bekommen breitere Kronen; schlanker als etwa 1 : 1,4 bricht der Druck leicht ab
    const h = Math.max(0.4, hm * mm) * (0.86 + 0.26 * k), r = Math.max((D / 2) * Math.max(0.72, Math.min(1.08, 0.62 + hm * 0.014)), Math.min(h * 0.36, D * 0.8)) * (0.92 + 0.18 * k);
    x.push(px); y.push(py); z.push(Math.min(h, r * 2.8)); R.push(r);
  };
  const s = soft(m, nx, ny, 1), peaks: number[] = [], e = Math.max(1, Math.round((gap * 0.4) / step));
  for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const k = j * nx + i, v = s[k]; if (m[k] <= MIN_M || v <= MIN_M * 0.7) continue;
    let top = true;
    for (let b = Math.max(0, j - e); top && b <= Math.min(ny - 1, j + e); b++) for (let a = Math.max(0, i - e); a <= Math.min(nx - 1, i + e); a++) { const w = s[b * nx + a]; if (w > v || (w === v && b * nx + a < k)) { top = false; break; } }
    if (top) peaks.push(k);
  }
  peaks.sort((a, b) => s[b] - s[a] || a - b);
  for (const k of peaks) { const px = g.x0 + (k % nx) * step, py = g.y0 + Math.floor(k / nx) * step; if (free(px, py, gap * 0.75)) add(px, py, m[k], rnd(k % nx, Math.floor(k / nx), 5)); }
  const row = gap * 0.87;
  for (let j = Math.floor(g.y0 / row); j * row < -g.y0; j++) for (let i = Math.floor(g.x0 / gap); i * gap < -g.x0; i++) {
    const px = (i + (j & 1) / 2 + (rnd(i, j, 1) - 0.5) * 0.5) * gap, py = (j + (rnd(i, j, 2) - 0.5) * 0.5) * row, a = Math.round((px - g.x0) / step), b = Math.round((py - g.y0) / step);
    if (a < 0 || b < 0 || a >= nx || b >= ny || m[b * nx + a] <= MIN_M || !free(px, py, gap * 0.8)) continue;
    add(px, py, m[b * nx + a], rnd(i, j, 3));
  }
  const on = soft(m.map((v) => (v > MIN_M ? 1 : 0)), nx, ny, 1), rings = contours(on, g, 0.5).map((q) => simplify([...q, q[0]], 0.05).slice(0, -1)).filter((q) => q.length > 2 && Math.abs(signedArea(q)) > 1.1);
  const low = soft(m, nx, ny, 2).map((v, i) => (m[i] > MIN_M ? v * mm : 0));
  return { g, h: m.map((v) => v * mm), low, x: Float32Array.from(x), y: Float32Array.from(y), z: Float32Array.from(z), r: Float32Array.from(R), cells, size, floor: style === 'rough' ? 0.72 : 0.42, top: z.reduce((a, b) => Math.max(a, b), 0), areas: group(rings) };
}

/** Höhenaufschlag in mm auf einem Raster in Modellkoordinaten; `room` = erlaubte Mittelpunkte */
export function canopyBumps(c: Canopy, g: Grid, room: Uint8Array): { z: Float32Array; count: number } {
  const out = new Float32Array(g.nx * g.ny), x1 = g.x0 + (g.nx - 1) * g.step, y1 = g.y0 + (g.ny - 1) * g.step;
  let count = 0;
  for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
    const a = Math.round((g.x0 + i * g.step - c.g.x0) / c.g.step), b = Math.round((g.y0 + j * g.step - c.g.y0) / c.g.step);
    if (a >= 0 && b >= 0 && a < c.g.nx && b < c.g.ny) out[j * g.nx + i] = c.low[b * c.g.nx + a] * c.floor;
  }
  for (let t = 0; t < c.x.length; t++) {
    const reach = c.r[t] * 1.18; if (c.x[t] < g.x0 - reach || c.x[t] > x1 + reach || c.y[t] < g.y0 - reach || c.y[t] > y1 + reach) continue;
    const ci = (c.x[t] - g.x0) / g.step, cj = (c.y[t] - g.y0) / g.step, a0 = Math.round(ci), b0 = Math.round(cj), n = c.r[t] / g.step;
    if (a0 < 0 || b0 < 0 || a0 >= g.nx || b0 >= g.ny || !room[b0 * g.nx + a0]) continue;
    count++;
    for (let b = Math.max(0, Math.ceil(cj - n * 1.18)); b <= Math.min(g.ny - 1, cj + n * 1.18); b++) for (let a = Math.max(0, Math.ceil(ci - n * 1.18)); a <= Math.min(g.nx - 1, ci + n * 1.18); a++) {
      const q = 1 - (0.72 * ((a - ci) ** 2 + (b - cj) ** 2)) / (n * n);
      if (q > 0) out[b * g.nx + a] = Math.max(out[b * g.nx + a], c.z[t] * Math.sqrt(q));
    }
  }
  return { z: out, count };
}

/** Höhenlinien als geschlossene Ringe (Marching Squares); außerhalb des Rasters gilt 0. Innen liegt links. */
export function contours(f: Float32Array, g: Grid, level: number): Pt[][] {
  const { nx, ny } = g, at = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? 0 : f[j * nx + i]), W = nx + 2, next = new Map<number, number>(), pos = new Map<number, Pt>();
  // Kanten: waagerecht (i,j)-(i+1,j) = 2k, senkrecht (i,j)-(i,j+1) = 2k+1
  const edge = (i: number, j: number, up: number) => {
    const id = ((j + 1) * W + i + 1) * 2 + up;
    if (!pos.has(id)) { const a = at(i, j), b = up ? at(i, j + 1) : at(i + 1, j), t = Math.max(0.02, Math.min(0.98, (level - a) / (b - a))); pos.set(id, [g.x0 + (i + (up ? 0 : t)) * g.step, g.y0 + (j + (up ? t : 0)) * g.step]); }
    return id;
  };
  for (let j = -1; j < ny; j++) for (let i = -1; i < nx; i++) {
    const a = at(i, j) > level, b = at(i + 1, j) > level, c = at(i + 1, j + 1) > level, d = at(i, j + 1) > level, k = +a | (+b << 1) | (+c << 2) | (+d << 3);
    if (!k || k === 15) continue;
    const S = () => edge(i, j, 0), E = () => edge(i + 1, j, 1), N = () => edge(i, j + 1, 0), O = () => edge(i, j, 1), link = (p: number, q: number) => next.set(p, q);
    if (k === 1) link(S(), O()); else if (k === 2) link(E(), S()); else if (k === 3) link(E(), O()); else if (k === 4) link(N(), E()); else if (k === 6) link(N(), S()); else if (k === 7) link(N(), O());
    else if (k === 8) link(O(), N()); else if (k === 9) link(S(), N()); else if (k === 11) link(E(), N()); else if (k === 12) link(O(), E()); else if (k === 13) link(S(), E()); else if (k === 14) link(O(), S());
    else if (k === 5) { link(S(), O()); link(N(), E()); } else { link(E(), S()); link(O(), N()); }
  }
  const rings: Pt[][] = [];
  for (const start of [...next.keys()]) {
    const ring: Pt[] = [];
    for (let e: number | undefined = start; e !== undefined && next.has(e);) { ring.push(pos.get(e)!); const n: number = next.get(e)!; next.delete(e); e = n; }
    if (ring.length > 2) rings.push(ring);
  }
  return rings;
}

/** Ordnet Löcher ihrem Außenring zu, damit jede Kachel nur die Flächen in ihrer Nähe rechnen muss. */
function group(rings: Pt[][]): Area[] {
  const inside = ([x, y]: Pt, r: Pt[]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };
  const outer = rings.filter((r) => signedArea(r) > 0).map((r) => ({ rings: [r], bbox: bboxOf(r), size: signedArea(r) })).sort((a, b) => a.size - b.size);
  for (const h of rings) if (signedArea(h) < 0) outer.find((o) => h[0][0] >= o.bbox.x0 && h[0][0] <= o.bbox.x1 && h[0][1] >= o.bbox.y0 && h[0][1] <= o.bbox.y1 && inside(h[0], o.rings[0]))?.rings.push(h);
  return outer.map(({ rings: r, bbox }) => ({ rings: r, bbox }));
}
