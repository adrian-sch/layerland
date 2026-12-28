import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { passages, type Deck } from '../src/bridges';
import { Frame, bboxOf, layout, signedArea, type Pt } from '../src/geo';
import { houseAt, placeMarks, symbolRings, SYMBOLS, type Marker, type SymbolId } from '../src/markers';
import { ModelBuilder, touchingEdges } from '../src/model';
import { extract, type Area } from '../src/osm';
import { cityPreset, type Params } from '../src/params';
import type { Field } from '../src/terrain';

const p: Params = { ...cityPreset(), cols: 2, rows: 1, tileW: 50, tileH: 60, groundWidth: 300, rotation: 20 }, F = new Frame(p);
const n = 121, field: Field = { x0: -60, y0: -60, step: 1, nx: n, ny: n, z: Float32Array.from({ length: n * n }, (_, k) => 4 + (k % n) * 0.05 + 2 * Math.sin(k / n / 9)), max: 14, minElev: 0, maxElev: 40 };
const box = (x: number, y: number, w: number, h = w, height = 12, whole?: object): Area => { const r: Pt[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; return { rings: [r], bbox: bboxOf(r), height, ...(whole && { whole }) }; };
const key = {}, houses = [box(-30, 0, 6, 6), box(-24, 0, 6, 6), box(10, -10, 8, 8, 10, key), box(18, -10, 3, 8, 25, key), box(-3, 12, 7, 5), box(30, 15, 5)];
const mark = (x: number, y: number, c: Partial<Marker>): Marker => { const [lon, lat] = F.toLonLat(x, y); return { name: 'M', lat, lon, kind: 'symbol', symbol: 'heart', size: 9, height: 3, color: '#ff0000', on: true, ...c }; };

test('Symbole: Größe stimmt, außen gegen den Uhrzeigersinn, Nadel steht mit der Spitze auf dem Ort', () => {
  for (const id of Object.keys(SYMBOLS) as SymbolId[]) { const r = symbolRings(id, 10, [5, 5]), b = bboxOf(r.flat()); assert.ok(Math.abs(Math.max(b.x1 - b.x0, b.y1 - b.y0) - 10) < 1e-6, id); assert.ok(signedArea(r[0]) > 0, id); }
  const b = bboxOf(symbolRings('pin', 10, [5, 5])[0]); assert.ok(Math.abs(b.y0 - 5) < 1e-6 && Math.abs(b.x0 + b.x1 - 10) < 1e-6);
});
test('Haus finden: alle Teile, keine Nachbarn, knapp daneben zählt noch', () => {
  assert.deepEqual([...houseAt(p, houses, [12, -5])], [houses[2], houses[3]]); assert.deepEqual([...houseAt(p, houses, [-27, 3])], [houses[0]]);
  assert.deepEqual([...houseAt(p, houses, [-3.5, 14])], [houses[4]]); assert.equal(houseAt(p, houses, [-45, -25]).size, 0);
  const m = placeMarks({ ...p, markers: [mark(-27, 3, { kind: 'swap' }), mark(-45, -25, { kind: 'house' }), mark(12, -5, { kind: 'house' }), mark(0, 0, { on: false })] }, houses);
  assert.equal(m.building!.length, 5); assert.equal(m.notes.length, 1); assert.deepEqual(m.marks.map((q) => q.id), ['mark1', 'mark3']);
});
test('Gebäudeteile aus der Karte wissen, zu welchem Haus sie gehören', () => {
  const ring = (x: number, y: number, w: number, h: number) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]].map(([a, b]) => { const [lon, lat] = F.toLonLat(a, b); return { lon, lat }; });
  const f = extract(p, [{ type: 'way', id: 1, tags: { building: 'yes' }, geometry: ring(0, 0, 10, 10) }, { type: 'way', id: 2, tags: { 'building:part': 'yes', height: '20' }, geometry: ring(0, 0, 5, 10) }, { type: 'way', id: 3, tags: { 'building:part': 'yes', height: '9' }, geometry: ring(5, 0, 5, 10) }] as never);
  assert.equal(f.areas.building.length, 2); assert.equal(houseAt(p, f.areas.building, [2, 2]).size, 2);
});
for (const mono of [false, true]) test(mono ? 'Einfarbig: Markierungen sind eigene Teile und lassen sich senkrecht einstecken' : 'Farbig: Markierungen sind geschlossene eigene Körper, zusammen das ganze Modell', async () => {
  const wasm = await Module(); wasm.setup(); const tour = { name: 'T', color: '#0f0', on: true, segments: [[F.toLonLat(-48, -20), F.toLonLat(48, 14)]] as [number, number][][] };
  const P: Params = { ...p, mono, tours: [tour], tourWidth: 1.6, trees: 'blobs', markers: [mark(-27, 3, { kind: 'swap', symbol: 'star' }), mark(12, -5, { kind: 'house' }), mark(0, 0, { size: 12 }), mark(3, -2, { symbol: 'pin' }), mark(-38, -20, { symbol: 'flag' })] };
  const m = placeMarks(P, houses), wood = box(-50, -30, 100, 25), feat = { areas: { building: m.building!, forest: [{ rings: wood.rings, bbox: wood.bbox }] }, lines: {}, notes: [], marks: m.marks }, seen = new Set<string>();
  const solid = (b: { id: string; pos: Float32Array; tri: Uint32Array }) => { const s = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })); assert.equal(s.status(), 'NoError', b.id); assert.equal(touchingEdges(b.pos, b.tri).length, 0, b.id); return s; };
  for (const tile of layout(P).tiles) {
    const b = new ModelBuilder(wasm, P, field, feat), single = b.build(tile, 'single'), s = single.map(solid); single.forEach((q) => seen.add(q.id));
    if (!mono) {
      assert.equal(single.length, 1); const parts = b.build(tile, 'color'); parts.forEach((q) => seen.add(q.id)); const v = parts.map(solid), sum = v.reduce((a, q) => a + q.volume(), 0);
      assert.ok(Math.abs(sum - s[0].volume()) < sum * 3e-3, `${sum} ${s[0].volume()}`); v.forEach((q) => q.delete());
    } else single.forEach((q, i) => {
      if (!i) { assert.equal(s[0].decompose().filter((c) => c.volume() > 0.5).length, 1, 'Karte bleibt ein Stück'); return; }
      const lo = s[i].boundingBox().min[2]; assert.ok(lo >= 0.99, q.id); if (q.id.startsWith('mark')) assert.ok(keepFlat(q, lo) > 3, `${q.id}: ebene Unterseite`);
      for (const up of [0, 1, 6]) assert.ok(s[i].translate(0, 0, up).intersect(s[0]).volume() < 1e-3, `${q.id} klemmt bei ${up}`);
      for (const o of s.slice(i + 1)) assert.ok(s[i].intersect(o).volume() < 1e-3, `${q.id} überlappt`);
    });
    s.forEach((q) => q.delete());
  }
  for (const id of ['mark1', 'mark2', 'mark3', 'mark4', 'mark5']) assert.ok(seen.has(id), id);
});
const keepFlat = (b: { pos: Float32Array; tri: Uint32Array }, lo: number) => { let a = 0; for (let k = 0; k < b.tri.length; k += 3) { const [q, r, s] = [0, 1, 2].map((j) => b.tri[k + j] * 3), P = b.pos; if ([q, r, s].every((j) => Math.abs(P[j + 2] - lo) < 1e-3)) a -= ((P[r] - P[q]) * (P[s + 1] - P[q + 1]) - (P[r + 1] - P[q + 1]) * (P[s] - P[q])) / 2; } return a; };

test('Durchfahrten: nur wo etwas quert und genug Platz ist, tiefere Brücke bleibt stehen', async () => {
  const flat: Field = { ...field, z: new Float32Array(n * n).fill(2), max: 2 }, P: Params = { ...p, cols: 1, tileW: 100, rotation: 0 }, wasm = await Module(); wasm.setup();
  const deck = (pts: Pt[], z: number, layer = 'rail'): Deck => ({ layer, pts, z: pts.map(() => z), width: 2, bbox: bboxOf(pts) }), line = (pts: Pt[]) => ({ pts, width: 2, bbox: bboxOf(pts) });
  const lines = { road: [line([[-10, -28], [-10, 28]]), line([[-40, 0.2], [40, 0.2]])] }, high = deck([[-30, 0], [30, 0]], 6), low = deck([[12, -20], [12, 20]], 3.4, 'road');
  assert.equal(passages(P, flat, [deck([[-30, 0], [30, 0]], 3)], { lines, areas: {} }).length, 0, 'zu niedrig');
  const o = passages(P, flat, [high, low], { lines, areas: {} }); assert.deepEqual(o.map((q) => Math.round(q.x)), [-10, 12]); assert.deepEqual(o[1].under, [low]); assert.ok(o.every((q) => q.span > 2 && q.span < 4));
  for (const bridges of ['wall', 'wide', 'dam'] as const) {
    const decks = [high, low].map((d) => ({ ...d, ...(bridges === 'wide' && { ledge: 0.8 }), ...(bridges === 'dam' && { slope: 0.2 }) })), feat = { areas: {}, lines, notes: [], decks }, b = new ModelBuilder(wasm, { ...P, bridges }, flat, feat);
    const solid = (q: { id: string; pos: Float32Array; tri: Uint32Array }) => { const s = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: q.pos, triVerts: q.tri })); assert.equal(s.status(), 'NoError'); assert.equal(touchingEdges(q.pos, q.tri).length, 0); return s; };
    const m = solid(b.build(layout(P).tiles[0], 'single')[0]), at = (x: number, z: number) => m.intersect(wasm.Manifold.cube([0.4, 1, 0.3], true).translate(x, 0, P.base + z)).volume() / 0.12;
    assert.ok(at(-10, 3.6) < 0.01, `${bridges}: Durchfahrt offen`); assert.ok(at(-10, 5.7) > 0.99, 'Decke steht'); assert.ok(at(12, 3) > 0.99, 'tiefere Brücke steht'); assert.ok(at(12, 4.6) < 0.01, 'darüber frei'); assert.ok(at(0, 4) > 0.99, 'dazwischen massiv');
    const parts = b.build(layout(P).tiles[0], 'color').map(solid), sum = parts.reduce((a, q) => a + q.volume(), 0); assert.ok(Math.abs(sum - m.volume()) < sum * 2e-3, `${bridges}: ${sum} ${m.volume()}`);
  }
});
