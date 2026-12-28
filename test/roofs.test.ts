import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { bboxOf, layout, type Pt } from '../src/geo';
import { ModelBuilder, touchingEdges } from '../src/model';
import type { Area } from '../src/osm';
import { cityPreset, type Params } from '../src/params';
import { minBox, roofOf, type Roof, type RoofShape } from '../src/roofs';
import type { Field } from '../src/terrain';

const p: Params = { ...cityPreset(), cols: 2, rows: 1, tileW: 60, tileH: 60, groundWidth: 600 }; // 1:5000
const n = 71, z = Float32Array.from({ length: n * n }, (_, k) => 2 + Math.sin((k % n) / 9) * Math.cos(k / n / 9)), field: Field = { x0: -70, y0: -70, step: 2, nx: n, ny: n, z, max: 3, minElev: 0, maxElev: 15 };
const turn = (r: Pt[], g: number, x: number, y: number): Pt[] => r.map(([a, b]) => [x + a * Math.cos(g) - b * Math.sin(g), y + a * Math.sin(g) + b * Math.cos(g)]);
const rect: Pt[] = [[-3, -1.5], [3, -1.5], [3, 1.5], [-3, 1.5]], ell: Pt[] = [[-3, -3], [3, -3], [3, 0], [0, 0], [0, 3], [-3, 3]], round: Pt[] = Array.from({ length: 20 }, (_, i): Pt => [2 * Math.cos((i * Math.PI) / 10), 2 * Math.sin((i * Math.PI) / 10)]), u: Pt[] = [[-3, -3], [3, -3], [3, 3], [2, 3], [2, -2], [-2, -2], [-2, 3], [-3, 3]];
const area = (r: Pt[], roof?: Roof): Area => ({ rings: [r], bbox: bboxOf(r), height: 20, roof });

test('Alle Dachformen sind geschlossen und niedriger als der Quader', async () => {
  const wasm = await Module(); wasm.setup();
  const shapes: RoofShape[] = ['gabled', 'hipped', 'half_hipped', 'mansard', 'gambrel', 'round', 'skillion', 'pyramidal', 'dome', 'onion'];
  for (const shape of shapes) for (const across of [false, true]) {
    const roof: Roof = { shape, height: 6, total: true, across };
    // auch über die Kachelfuge, Wand an Wand und auf verwinkeltem Grundriss
    const list = [turn(rect, 0.4, -30, 10), turn(ell, 0.2, -15, -12), turn(round, 0, 20, 5), turn(u, 0.7, 35, -15), turn(rect, 0.3, 0, 20), turn(rect, 0, 10, -20), turn(rect, 0, 10, -17)];
    const volume = (r?: Roof) => layout(p).tiles.reduce((sum, t) => {
      const b = new ModelBuilder(wasm, p, field, { areas: { building: list.map((q) => area(q, r)) }, lines: {}, notes: [] }).build(t, 'color').find((x) => x.id === 'building')!;
      const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })); assert.equal(m.status(), 'NoError', shape); assert.equal(touchingEdges(b.pos, b.tri).length, 0, shape);
      const v = m.volume(); m.delete(); return sum + v;
    }, 0);
    const box = volume(), v = volume(roof);
    assert.ok(v < box * 0.985 && v > box * 0.6, `${shape}: ${v} ${box}`);
  }
});
test('Firstrichtung, Pultrichtung und Traufhöhe stimmen', async () => {
  const wasm = await Module(); wasm.setup();
  const flat: Field = { ...field, z: new Float32Array(n * n), max: 0 }, one = { ...p, cols: 1, groundWidth: 300 };
  const top = (roof: Roof, x: number, y: number, rotation = 0) => {
    const b = new ModelBuilder(wasm, { ...one, rotation }, flat, { areas: { building: [area(rect, roof)] }, lines: {}, notes: [] }).build(layout(one).tiles[0], 'color').find((q) => q.id === 'building')!;
    const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })), h = m.intersect(wasm.Manifold.cube([0.02, 0.02, 60], true).translate(x, y, 0)).boundingBox().max[2]; return h - one.base;
  };
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 0.06, `${a} statt ${b}`);
  const g: Roof = { shape: 'gabled', height: 5, total: true };
  near(top(g, 2.9, 0), 4); near(top(g, 0, 1.45), 3); near(top({ ...g, across: true }, 0, 1.4), 4); near(top({ ...g, across: true }, 2.95, 0), 3);
  near(top({ ...g, direction: 90 }, 0, 1.4), 4); // fällt nach Osten, First also quer
  const s: Roof = { shape: 'skillion', height: 5, total: true };
  near(top({ ...s, direction: 0 }, 0, 1.45), 3); near(top({ ...s, direction: 180 }, 0, 1.45), 4); near(top({ ...s, direction: 90 }, 2.95, 0), 3); near(top({ ...s, direction: 270 }, 2.95, 0), 4);
  near(top({ ...s, direction: 0 }, -2.95, 0, 90), 3); // gedrehter Ausschnitt: Norden zeigt nach links
  near(top({ shape: 'pyramidal', height: 10, total: true }, 0, 0), 4);
});
test('Dächer aus Merkmalen, angenommene nur auf Wunsch und nur auf kleinen Häusern', async () => {
  assert.deepEqual(roofOf({ building: 'yes', height: '9', 'roof:shape': 'gabled', 'roof:height': '3', 'roof:direction': 'SW' }, 9, false), { shape: 'gabled', height: 3, direction: 225, total: true });
  assert.equal(roofOf({ building: 'house', 'roof:shape': 'flat' }, 8, true), undefined);
  assert.equal(roofOf({ building: 'house' }, 8, false), undefined);
  assert.equal(roofOf({ building: 'house' }, 8, true)?.guess, true);
  assert.equal(roofOf({ building: 'garage' }, 3, true), undefined); assert.equal(roofOf({ building: 'yes' }, 40, true), undefined);
  const B = minBox(turn(rect, 0.4, 5, 6)); assert.ok(Math.abs(B.a - 3) < 1e-6 && Math.abs(B.b - 1.5) < 1e-6 && Math.abs(B.c[0] - 5) < 1e-6);
  const wasm = await Module(); wasm.setup();
  const guess: Roof = { shape: 'gabled', guess: true }, small = turn(rect.map(([x, y]): Pt => [x * 0.4, y * 0.6]), 0.2, 0, 0), big = turn(ell, 0, 15, 0), b = new ModelBuilder(wasm, { ...p, cols: 1, tileW: 120 }, field, { areas: { building: [area(small, guess), area(big, guess)] }, lines: {}, notes: [] });
  b.build(layout({ ...p, cols: 1, tileW: 120 }).tiles[0], 'color'); assert.equal(b.roofed.size, 1);
});
