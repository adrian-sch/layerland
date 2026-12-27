import { decode } from 'fast-png';
import { Frame, layout } from './geo';
import type { Params } from './params';

/** Regelmäßiges Höhenraster in Modellkoordinaten; Werte sind mm über dem tiefsten Punkt. */
export interface Field { x0: number; y0: number; step: number; nx: number; ny: number; z: Float32Array; max: number; minElev: number; maxElev: number }

const WORLD = 2 * Math.PI * 6378137;
const URL = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
const cache = new Map<string, Promise<Float32Array>>();

function loadTile(z: number, x: number, y: number): Promise<Float32Array> {
  const key = `${z}/${x}/${y}`;
  let t = cache.get(key);
  if (!t) {
    t = (async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await fetch(URL(z, x, y));
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          // Bewusst kein Canvas: Farbmanagement und Fingerprint-Schutz würden die Höhenwerte verfälschen.
          const png = decode(new Uint8Array(await r.arrayBuffer()));
          const c = png.channels, d = png.data, out = new Float32Array(65536);
          for (let i = 0; i < 65536; i++) out[i] = d[i * c] * 256 + d[i * c + 1] + d[i * c + 2] / 256 - 32768;
          return out;
        } catch (e) {
          if (attempt >= 2) { cache.delete(key); throw new Error(`Höhendaten konnten nicht geladen werden (${(e as Error).message}).`); }
          await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
        }
      }
    })();
    cache.set(key, t);
    if (cache.size > 400) cache.delete(cache.keys().next().value!);
  }
  return t;
}

const flat = (p: Params): Field => {
  const L = layout(p), step = Math.max(L.width, L.height);
  return { x0: -step, y0: -step, step, nx: 3, ny: 3, z: new Float32Array(9), max: 0, minElev: 0, maxElev: 0 };
};

export async function buildField(p: Params, step: number, progress: (s: string, f: number) => void, refine?: (g: { x0: number; y0: number; step: number; nx: number; ny: number }, z: Float32Array) => Promise<void>): Promise<Field> {
  if (!p.terrain) return flat(p);
  const L = layout(p), F = new Frame(p);
  // Raster an der Modellecke ausgerichtet: Nachbarfliesen teilen exakt dieselben Stützpunkte.
  const x0 = -L.width / 2 - 2 * step, y0 = -L.height / 2 - 2 * step;
  const nx = Math.ceil(L.width / step) + 5, ny = Math.ceil(L.height / step) + 5;

  const cellMerc = Math.hypot(F.merc(step, 0)[0] - F.merc(0, 0)[0], F.merc(step, 0)[1] - F.merc(0, 0)[1]);
  const corners = [[x0, y0], [-x0, y0], [x0, -y0], [-x0, -y0]].map(([x, y]) => F.merc(x, y));
  const X0 = Math.min(...corners.map((c) => c[0])), X1 = Math.max(...corners.map((c) => c[0]));
  const Y0 = Math.min(...corners.map((c) => c[1])), Y1 = Math.max(...corners.map((c) => c[1]));
  let zoom = Math.max(1, Math.min(14, Math.ceil(Math.log2(WORLD / 256 / cellMerc))));
  let px: (X: number) => number, py: (Y: number) => number, tx0: number, tx1: number, ty0: number, ty1: number;
  for (; ; zoom--) {
    const s = (256 * 2 ** zoom) / WORLD;
    px = (X) => (X + WORLD / 2) * s - 0.5; py = (Y) => (WORLD / 2 - Y) * s - 0.5;
    tx0 = Math.floor((px(X0) - 2) / 256); tx1 = Math.floor((px(X1) + 3) / 256);
    ty0 = Math.floor((py(Y1) - 2) / 256); ty1 = Math.floor((py(Y0) + 3) / 256);
    if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 144 || zoom <= 1) break;
  }
  const cols = tx1 - tx0 + 1, rows = ty1 - ty0 + 1, W = cols * 256, H = rows * 256, n = 2 ** zoom;
  const src = new Float32Array(W * H);
  let done = 0;
  const jobs: [number, number][] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) jobs.push([c, r]);
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let j; (j = jobs.pop());) {
      const [c, r] = j;
      const t = await loadTile(zoom, (((tx0 + c) % n) + n) % n, Math.max(0, Math.min(n - 1, ty0 + r)));
      for (let i = 0; i < 256; i++) src.set(t.subarray(i * 256, i * 256 + 256), (r * 256 + i) * W + c * 256);
      progress('Höhendaten laden', ++done / (cols * rows));
    }
  }));
  despike(src, W, H, (WORLD / 256 / n) * Math.cos((p.lat * Math.PI) / 180));
  if (p.clampSea) for (let i = 0; i < src.length; i++) if (src[i] < 0) src[i] = 0;

  // Bikubisch (Catmull-Rom), damit grobe Höhendaten keine Facetten ergeben
  const w4 = (t: number) => [((-t + 2) * t - 1) * t / 2, ((3 * t - 5) * t * t + 2) / 2, ((-3 * t + 4) * t + 1) * t / 2, ((t - 1) * t * t) / 2];
  let z = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [X, Y] = F.merc(x0 + i * step, y0 + j * step);
    const fx = px(X) - tx0 * 256, fy = py(Y) - ty0 * 256;
    const ix = Math.max(1, Math.min(W - 3, Math.floor(fx))), iy = Math.max(1, Math.min(H - 3, Math.floor(fy)));
    const wx = w4(fx - ix), wy = w4(fy - iy);
    let v = 0;
    for (let b = 0; b < 4; b++) {
      const o = (iy - 1 + b) * W + ix - 1;
      v += wy[b] * (wx[0] * src[o] + wx[1] * src[o + 1] + wx[2] * src[o + 2] + wx[3] * src[o + 3]);
    }
    z[j * nx + i] = p.clampSea && v < 0 ? 0 : v; // die Interpolation schwingt an Steilufern über
  }
  if (refine) {
    await refine({ x0, y0, step, nx, ny }, z);
    if (p.clampSea) for (let i = 0; i < z.length; i++) if (z[i] < 0) z[i] = 0;
  }
  const radius = Math.round(p.smooth / step);
  if (radius > 0) for (let k = 0; k < 2; k++) z = blur(z, nx, ny, radius);

  let lo = Infinity, hi = -Infinity;
  for (const v of z) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const f = (1000 / F.n) * p.zMult;
  for (let i = 0; i < z.length; i++) z[i] = (z[i] - lo) * f;
  return { x0, y0, step, nx, ny, z, max: (hi - lo) * f, minElev: lo, maxElev: hi };
}

/**
 * Entfernt kaputte Pixel der Höhenkacheln (Reste von Datenlücken, oft an Seeufern, teils tausende Meter falsch).
 * Verglichen wird mit dem Median der Umgebung; echte Felsnadeln bleiben unter der Schwelle.
 */
export function despike(z: Float32Array, W: number, H: number, pixel: number): number {
  const lim = 100 + 10 * pixel, R = 3, bad: [number, number][] = [], win: number[] = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x, v = z[i], far = (j: number) => Math.abs(z[j] - v) > lim;
    if (!((x >= R && far(i - R)) || (x < W - R && far(i + R)) || (y >= R && far(i - R * W)) || (y < H - R && far(i + R * W)))) continue;
    win.length = 0;
    for (let b = Math.max(0, y - R); b <= Math.min(H - 1, y + R); b++) for (let a = Math.max(0, x - R); a <= Math.min(W - 1, x + R); a++) win.push(z[b * W + a]);
    win.sort((a, b) => a - b);
    const m = win[win.length >> 1];
    if (Math.abs(v - m) > lim) bad.push([i, m]);
  }
  for (const [i, m] of bad) z[i] = m;
  return bad.length;
}

function blur(z: Float32Array, nx: number, ny: number, r: number): Float32Array<ArrayBuffer> {
  const pass = (src: Float32Array, n: number, m: number, a: number, b: number) => {
    const out = new Float32Array(src.length);
    for (let j = 0; j < m; j++) {
      const at = (i: number) => src[j * b + Math.max(0, Math.min(n - 1, i)) * a];
      let s = 0;
      for (let i = -r; i <= r; i++) s += at(i);
      for (let i = 0; i < n; i++) { out[j * b + i * a] = s / (2 * r + 1); s += at(i + r + 1) - at(i - r); }
    }
    return out;
  };
  return pass(pass(z, nx, ny, 1, nx), ny, nx, nx, 1);
}

export function heightAt(f: Field, x: number, y: number): number {
  const gx = Math.max(0, Math.min(f.nx - 1.001, (x - f.x0) / f.step)), gy = Math.max(0, Math.min(f.ny - 1.001, (y - f.y0) / f.step));
  const i = Math.floor(gx), j = Math.floor(gy), u = gx - i, v = gy - j, o = j * f.nx + i;
  return (f.z[o] * (1 - u) + f.z[o + 1] * u) * (1 - v) + (f.z[o + f.nx] * (1 - u) + f.z[o + f.nx + 1] * u) * v;
}
