import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { cutOf, cutRings, cutTiles, findIsland, rebase, type Waters } from '../src/cut';
import { Frame, bboxOf, fitTo, layout, signedArea, type Pt } from '../src/geo';
import { ModelBuilder, touchingEdges } from '../src/model';
import { mountainPreset, type Cut, type Params } from '../src/params';
import type { Field } from '../src/terrain';

const blob = (cx: number, cy: number, r: number, n = 90): Pt[] => Array.from({ length: n + 1 }, (_, i): Pt => { const a = (2 * Math.PI * (i % n)) / n, q = r * (1 + 0.18 * Math.sin(3 * a) + 0.1 * Math.cos(7 * a)); return [cx + q * Math.cos(a), cy + q * Math.sin(a)]; });
const base = (o: Partial<Params> = {}): Params => ({ ...mountainPreset(), cols: 3, rows: 2, tileW: 60, tileH: 60, ...o });
const sum = (r: Pt[][]) => r.reduce((s, q) => s + signedArea(q), 0);
const field = (): Field => { const n = 201, z = Float32Array.from({ length: n * n }, (_, k) => 8 + 5 * Math.sin((k % n) / 9) * Math.cos(k / n / 11)); return { x0: -100, y0: -100, step: 1, nx: n, ny: n, z, max: 13, minElev: 0, maxElev: 13 }; };
/** Meer rundum mit einer großen und einer kleinen Insel; Angaben in Modell-mm */
const sea = (p: Params, ...holes: Pt[][]): Waters => { const F = new Frame(p), g = (r: Pt[]) => r.map(([x, y]) => F.toLonLat(x, y)); return { ocean: [[g([[-500, -500], [500, -500], [500, 500], [-500, 500], [-500, -500]]), ...holes.map((h) => g([...h].reverse()))]], lake: [], river: [] }; };

test('Zuschnitt: Oval, Insel und Zeichnung ergeben über mehrere Kacheln geschlossene Körper', async () => {
  const wasm = await Module(); wasm.setup();
  const wood = blob(10, 0, 30).slice(0, -1), road: Pt[] = [[-90, -5], [90, 14]], feat = { areas: { forest: [{ rings: [wood], bbox: bboxOf(wood) }] }, lines: { road: [{ pts: road, width: 1.5, bbox: bboxOf(road) }] }, notes: [] };
  for (const cut of ['oval', 'island', 'free'] as Cut[]) for (const mono of [false, true]) {
    const p0 = base({ cut, mono, trees: 'blobs', tourWidth: 1.6 }), F = new Frame(p0), ll = (r: Pt[]) => r.map(([x, y]) => F.toLonLat(x, y) as [number, number]);
    const p: Params = { ...p0, cutRing: ll(blob(-8, 3, 44)).slice(0, -1), layers: { ...p0.layers, road: { ...p0.layers.road, on: true, relief: 0.3 } }, tours: [{ name: 'Weg', color: '#d81b3f', on: true, segments: [ll([[-80, 20], [0, 6], [80, -20]])] }] };
    const rings = cutRings(wasm, p, sea(p, blob(4, -2, 46), blob(75, 45, 6)))!, tiles = cutTiles(wasm, p, rings), f = field(); rebase(f, rings, 1);
    assert.ok(tiles.length > 1 && tiles.length <= 6, cut);
    // Kacheln decken den Umriss bis auf die Fugen
    const got = tiles.reduce((s, t) => s + sum(t.rings!), 0), all = sum(rings); assert.ok(got <= all + 0.01 && got > all - 425 * p.gap - 1, `${cut}: ${got} ${all}`);
    for (const mode of ['single', 'color'] as const) { if (mono && mode === 'color') continue; const b = new ModelBuilder(wasm, p, f, feat);
      for (const t of tiles) for (const q of b.build(t, mode)) {
        const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: q.pos, triVerts: q.tri })), bb = m.boundingBox(); assert.equal(m.status(), 'NoError', `${cut} ${mode} ${t.name} ${q.id}`); assert.equal(touchingEdges(q.pos, q.tri).length, 0);
        assert.ok(bb.min[0] + t.cx > t.bbox.x0 - 0.05 && bb.max[0] + t.cx < t.bbox.x1 + 0.05 && bb.min[1] + t.cy > t.bbox.y0 - 0.05 && bb.max[1] + t.cy < t.bbox.y1 + 0.05, `${cut} ${t.name} ${q.id} ragt über den Umriss`); m.delete();
      } }
  }
});

test('Insel: Nebeninseln nach Wunsch, Meerstreifen, Inseln im See, Festlandküste, klare Meldung ohne Wasser', async () => {
  const wasm = await Module(); wasm.setup(); const p = base({ cut: 'island' }), big = blob(0, 0, 40), small = blob(75, 45, 6), w = sea(p, big, small), size = (q: Params, x: Waters) => sum(cutRings(wasm, q, x)!);
  const one = size(p, w), both = size({ ...p, cutOne: false }, w); assert.ok(Math.abs(one - signedArea(big.slice(0, -1))) < 15, String(one)); assert.ok(both - one > 90 && both - one < 130);
  assert.ok(size({ ...p, cutMargin: 5 }, w) > one + 1000);
  const lake: Waters = { ocean: [], lake: [w.ocean[0].slice(0, 2)], river: [] }; assert.ok(Math.abs(size(p, lake) - one) < 1);
  const F = new Frame(p), half: Pt[][] = [([[-200, -200], [10, -200], [10, 200], [-200, 200], [-200, -200]] as Pt[]).map(([x, y]) => F.toLonLat(x, y))]; assert.ok(Math.abs(size(p, { ocean: [half], lake: [], river: [] }) - 80 * 120) < 10);
  // Damm zum Festland: Insel ohne Damm, die schmale Landzunge auf der anderen Seite bleibt
  const q = base({ cut: 'island', groundWidth: 9000 }), G = new Frame(q), g = (r: Pt[]) => r.map(([x, y]) => G.toLonLat(x, y)), m = 1000 / G.n, dam = 40 * m, isle: Pt[] = [[70, dam], [90, dam], [90, 500], [500, 500], [500, -500], [90, -500], [90, -dam], [30, -dam], [30, -45], [-30, -45], [-30, -dam], [-60, -dam], [-60, dam], [-30, dam], [-30, 45], [30, 45], [30, dam], [70, dam]];
  const joined: Waters = { ocean: [[g([[-600, -600], [600, -600], [600, 600], [-600, 600], [-600, -600]]), g([...isle].reverse())]], lake: [], river: [] }, r = cutRings(wasm, { ...q, tileH: 60 }, joined)!, bb = bboxOf(r.flat());
  assert.ok(bb.x1 < 33 && bb.x0 < -30, JSON.stringify(bb));
  assert.throws(() => cutRings(wasm, p, { ocean: [], lake: [], river: [] }), /keine Insel/);
  assert.throws(() => cutRings(wasm, { ...p, cut: 'free', cutRing: [[1, 1], [1.1, 1], [1, 1.1]] }, null), /außerhalb/);
  assert.equal(cutOf({ ...p, cut: 'oval', shape: 'hex' }), 'none'); assert.equal(cutOf({ ...p, cut: 'free' }), 'none');
});

test('Kachelreste: ein schmaler Zipfel jenseits der Fuge kommt an die Nachbarkachel', async () => {
  const wasm = await Module(); wasm.setup(); const p = base({ cols: 2, rows: 1 });
  const cut: Pt[][] = [[[-50, -20], [2, -20], [2, 20], [-50, 20]]], t = cutTiles(wasm, p, cut); assert.equal(t.length, 1); assert.equal(t[0].name, 'A1'); assert.ok(Math.abs(t[0].bbox.x1 - 2) < 1e-3); assert.equal(t[0].rings!.length, 1); assert.ok(Math.abs(sum(t[0].rings!) - 52 * 40) < 0.1);
  assert.equal(cutTiles(wasm, p, null).length, 2);
});

test('Rahmen an Umriss: alles liegt darin, auch gedreht; Inselsuche wächst bis zum Wasser', async () => {
  const wasm = await Module(); wasm.setup();
  for (const shape of ['rect', 'hex', 'circle'] as const) for (const rotation of [0, 35]) {
    const p = base({ shape, rotation, cols: 3, rows: 3 }), F = new Frame(p), ring = blob(300, -150, 90).map(([x, y]) => F.toLonLat(x * 1.6, y)), q = { ...p, ...fitTo(p, [ring]) }, G = new Frame(q), L = layout(q), b = bboxOf(ring.map(([x, y]) => G.toModel(x, y)));
    assert.ok(b.x0 > -L.width / 2 && b.x1 < L.width / 2 && b.y0 > -L.height / 2 && b.y1 < L.height / 2, `${shape} ${rotation}`); assert.ok(Math.max((b.x1 - b.x0) / L.width, (b.y1 - b.y0) / L.height) > 0.9);
  }
  const p = base({ groundWidth: 90000, lat: 0, lon: 0 }), w = sea(p, blob(0, 0, 40)), hit = (await findIsland(wasm, 0, 0, async () => w, () => {}))!, F = new Frame(p), b = bboxOf(hit.flat().map(([x, y]) => F.toModel(x, y))), e = bboxOf(blob(0, 0, 40));
  assert.ok(Math.abs(b.x0 - e.x0) < 1 && Math.abs(b.y1 - e.y1) < 1); assert.equal(await findIsland(wasm, 0, 0, async () => ({ ocean: [], lake: [], river: [] }), () => {}), null);
});
