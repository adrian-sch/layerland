import { Frame, type Pt } from './geo';
import type { Params } from './params';

/**
 * Vereinfachte Bäume als Höhenaufschlag auf dem Wald: einzelne Bäume oder, bei kleinen Maßstäben, ein geschlossenes Kronendach.
 * Als Höhenfeld gibt es keine Überhänge, und die Zahl der Bäume kostet kaum Rechenzeit.
 */
export const ROUGH_FROM = 25000;
export type TreeStyle = 'rough' | 'blobs';
export const treeStyle = (p: Params): TreeStyle | null =>
  p.trees === 'off' || !p.layers.forest?.on ? null : p.trees === 'auto' ? (new Frame(p).n >= ROUGH_FROM ? 'rough' : 'blobs') : p.trees;

export interface TreeShape { diameter: number; height: number; spacing: number }
export function treeShape(p: Params, style: TreeStyle): TreeShape {
  const d = p.treeSize;
  if (style === 'rough') return { diameter: d, height: d * 0.35, spacing: d * 0.62 };
  return { diameter: d, height: d * 0.8, spacing: d * { loose: 1.6, medium: 1.2, dense: 0.92 }[p.treeDensity] };
}

/** Reproduzierbarer Zufall 0…1 je Rasterzelle; hängt nur von der Lage ab, damit Bäume über Kachelfugen passen. */
export function rnd(i: number, j: number, k: number): number {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export interface Grid { x0: number; y0: number; step: number; nx: number; ny: number }

/** Punkte innerhalb der Ringe (Gerade-Ungerade) auf dem Raster, zeilenweise */
export function rasterize(rings: Pt[][], g: Grid): Uint8Array {
  const out = new Uint8Array(g.nx * g.ny), cuts: number[][] = Array.from({ length: g.ny }, () => []);
  for (const r of rings) for (let i = 0, k = r.length - 1; i < r.length; k = i++) {
    const [ax, ay] = r[k], [bx, by] = r[i];
    if (ay === by) continue;
    const lo = Math.max(0, Math.ceil((Math.min(ay, by) - g.y0) / g.step)), hi = Math.min(g.ny - 1, Math.ceil((Math.max(ay, by) - g.y0) / g.step) - 1);
    for (let j = lo; j <= hi; j++) cuts[j].push(ax + ((g.y0 + j * g.step - ay) * (bx - ax)) / (by - ay));
  }
  cuts.forEach((c, j) => {
    c.sort((a, b) => a - b);
    for (let q = 0; q + 1 < c.length; q += 2) {
      const a = Math.max(0, Math.ceil((c[q] - g.x0) / g.step)), b = Math.min(g.nx - 1, Math.floor((c[q + 1] - g.x0) / g.step));
      if (b >= a) out.fill(1, j * g.nx + a, j * g.nx + b + 1);
    }
  });
  return out;
}

/** Höhenaufschlag in mm je Rasterpunkt. `room`: erlaubte Mittelpunkte (null = überall). Koordinaten sind Modell-mm. */
export function treeBumps(s: TreeShape, g: Grid, room: Uint8Array | null): { z: Float32Array; count: number } {
  const z = new Float32Array(g.nx * g.ny), rowH = s.spacing * 0.866, R = (s.diameter / 2) * 1.1;
  const x1 = g.x0 + (g.nx - 1) * g.step, y1 = g.y0 + (g.ny - 1) * g.step;
  let count = 0;
  for (let j = Math.floor((g.y0 - R) / rowH) - 1; j * rowH <= y1 + R + rowH; j++) for (let i = Math.floor((g.x0 - R) / s.spacing) - 1; i * s.spacing <= x1 + R + s.spacing; i++) {
    const x = (i + (j & 1) / 2 + (rnd(i, j, 1) - 0.5) * 0.5) * s.spacing, y = (j + (rnd(i, j, 2) - 0.5) * 0.5) * rowH, k = 0.75 + 0.35 * rnd(i, j, 3), r = (s.diameter / 2) * k, h = s.height * k;
    const ci = (x - g.x0) / g.step, cj = (y - g.y0) / g.step;
    if (room) { const a = Math.round(ci), b = Math.round(cj); if (a < 0 || b < 0 || a >= g.nx || b >= g.ny || !room[b * g.nx + a]) continue; }
    count++;
    const n = r / g.step;
    for (let b = Math.max(0, Math.ceil(cj - n)); b <= Math.min(g.ny - 1, cj + n); b++) for (let a = Math.max(0, Math.ceil(ci - n)); a <= Math.min(g.nx - 1, ci + n); a++) {
      const q = ((a - ci) ** 2 + (b - cj) ** 2) / (n * n);
      if (q < 1) z[b * g.nx + a] = Math.max(z[b * g.nx + a], h * (1 - q) ** 0.55);
    }
  }
  return { z, count };
}
