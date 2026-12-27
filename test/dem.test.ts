import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inRings, overlaps, overlay, type LocalSource, type Raster } from '../src/dem';
import { Frame } from '../src/geo';
import { cityPreset } from '../src/params';

const p = { ...cityPreset(), cols: 1, rows: 1, groundWidth: 3000 }, F = new Frame(p), g = { x0: -75, y0: -75, step: 1, nx: 151, ny: 151 };
/** Raster um die Kartenmitte; `half` = halbe Breite in Modell-mm */
const raster = (half: number, f: (X: number, Y: number) => number): Raster => {
  const [ax, ay] = F.merc(-half, -half), [bx, by] = F.merc(half, half), res = 20, w = Math.round((bx - ax) / res), h = Math.round((by - ay) / res), z = new Float32Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) z[j * w + i] = f(ax + (i + 0.5) * res, by - (j + 0.5) * res);
  return { x0: ax, y1: by, res, w, h, z };
};
const [mx, my] = F.merc(0, 0), plane = (X: number, Y: number) => 500 + (X - mx) / 10 + (Y - my) / 20;
const want = (i: number, j: number) => plane(...F.merc(g.x0 + i, g.y0 + j));

test('Raster landet lagerichtig auf dem Modell', () => {
  const z = new Float32Array(g.nx * g.ny).fill(500), r = overlay(z, g, F, raster(90, plane));
  assert.equal(r.share, 1);
  for (const [i, j] of [[0, 0], [150, 0], [0, 150], [75, 75], [150, 150]]) assert.ok(Math.abs(z[j * g.nx + i] - want(i, j)) < 0.5, `${i},${j}`);
});
test('Teilabdeckung wird überblendet, außen bleibt das Grundgelände', () => {
  const z = new Float32Array(g.nx * g.ny).fill(500), r = overlay(z, g, F, raster(40, () => 520));
  assert.ok(r.share > 0.2 && r.share < 0.35, String(r.share));
  assert.equal(z[0], 500); assert.equal(z[75 * g.nx + 75], 520);
  for (let i = 1; i < g.nx; i++) assert.ok(Math.abs(z[75 * g.nx + i] - z[75 * g.nx + i - 1]) < 11, `Stufe bei ${i}`);
});
test('Lücken übernehmen das Grundgelände', () => {
  const z = new Float32Array(g.nx * g.ny).fill(500); overlay(z, g, F, raster(90, (X, Y) => (Math.hypot(X - mx, Y - my) < 300 ? NaN : 520)));
  assert.equal(z[75 * g.nx + 75], 500); assert.equal(z[10 * g.nx + 10], 520); assert.ok(z.every(Number.isFinite));
});
test('Fester Höhenversatz wird ausgeglichen, kleine Unterschiede bleiben', () => {
  const base = () => Float32Array.from({ length: g.nx * g.ny }, (_, k) => want(k % g.nx, Math.floor(k / g.nx)));
  const a = base(), r = overlay(a, g, F, raster(90, (X, Y) => plane(X, Y) + 48), { align: true });
  assert.ok(Math.abs(r.shift - 48) < 0.5); assert.ok(Math.abs(a[75 * g.nx + 75] - want(75, 75)) < 0.5);
  assert.equal(overlay(base(), g, F, raster(90, (X, Y) => plane(X, Y) + 2), { align: true }).shift, 0);
});
test('Punkt in Fläche mit Loch', () => {
  const sq = (a: number, b: number) => [{ x: a, y: a }, { x: b, y: a }, { x: b, y: b }, { x: a, y: b }];
  assert.equal(inRings([sq(0, 10), sq(4, 6)], 5, 5), false); assert.equal(inRings([sq(0, 10), sq(4, 6)], 2, 5), true); assert.equal(inRings([sq(0, 10)], 12, 5), false);
});
test('Überlappung eigener Dateien', () => {
  const s = (bbox: [number, number, number, number]) => ({ bbox }) as LocalSource;
  assert.ok(overlaps(p, s([p.lon - 0.01, p.lat - 0.01, p.lon + 0.01, p.lat + 0.01]))); assert.ok(!overlaps(p, s([20, 20, 21, 21]))); assert.ok(!overlaps(p, {} as LocalSource));
});
