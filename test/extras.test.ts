import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { archOpenings, buildDecks, type Span } from '../src/bridges';
import { fileStem } from '../src/export';
import { Frame, bboxOf, layout, stretch, type Pt, type Side } from '../src/geo';
import { addLandmarks, readGlb, toArea, type Model } from '../src/landmarks';
import { GROUPS, LAYERS } from '../src/layers';
import { ModelBuilder, touchingEdges } from '../src/model';
import { extract, type Area } from '../src/osm';
import { toTags } from '../src/overture';
import { cityPreset, type Params } from '../src/params';
import type { Field } from '../src/terrain';

const p: Params = { ...cityPreset(), cols: 1, rows: 1, tileW: 100, tileH: 100, groundWidth: 500, rotation: 0 }; // 1:5000
/** Tal in Nord-Süd-Richtung: oben 20 mm, Sohle 5 mm */
const n = 131, field: Field = { x0: -65, y0: -65, step: 1, nx: n, ny: n, z: Float32Array.from({ length: n * n }, (_, k) => 5 + 15 * Math.min(1, Math.max(0, (Math.abs((k % n) - 65) - 10) / 20))), max: 20, minElev: 0, maxElev: 100 };
const span = (pts: Pt[], layer = 'rail'): Span => ({ layer, pts, width: 0.8 });

test('Brücke spannt sich eben zwischen den Widerlagern, auch über mehrere Abschnitte', () => {
  const one = buildDecks(p, field, [span([[-35, 0], [35, 0]])]); assert.equal(one.length, 1); assert.ok(one[0].z.every((z) => Math.abs(z - 20) < 0.01));
  const two = buildDecks(p, field, [span([[-35, 0], [0, 0]]), span([[35, 0], [0.1, 0.1]])]); assert.equal(two.length, 2); assert.ok(two.every((d) => d.z.every((z) => Math.abs(z - 20) < 0.01)), 'Stoß über dem Tal bleibt oben');
  assert.ok(one[0].width >= 1.1, 'hohe Wand bekommt Breite');
  assert.equal(buildDecks(p, field, [span([[-50, 0], [-40, 0]])]).length, 0, 'ohne Tal keine Wand');
  assert.equal(buildDecks(p, field, [span([[-90, 0], [90, 0]])]).length, 0, 'beide Enden außerhalb: Höhe unbekannt');
});
test('Brückenkörper: geschlossen, trägt Straßen- und Bahnbrücke, eigene Strecke läuft obenauf', async () => {
  const wasm = await Module(); wasm.setup(); const F = new Frame(p), ll = (x: number, y: number) => F.toLonLat(x, y), q = { ...p, tours: [{ name: 'T', color: '#f00', on: true, segments: [[ll(-45, 0.2), ll(45, 0.2)]] }] };
  const rail: Pt[] = [[-49, 0], [49, 0]], house: Pt[] = [[2, -3], [8, -3], [8, 3], [2, 3]], feat = { areas: { building: [{ rings: [house], bbox: bboxOf(house), height: 15 }], water: [] }, lines: { rail: [{ pts: rail, width: 0.8, bbox: bboxOf(rail) }] }, notes: [], decks: buildDecks(p, field, [span([[-35, 0], [35, 0]]), span([[-35, -20], [35, 20]], 'road')]) };
  assert.equal(feat.decks.length, 2);
  for (const P of [p, q]) for (const mode of ['color', 'single'] as const) {
    const out = new ModelBuilder(wasm, P, field, feat).build(layout(P).tiles[0], mode); let sum = 0;
    for (const b of out) { const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })); assert.equal(m.status(), 'NoError'); assert.equal(touchingEdges(b.pos, b.tri).length, 0, b.id); sum += m.volume(); m.delete(); }
    assert.equal(new Set(out.map((b) => b.id)).size, out.length, 'jede Ebene nur einmal');
    const solid = new ModelBuilder(wasm, P, field, feat).build(layout(P).tiles[0], 'single')[0], m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: solid.pos, triVerts: solid.tri }));
    assert.ok(Math.abs(sum - m.volume()) < sum * 2e-3, `${mode}: ${sum} ${m.volume()}`); assert.ok(m.boundingBox().max[2] > 23.3, 'Fahrbahn über dem Tal'); m.delete();
  }
});
test('Unterbau der Brücken: jede Form geschlossen, Farbteile ergeben das ganze Modell, Bögen sind offen', async () => {
  const wasm = await Module(); wasm.setup(); const F = new Frame(p), tours = [{ name: 'T', color: '#f00', on: true, segments: [[F.toLonLat(-45, 0.2), F.toLonLat(45, 0.2)]] }], size: Record<string, number> = {};
  const river: Pt[] = [[3, -49], [3, 49]], house: Pt[] = [[-6, -3], [-3, -3], [-3, 3], [-6, 3]];
  for (const bridges of ['wall', 'wide', 'dam', 'arch'] as const) for (const T of [[], tours]) for (const mode of ['single', 'color'] as const) {
    const P: Params = { ...p, bridges, tours: T }, spans = [span([[-35, 0], [0, 0]]), span([[0, 0], [35, 0]]), span([[-35, 1.2], [35, 1.2]]), span([[-35, -20], [35, 20]], 'road')];
    const feat = { areas: { building: [{ rings: [house], bbox: bboxOf(house), height: 15 }] }, lines: { water: [{ pts: river, width: 3, bbox: bboxOf(river) }] }, notes: [], decks: buildDecks(P, field, spans) }, out = new ModelBuilder(wasm, P, field, feat).build(layout(P).tiles[0], mode); let sum = 0;
    for (const b of out) {
      const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })); assert.equal(m.status(), 'NoError'); assert.equal(touchingEdges(b.pos, b.tri).length, 0, `${bridges} ${b.id}`); sum += m.volume();
      if (b.id === 'base' || b.id === 'model') assert.equal(m.decompose().filter((q) => q.volume() > 0.5).length, 1, `${bridges}: nichts schwebt lose`);
      m.delete();
    }
    const key = bridges + T.length; if (mode === 'single') size[key] = sum; else assert.ok(Math.abs(sum - size[key]) < sum * 2e-3, `${key}: ${sum} ${size[key]}`);
  }
  assert.ok(size.arch0 < size.wall0 && size.wall0 < size.wide0 && size.wide0 < size.dam0, JSON.stringify(size));
  const arch: Params = { ...p, bridges: 'arch' }, o = archOpenings(arch, field, buildDecks(arch, field, [span([[-35, 0], [0, 0]]), span([[0, 0], [35, 0]]), span([[-35, 1.2], [35, 1.2]])]));
  assert.ok(o.length >= 4, `${o.length} Bögen`); assert.ok(o.every((a) => a.span <= 7 && a.left + a.right > 2.4), 'gemeinsame Öffnung für beide Gleise');
  assert.equal(new Set(o.map((a) => a.x.toFixed(1))).size, o.length, 'keine doppelten Bögen');
});
test('Brückengleis läuft unter Bögen nicht noch einmal durchs Tal, ein querendes Gleis schon', async () => {
  const wasm = await Module(); wasm.setup(); const arch: Params = { ...p, bridges: 'arch' }, o = archOpenings(arch, field, buildDecks(arch, field, [span([[-35, 0], [35, 0]])]));
  const track: Pt[] = [[-49, 0], [49, 0]], other: Pt[] = [[o[2].x, -49], [o[2].x, 49]], low = (lines: Pt[][]) => {
    const b = new ModelBuilder(wasm, arch, field, { areas: {}, lines: { rail: lines.map((pts) => ({ pts, width: 0.8, bbox: bboxOf(pts) })) }, notes: [], decks: buildDecks(arch, field, [span([[-35, 0], [35, 0]])]) }).build(layout(arch).tiles[0], 'color').find((q) => q.id === 'rail')!;
const solid = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })), box = wasm.Manifold.cube([0.6, 0.6, 14], true).translate(o[2].x, 0, 7), v = solid.intersect(box).volume(); solid.delete(); return v; // Taldurchgang unter dem Bogen
  };
  assert.ok(low([track]) < 1e-6); assert.ok(low([track, other]) > 0);
});
test('Menü: jede Ebene steht genau einmal in einer Gruppe', () => { assert.deepEqual(GROUPS.flatMap((g) => g.ids).sort(), LAYERS.map((l) => l.id).sort()); });
test('Brücken aus Kartendaten: Overture liefert nur die Fahrbahn, OpenStreetMap die ganze Straße', () => {
  const t = toTags('infrastructure', { subtype: 'bridge', class: 'bridge', source_tags: '{"railway":"rail","height":"107"}' }, 2)!; assert.deepEqual(t, { bridge: 'only', railway: 'rail' });
  assert.equal(toTags('infrastructure', { subtype: 'bridge', class: 'bridge_support', source_tags: '{}' }, 2), null); assert.equal(toTags('infrastructure', { subtype: 'transportation', class: 'street_lamp' }, 1), null);
  assert.deepEqual(toTags('infrastructure', { subtype: 'airport', class: 'runway', width: 60 }, 2), { aeroway: 'runway', width: '60' });
  const F = new Frame(p), line = [[F.toLonLat(-10, 0), F.toLonLat(10, 0)]], el = (tags: Record<string, string>, id: number) => ({ type: 'way' as const, id, tags, lines: line });
  const f = extract(p, [el(t, 1), el({ highway: 'primary', bridge: 'yes' }, 2), el({ highway: 'raceway' }, 3)]);
  assert.equal(f.spans!.length, 2); assert.equal(f.lines.rail.length, 0); assert.equal(f.lines.road.length, 1); assert.equal(f.lines.raceway.length, 1);
  assert.equal(extract({ ...p, bridges: 'flat' }, [el(t, 1)]).spans!.length, 0);
});

/** Quader b × t × h Meter als GLB, y zeigt nach oben; mit verschobenem und skaliertem Knoten */
function glb(b: number, t: number, h: number): ArrayBuffer {
  const v = new Float32Array([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [(i & 1 ? b : -b) / 4, i & 4 ? h / 2 : 0, (i & 2 ? t : -t) / 4])), ix = new Uint16Array([0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3]);
  const json = JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [0] }], nodes: [{ children: [1], scale: [2, 2, 2] }, { mesh: 0, translation: [0, 0, -5] }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }], accessors: [{ bufferView: 0, componentType: 5126, count: 8, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 36, type: 'SCALAR' }], bufferViews: [{ buffer: 0, byteLength: 96 }, { buffer: 0, byteOffset: 96, byteLength: 72 }], buffers: [{ byteLength: 168 }] });
  const J = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4)), out = new Uint8Array(28 + J.length + 168), d = new DataView(out.buffer);
  [0x46546c67, 2, out.length, J.length, 0x4e4f534a].forEach((x, i) => d.setUint32(i * 4, x, true)); out.set(J, 20); d.setUint32(20 + J.length, 168, true); d.setUint32(24 + J.length, 0x004e4942, true); out.set(new Uint8Array(v.buffer), 28 + J.length); out.set(new Uint8Array(ix.buffer), 124 + J.length); return out.buffer;
}
test('Wahrzeichen: Datei lesen, Lage und Größe stimmen, ersetzt den Kasten der Karte, geschlossen', async () => {
  const tri = readGlb(glb(40, 20, 60)), x = tri.filter((_, i) => i % 3 === 0), y = tri.filter((_, i) => i % 3 === 1), z = tri.filter((_, i) => i % 3 === 2);
  assert.deepEqual([Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y), Math.max(...z)].map((v) => v + 0), [-20, 20, 0, 20, 60]); // Knoten 10 m nach Norden (−z)
  assert.throws(() => readGlb(new ArrayBuffer(40)));
  const m: Model = { id: 9999, title: 'Turm', lat: p.lat, lon: p.lon, license: 0, tri }, flat = toArea(p, m)!, b = flat.bbox;
  assert.ok(Math.abs(b.x1 - b.x0 - 8) < 0.25 && Math.abs(b.y0) < 0.15 && Math.abs(b.y1 - 4) < 0.15, JSON.stringify(b));
  const turned = toArea({ ...p, rotation: 90 }, m)!.bbox; assert.ok(Math.abs(turned.y1 - turned.y0 - 8) < 0.25, 'dreht mit der Karte');
  const box = (r: Pt[], height: number): Area => ({ rings: [r], bbox: bboxOf(r), height }), old = box([[-3, 0.5], [3, 0.5], [3, 3], [-3, 3]], 20), far = box([[10, 0], [14, 0], [14, 4], [10, 4]], 20);
  const { areas, used } = addLandmarks(p, [old, far], [m]); assert.equal(used.length, 1); assert.ok(!areas.includes(old) && areas.includes(far));
  const many = Array.from({ length: 30 }, (_, i) => box([[-3 + i * 0.1, 0.5], [-2 + i * 0.1, 0.5], [-2 + i * 0.1, 3], [-3 + i * 0.1, 3]], 58)); assert.equal(addLandmarks(p, many, [m]).used.length, 0, 'reichere Kartendaten gewinnen');
  const off = addLandmarks(p, [box([[-3, 1.5], [5, 1.5], [5, 5.5], [-3, 5.5]], 58)], [m]).areas; assert.equal(off.length, 1); assert.ok(Math.abs(off[0].bbox.x0 + 3) < 0.3 && Math.abs(off[0].bbox.y0 - 1.5) < 0.3, 'rückt an den Standort der Karte');
  const wasm = await Module(); wasm.setup();
  for (const fine of ['warn', 'thicken'] as const) for (const mode of ['color', 'single'] as const) {
    const q = { ...p, fine }, a = addLandmarks(q, [old, far], [m]).areas, out = new ModelBuilder(wasm, q, field, { areas: { building: a }, lines: {}, notes: [] }).build(layout(q).tiles[0], mode);
    for (const o of out) { const s = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: o.pos, triVerts: o.tri })); assert.equal(s.status(), 'NoError'); assert.equal(touchingEdges(o.pos, o.tri).length, 0); if (o.id !== 'base') assert.ok(Math.abs(s.boundingBox().max[2] - (3 + 5 + 12)) < 0.1 || s.boundingBox().max[2] > 20, String(s.boundingBox().max[2])); s.delete(); }
  }
});
test('Kachel an einer Seite ziehen: Maßstab und Gegenseite bleiben, nur ein Maß ändert sich', () => {
  for (const side of ['n', 'e', 's', 'w'] as Side[]) {
    const a: Params = { ...p, cols: 3, rows: 2, tileH: 80, rotation: 30 }, c = stretch(a, side, 137.4)!, b = { ...a, ...c }, F = new Frame(a), G = new Frame(b), across = side === 'e' || side === 'w';
    assert.equal(b.tileW, across ? 137 : a.tileW); assert.equal(b.tileH, across ? a.tileH : 137); assert.ok(Math.abs(F.n - G.n) < 1e-6 * F.n);
    const edge = (q: Params, f: Frame) => { const l = layout(q), [x, y] = { e: [-l.width / 2, 0], w: [l.width / 2, 0], n: [0, -l.height / 2], s: [0, l.height / 2] }[side]; return f.toLonLat(x, y); };
    const u = F.toModel(...edge(a, F)), v = F.toModel(...edge(b, G)); assert.ok(Math.hypot(u[0] - v[0], u[1] - v[1]) < 0.05, side);
  }
  assert.equal(stretch({ ...p, shape: 'hex' }, 'e', 100), null); assert.equal(stretch(p, 'e', 5), null); assert.equal(stretch({ ...p, groundWidth: 2000 }, 'e', 5)!.tileW, 20);
});
test('Doppelt erfasster Kasten in einer Turmspitze entfällt', () => {
  const F = new Frame(p), sq = (r: number) => [[...([[-r, -r], [r, -r], [r, r], [-r, r], [-r, -r]] as Pt[]).map(([x, y]) => F.toLonLat(x, y))]], el = (tags: Record<string, string>, r: number, id: number) => ({ type: 'way' as const, id, tags, polygons: [sq(r)] });
  const spire = el({ 'building:part': 'yes', height: '157.4', 'roof:shape': 'pyramidal', 'roof:height': '61' }, 3, 1), f = (h: string) => extract(p, [spire, el({ building: 'yes', height: h }, 2.8, 2)]).areas.building.length;
  assert.equal(f('157'), 1); assert.equal(f('200'), 2);
});

test('Dateiname aus dem Projekttitel: ohne Umlaute, Akzente und Sonderzeichen, leer wird karte', () => {
  assert.equal(fileStem('  Unser Zuhause: Köln/Süd! '), 'unser-zuhause-koeln-sued'); assert.equal(fileStem('Côte d’Azur'), 'cote-d-azur');
  for (const t of ['', '  ', '../..', '東京']) assert.equal(fileStem(t), 'karte');
});
