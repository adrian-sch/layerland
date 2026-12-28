import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Module from 'manifold-3d';
import * as opentype from 'opentype.js';
import { cutRings, cutTiles } from '../src/cut';
import { ModelBuilder } from '../src/model';
import { mountainPreset, type Cut, type Shape } from '../src/params';
import { outerSize } from '../src/plinth';
import type { Field } from '../src/terrain';

const { parse } = (opentype as unknown as { default?: typeof opentype }).default ?? opentype; // in Node CommonJS
export const checkPlinth = (shape: Shape, cut: Cut = 'none') => test(`Sockel ${cut === 'none' ? shape : cut}: alle Varianten sind geschlossen, Schrift bleibt auf dem Sockel`, async () => {
  const wasm = await Module(); wasm.setup();
  const fonts = ['modern', 'schmal', 'klassisch'].map((n) => { const b = readFileSync(`src/fonts/${n}.ttf`); return parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer); });
  const field: Field = { x0: -400, y0: -400, step: 400, nx: 3, ny: 3, z: new Float32Array(9).fill(5), max: 5, minElev: 0, maxElev: 5 };
  let k = 0;
  for (const plinth of ['rim', 'flush'] as const) for (const plinthStyle of ['raised', 'engraved', 'inlay'] as const) for (const plinthPlace of ['below', 'beside', 'opposite'] as const) {
    const p = { ...mountainPreset(), shape, cut, plinth, plinthStyle, plinthPlace, cols: 1, rows: 1, tileW: k % 2 ? 80 : 200, tileH: 120, plinthHeight: plinth === 'rim' ? 5 : 14, plinthTitle: 'Ägypten & Côte d’Ör gÄg', plinthSide: (['s', 'e', 'n', 'w'] as const)[k % 4] };
    const tag = [shape, plinth, plinthStyle, plinthPlace, p.plinthSide].join(' '), b = new ModelBuilder(wasm, p, field, { areas: {}, lines: {}, notes: [] }, fonts[k++ % 3]), tile = cutTiles(wasm, p, cutRings(wasm, p, null))[0];
    const vol = (q: { pos: Float32Array; tri: Uint32Array }) => { let v = 0; const e = new Map<number, number>(), ids = new Map<string, number>(), id = Array.from({ length: q.pos.length / 3 }, (_, i) => { const c = q.pos.subarray(i * 3, i * 3 + 3).join(); return ids.get(c) ?? ids.set(c, ids.size).get(c)!; }), N = id.length, key = (i: number) => id[i]; for (let i = 0; i < q.tri.length; i += 3) { const [a, c, d] = [0, 1, 2].map((j) => q.tri[i + j] * 3), P = q.pos; v += P[a] * (P[c + 1] * P[d + 2] - P[c + 2] * P[d + 1]) - P[a + 1] * (P[c] * P[d + 2] - P[c + 2] * P[d]) + P[a + 2] * (P[c] * P[d + 1] - P[c + 1] * P[d]); for (let j = 0; j < 3; j++) { const s = key(q.tri[i + j]), t = key(q.tri[i + ((j + 1) % 3)]); if (s !== t) { e.set(s * N + t, (e.get(s * N + t) ?? 0) + 1); e.set(t * N + s, (e.get(t * N + s) ?? 0) - 1); } } } assert.ok([...e.values()].every((x) => x === 0), tag + ': offen'); return v / 6; };
    const one = b.build(tile, 'single'), many = b.build(tile, 'color'), V = one.map(vol)[0], C = many.map(vol).reduce((a, c) => a + c);
    assert.equal(b.plinthInfo!.missing.length, 0); assert.ok(b.plinthInfo!.cap > 1.2, tag + b.plinthInfo!.cap);
    assert.deepEqual(many.map((m) => m.id), plinthStyle === 'engraved' ? ['base', 'plinth'] : ['base', 'plinth', 'plinthText'], tag);
    // Bei zweifarbiger Einlage fehlt im einfarbigen Druck genau die Schrift
    const text = many[2] ? vol(many[2]) : 0;
    assert.ok(Math.abs(V + (plinthStyle === 'inlay' ? text : 0) - C) < V * 1e-4 + 0.5, `${tag}: ${V} ${C} ${text}`);
    const [w, h] = outerSize(p), extra = plinth === 'flush' && plinthStyle === 'raised' ? p.plinthDepth * 1.2 : 0, xs = one[0].pos.filter((_, i) => i % 3 === 0), ys = one[0].pos.filter((_, i) => i % 3 === 1);
    assert.ok(Math.max(...xs) <= w / 2 + extra + 0.02 && Math.max(...ys) <= h / 2 + extra + 0.02 && Math.min(...ys) >= -h / 2 - extra - 0.02, `${tag}: ragt heraus`);
  }
});
