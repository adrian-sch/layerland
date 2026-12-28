import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { buildCanopy, contours } from '../src/canopy';
import type { Raster } from '../src/dem';
import { Frame, bboxOf, layout, signedArea, type Pt } from '../src/geo';
import { ModelBuilder, touchingEdges } from '../src/model';
import { cityPreset, type Params } from '../src/params';
import type { Field } from '../src/terrain';

const p: Params = { ...cityPreset(), cols: 2, rows: 1, tileW: 50, tileH: 50, groundWidth: 500, trees: 'blobs' }; // 1:5000
const n = 61, field: Field = { x0: -60, y0: -60, step: 2, nx: n, ny: n, z: Float32Array.from({ length: n * n }, (_, k) => 3 + Math.sin(k / 50)), max: 4, minElev: 0, maxElev: 20 };
/** künstliche Baumhöhen in Metern nach Modellkoordinaten */
function heights(f: (x: number, y: number) => number): Raster {
  const F = new Frame(p), [cx, cy] = F.merc(0, 0), res = 1.2, w = 700, h = 500, x0 = cx - (w / 2) * res, y1 = cy + (h / 2) * res;
  return { x0, y1, res, w, h, z: Float32Array.from({ length: w * h }, (_, k) => f(...F.mm(x0 + ((k % w) + 0.5) * res, y1 - (Math.floor(k / w) + 0.5) * res))) };
}
test('Umrisse aus dem Raster: geschlossen, Löcher andersherum, Rand zählt als leer', () => {
  const g = { x0: 0, y0: 0, step: 1, nx: 20, ny: 12 }, f = new Float32Array(240);
  for (let j = 0; j < 9; j++) for (let i = 3; i < 16; i++) if (!(j > 3 && j < 6 && i > 7 && i < 11)) f[j * 20 + i] = 1;
  const r = contours(f, g, 0.5).map(signedArea).sort((a, b) => a - b); assert.equal(r.length, 2); assert.ok(r[0] < -4 && r[1] > 100);
});
test('Gemessene Bäume: nur wo die Karte welche zeigt, Höhe stimmt, geschlossen, auch über die Fuge', async () => {
  const wasm = await Module(); wasm.setup();
  const wood = (x: number, y: number) => Math.hypot(x, y) < 14, single = (x: number, y: number) => Math.hypot(x - 35, y - 12) < 1.2;
  const c = buildCanopy(p, heights((x, y) => (wood(x, y) ? 20 : single(x, y) ? 10 : x < -35 ? 2 : 0)), 'blobs');
  assert.ok(c.x.length > 60, String(c.x.length)); assert.equal(c.areas.length, 2);
  for (let i = 0; i < c.x.length; i++) assert.ok(Math.hypot(c.x[i], c.y[i]) < 14.5 || Math.hypot(c.x[i] - 35, c.y[i] - 12) < 1.6);
  assert.ok(c.top > 3 && c.top < 5, `20 m sind 4 mm, höchster Baum ${c.top}`);
  const road: Pt[] = [[-50, 0], [50, 3]], house: Pt[] = [[-6, 4], [-2, 4], [-2, 8], [-6, 8]], q = { ...p, layers: { ...p.layers, rail: { ...p.layers.rail, on: false } } };
  const feat = { areas: { forest: c.areas, building: [{ rings: [house], bbox: bboxOf(house), height: 12 }] }, lines: { road: [{ pts: road, width: 1.5, bbox: bboxOf(road) }] }, notes: [] };
  for (const tile of layout(q).tiles) {
    const run = (mode: 'single' | 'color') => { const b = new ModelBuilder(wasm, q, field, feat, undefined, undefined, c), out = b.build(tile, mode); assert.ok(b.treeCount > 20);
      return out.reduce((s, x) => { const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: x.pos, triVerts: x.tri })); assert.equal(m.status(), 'NoError'); assert.equal(touchingEdges(x.pos, x.tri).length, 0); const v = m.volume(); m.delete(); return s + v; }, 0); };
    const s = run('single'), k = run('color'); assert.ok(Math.abs(s - k) < k * 1e-3, `${s} ${k}`);
  }
});
test('Zu feine Teile werden erkannt und auf Wunsch verbreitert', async () => {
  const wasm = await Module(); wasm.setup();
  const box = (x: number, y: number, w: number, h: number): Pt[] => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], a = (r: Pt[], height: number) => ({ rings: [r], bbox: bboxOf(r), height });
  // breites Haus, freistehende dünne Wand, dünne Scheiben Wand an Wand (zusammen breit), dünne Nadel auf breitem Haus
  const wall = a(box(-20, 0, 0.4, 5), 15), needle = a(box(12, 1, 0.3, 0.3), 60), building = [a(box(-10, 0, 4, 4), 15), wall, ...[0, 1, 2, 3].map((i) => a(box(0 + i * 0.5, 0, 0.5, 5), 15)), a(box(10, 0, 4, 4), 20), needle];
  const road: Pt[] = [[-24, -10], [20, -10]], feat = { areas: { building }, lines: { road: [{ pts: road, width: 0.3, bbox: bboxOf(road) }] }, notes: [] };
  const run = (fine: Params['fine'], nozzle = 0.4) => { const q = { ...p, cols: 1, tileW: 60, trees: 'off' as const, fine, nozzle }, b = new ModelBuilder(wasm, q, field, feat), out = b.build(layout(q).tiles[0], 'color'); return { b, vol: out.find((x) => x.id === 'building')! }; };
  const warn = run('warn'); assert.deepEqual([...warn.b.tooFine.buildings], [wall, needle]); assert.deepEqual([...warn.b.tooFine.lines], ['Straßen']);
  assert.equal(run('warn', 0.15).b.tooFine.buildings.size, 0);
  const left = (o: ReturnType<typeof run>) => { let lo = Infinity, hi = -Infinity; for (let i = 0; i < o.vol.pos.length; i += 3) if (o.vol.pos[i] < -15) { lo = Math.min(lo, o.vol.pos[i]); hi = Math.max(hi, o.vol.pos[i]); } return hi - lo; };
  assert.ok(Math.abs(left(warn) - 0.43) < 0.02); assert.ok(Math.abs(left(run('thicken')) - 0.83) < 0.02);
});
