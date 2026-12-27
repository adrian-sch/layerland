import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { Frame, layout, type Pt } from '../src/geo';
import { ModelBuilder, touchingEdges } from '../src/model';
import { mountainPreset, type Params, type Shape } from '../src/params';
import type { Field } from '../src/terrain';
import { bboxOf } from '../src/geo';

test('Einlege-Tour: ebener Boden, geschlossen, lässt sich senkrecht in den Schlitz stecken', async () => {
  const wasm = await Module(); wasm.setup();
  const n = 121, step = 1, z = Float32Array.from({ length: n * n }, (_, k) => 9 + 6 * Math.sin((k % n) / 9) * Math.cos(k / n / 11) + (k % 7) * 0.1), field: Field = { x0: -60, y0: -60, step, nx: n, ny: n, z, max: 16, minElev: 0, maxElev: 16 };
  const box = (x: number, y: number, s: number): Pt[] => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]], house = box(-6, 2, 5), wood = box(-50, -45, 60), road: Pt[] = [[-60, -10], [60, 12]];
  const feat = { areas: { building: [{ rings: [house], bbox: bboxOf(house), height: 40 }], forest: [{ rings: [wood], bbox: bboxOf(wood) }] }, lines: { road: [{ pts: road, width: 1.5, bbox: bboxOf(road) }] }, notes: [] };
  // Serpentinen, Rundweg, gleicher Hin- und Rückweg, Überschneidung, Verlauf über den Rand hinaus
  const zigzag: Pt[] = Array.from({ length: 14 }, (_, i): Pt => [-30 + i * 1.6, i % 2 ? 12 : -14]), loop: Pt[] = Array.from({ length: 41 }, (_, i): Pt => [15 + 14 * Math.cos(i / 20 * Math.PI), 5 + 14 * Math.sin(i / 20 * Math.PI)]);
  const out: Pt[] = [[-70, 4], [-3, 4], [70, 9]], shapes: [Shape, number, number][] = [['circle', 1, 1], ['rect', 2, 1], ['hex', 2, 2]];
  for (const [shape, cols, rows] of shapes) for (const trees of ['off', 'blobs'] as const) for (const fit of [0, 0.15]) {
    const base: Params = { ...mountainPreset(), shape, cols, rows, tileW: shape === 'circle' ? 100 : 50, tileH: 80, trees, mono: true, tourWidth: 1.6, tourFit: fit };
    const F = new Frame(base), seg = (q: Pt[]) => q.map(([x, y]) => F.toLonLat(x, y) as [number, number]);
    const p: Params = { ...base, layers: { ...base.layers, building: { ...base.layers.building, on: true }, road: { ...base.layers.road, on: true, relief: 0.3 } }, tours: [
      { name: 'Hin und zurück', color: '#d81b3f', on: true, segments: [seg([...out, ...out.map(([x, y]): Pt => [x, y + 0.4]).reverse()])] },
      { name: 'Runde', color: '#0000ff', on: true, segments: [seg(zigzag), seg(loop)] },
      { name: 'aus', color: '#0000ff', on: false, segments: [seg(loop)] }] };
    const seen = new Set<string>();
    for (const tile of layout(p).tiles) {
      const tag = `${shape} ${trees} ${fit} ${tile.name}`, bodies = new ModelBuilder(wasm, p, field, feat).build(tile, 'single');
      const solids = bodies.map((b) => { const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })); assert.equal(m.status(), 'NoError', tag); assert.equal(touchingEdges(b.pos, b.tri).length, 0, tag); return m; });
      assert.equal(bodies[0].id, 'model');
      assert.ok(solids[0].boundingBox().min[2] === 0 && solids[0].decompose().length === 1, `${tag}: Karte zerfällt`);
      bodies.slice(1).forEach((b, i) => {
        seen.add(b.id); const m = solids[i + 1], lo = m.boundingBox().min[2];
        let flat = 0; for (let k = 0; k < b.tri.length; k += 3) { const [q, r, s] = [0, 1, 2].map((j) => b.tri[k + j] * 3), P = b.pos; const nz = (P[r] - P[q]) * (P[s + 1] - P[q + 1]) - (P[r + 1] - P[q + 1]) * (P[s] - P[q]); if (nz < -1e-3) { assert.ok(Math.abs(P[q + 2] - lo) < 1e-3, `${tag}: Unterseite nicht eben`); flat -= nz / 2; } }
        assert.ok(flat > 4 && lo >= 0.99, `${tag}: Auflage ${flat}, Boden ${lo}`);
        // Von oben einsetzen: in keiner Höhe berührt das Teil die Karte
        for (const up of [0, 1, 5, 12]) { const hit = m.translate(0, 0, up).intersect(solids[0]).volume(); assert.ok(hit < (fit ? 1e-3 : 0.5), `${tag}: klemmt bei ${up} mm (${hit})`); }
        for (const o of solids.slice(i + 2)) assert.ok(m.intersect(o).volume() < 1e-3, `${tag}: Touren überlappen`);
      });
      solids.forEach((m) => m.delete());
    }
    assert.deepEqual([...seen].sort(), ['tour1', 'tour2']);
  }
});
