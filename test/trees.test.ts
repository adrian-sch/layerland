import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { bboxOf, layout, type Pt } from '../src/geo';
import { ModelBuilder } from '../src/model';
import { mountainPreset, type Params } from '../src/params';
import type { Field } from '../src/terrain';
import { rasterize, treeBumps, treeShape, treeStyle } from '../src/trees';

const base: Params = { ...mountainPreset(), cols: 2, rows: 1, tileW: 60, tileH: 60, trees: 'blobs' };
test('Baumart richtet sich nach dem Maßstab', () => {
  assert.equal(treeStyle({ ...base, trees: 'auto', groundWidth: 1200 }), 'blobs');
  assert.equal(treeStyle({ ...base, trees: 'auto', groundWidth: 12000 }), 'rough');
  assert.equal(treeStyle({ ...base, trees: 'off' }), null);
});
test('Bäume stehen nur im erlaubten Bereich und passen über Rastergrenzen', () => {
  const g = { x0: -20, y0: -20, step: 0.25, nx: 161, ny: 161 }, sq: Pt[] = [[-10, -10], [10, -10], [10, 10], [-10, 10]], s = treeShape(base, 'blobs');
  const m = rasterize([sq, [[-3, -3], [-3, 3], [3, 3], [3, -3]]], g);
  assert.ok(m[80 * 161 + 80] === 0 && m[80 * 161 + 100] === 1 && m[0] === 0);
  const { z, count } = treeBumps(s, g, m);
  assert.ok(count > 20);
  z.forEach((v, i) => { const x = -20 + (i % 161) * 0.25, y = -20 + Math.floor(i / 161) * 0.25; if (v) assert.ok(Math.max(Math.abs(x), Math.abs(y)) < 11.5); });
  const a = treeBumps(s, g, null).z, b = treeBumps(s, { ...g, x0: 0 }, null).z; // gleicher Ort, anderer Ausschnitt
  for (let j = 0; j < 161; j += 7) for (let i = 0; i < 80; i += 5) assert.ok(Math.abs(a[j * 161 + 80 + i] - b[j * 161 + i]) < 1e-5);
});
test('Wald mit Bäumen ist geschlossen, einfarbig und mehrfarbig gleich groß', async () => {
  const wasm = await Module(); wasm.setup();
  const n = 71, step = 2, z = Float32Array.from({ length: n * n }, (_, k) => 6 + 4 * Math.sin((k % n) / 5) * Math.cos(k / n / 6)), field: Field = { x0: -70, y0: -70, step, nx: n, ny: n, z, max: 10, minElev: 0, maxElev: 10 };
  const wood: Pt[] = [[-50, -25], [40, -28], [55, 20], [-45, 26]], road: Pt[] = [[-60, 0], [60, 5]];
  const feat = { areas: { forest: [{ rings: [wood], bbox: bboxOf(wood) }] }, lines: { road: [{ pts: road, width: 1.5, bbox: bboxOf(road) }] }, notes: [] };
  for (const trees of ['blobs', 'rough'] as const) for (const relief of [0.2, 0, -0.4]) {
    const L = { ...base.layers, forest: { ...base.layers.forest, relief }, road: { ...base.layers.road, on: true } }, p = { ...base, trees, layers: L }, tag = `${trees} ${relief}`;
    for (const tile of layout(p).tiles) {
      const vol = (mode: 'single' | 'color', q: Params = p) => new ModelBuilder(wasm, q, field, feat).build(tile, mode).reduce((sum, b) => {
        const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri }));
        assert.equal(m.status(), 'NoError', tag); const v = m.volume(); m.delete(); return sum + v;
      }, 0);
      const s = vol('single'), c = vol('color'), bare = vol('color', { ...p, trees: 'off' });
      assert.ok(Math.abs(s - c) < c * 1e-3, `${tag}: ${s} ${c}`);
      assert.ok(c > bare + 100, `${tag}: Bäume fehlen (${c} ${bare})`);
    }
  }
});
