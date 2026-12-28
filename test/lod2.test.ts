import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import Module from 'manifold-3d';
import { Frame, layout, type Pt } from '../src/geo';
import { applyLod2, fromUtm, houseAreas, LANDS, lod2Tiles, mergeHouses, reader, toUtm } from '../src/lod2';
import { ModelBuilder, touchingEdges } from '../src/model';
import type { Area } from '../src/osm';
import { cityPreset, type Params } from '../src/params';
import { buildField } from '../src/terrain';

const [E, N] = toUtm(7.475, 51.3594), X = Math.round(E), Y = Math.round(N);
const poly = (pts: number[][]) => `<gml:Polygon gml:id="a"><gml:exterior><gml:LinearRing>\n<gml:posList srsDimension="3">${[...pts, pts[0]].map(([x, y, z]) => `${X + x} ${Y + y} ${z}`).join(' ')}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`;
const surf = (k: string, pts: number[][]) => `<bldg:boundedBy><bldg:${k} gml:id="b">${poly(pts)}</bldg:${k}></bldg:boundedBy>`;
/** Satteldachhaus 10 × 8 m, Traufe 6 m, First 10 m über Grund, Boden auf 110 m */
const gable = (x: number) => surf('GroundSurface', [[x, 0, 110], [x, 8, 110], [x + 10, 8, 110], [x + 10, 0, 110]]) + surf('WallSurface', [[x, 0, 110], [x + 10, 0, 110], [x + 10, 0, 116], [x, 0, 116]])
  + surf('RoofSurface', [[x, 0, 116], [x + 10, 0, 116], [x + 10, 4, 120], [x, 4, 120]]) + surf('RoofSurface', [[x, 4, 120], [x + 10, 4, 120], [x + 10, 8, 116], [x, 8, 116]]);
const gml = `<core:CityModel><core:cityObjectMember><bldg:Building gml:id="x">${gable(0)}</bldg:Building></core:cityObjectMember>
<core:cityObjectMember><bldg:Building gml:id="y"><bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="p">${gable(10)}</bldg:BuildingPart></bldg:consistsOfBuildingPart><bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="q">${gable(20)}</bldg:BuildingPart></bldg:consistsOfBuildingPart></bldg:Building></core:cityObjectMember></core:CityModel>`;
const read = (n: number) => { const r = reader(); for (let i = 0; i < gml.length; i += n) r.push(gml.slice(i, i + n)); return r.end(); };
const P = (o: Partial<Params> = {}): Params => ({ ...cityPreset(), lat: 51.3594, lon: 7.475, groundWidth: 200, cols: 1, rows: 1, tileW: 100, tileH: 100, terrain: false, landmarks: false, ...o });

test('UTM hin und zurück', () => {
  assert.ok(Math.abs(E - 393822.93) < 0.02 && Math.abs(N - 5690896.56) < 0.02);
  for (const [lon, lat, z] of [[5.9, 50.4, 32], [7.475, 51.3594, 32], [13.8, 47.4, 32], [15, 51.1, 33], [10.6, 54, 33]]) { const [a, b] = fromUtm(...toUtm(lon, lat, z), z); assert.ok(Math.abs(a - lon) < 1e-8 && Math.abs(b - lat) < 1e-8); }
});

const ids = (o: Partial<Params>) => lod2Tiles(P(o)).map((t) => `${t.land}_${t.e}_${t.n}`);
test('Kacheln: Länder, UTM-Zone 33, Raster ab ungerader Zahl, gedreht, außerhalb', () => {
  assert.ok(ids({}).includes('NW_393_5690')); assert.ok(ids({}).every((k) => /^(NW|NI)/.test(k))); // grobe Rechtecke: Niedersachsen wird mitgefragt
  assert.ok(ids({ lat: 52.5163, lon: 13.3777 }).includes('BE_389_5819')); // Brandenburger Tor
  assert.ok(ids({ lat: 48.7758, lon: 9.1829 }).includes('BW_513_5402')); // Stuttgart
  assert.ok(ids({ lat: 48.1374, lon: 11.5755 }).includes('BY_690_5334')); // München
  assert.ok(lod2Tiles(P({ groundWidth: 3000, rotation: 45 })).length >= 9);
  assert.equal(lod2Tiles(P({ lat: 48.8566, lon: 2.3522 })).length, 0);
});

test('Ländertabelle stimmt mit der des Servers überein', () => {
  const py = [...readFileSync('server/server.py', 'utf8').matchAll(/^ {8}'([A-Z]{2})': \('\w+', .*, (\d), \((\d+), (\d+)\), \((\d+), (\d+)\)\),$/gm)].map((m) => [m[1], ...m.slice(2).map(Number)]);
  assert.deepEqual(py, Object.entries(LANDS).map(([k, l]) => [k, l.km, ...l.from, ...l.to])); assert.equal(py.length, 16);
});

test('Zone 33 landet an derselben Stelle, Doppeltes an der Grenze zählt einmal', () => {
  const p = P(), a = read(1e6), move = (r: number[]) => r.flatMap((_, i) => (i % 3 ? [] : [...toUtm(...fromUtm(r[i], r[i + 1]), 33), r[i + 2]]));
  const b = a.map((h) => ({ zone: 33, parts: h.parts.map((q) => ({ ground: q.ground.map((g) => g.map(move)), roofs: q.roofs.map((g) => g.map(move)) })) }));
  houseAreas(p, b).forEach((h, i) => { const o = houseAreas(p, a)[i]; assert.ok(Math.abs(h.bbox.x0 - o.bbox.x0) < 0.001 && Math.abs(h.bbox.y1 - o.bbox.y1) < 0.001); });
  const both = applyLod2(p, [], new Map([['NW', a], ['BE', b]])); assert.equal(both.count, 3); assert.deepEqual(both.lands, ['BE', 'NW']);
});

test('CityGML in beliebigen Stücken', () => {
  const a = read(1e6); assert.deepEqual(a.map((h) => h.parts.length), [1, 2]); assert.deepEqual(a.map((h) => h.parts[0].roofs.length), [2, 2]);
  for (const n of [7, 113, 1000]) assert.deepEqual(read(n), a);
});

test('Kuppel ohne eigene Grundfläche steht auf dem Haus', () => {
  const top = surf('RoofSurface', [[2, 2, 122], [6, 2, 122], [6, 6, 122], [2, 6, 122]]), part = (s: string) => `<bldg:consistsOfBuildingPart><bldg:BuildingPart gml:id="p">${s}</bldg:BuildingPart></bldg:consistsOfBuildingPart>`;
  const get = (s: string) => { const r = reader(); r.push(`<bldg:Building gml:id="x">${s}</bldg:Building>`); return r.end(); };
  const a = houseAreas(P(), get(part(top) + part(gable(0)))); assert.deepEqual(a.map((h) => Math.round(h.height!)), [10, 12]); assert.ok(a[1].bbox.x1 - a[1].bbox.x0 < 0.5 * (a[0].bbox.x1 - a[0].bbox.x0));
  assert.equal(get(part(top)).length, 0);
});

test('Karte weicht nur, wo ein amtliches Haus steht', () => {
  const p = P(), areas = houseAreas(p, read(1e6)), F = new Frame(p); assert.equal(areas.length, 3); assert.ok(areas.every((a) => Math.abs(a.height! - 10) < 1e-6));
  const box = (x: number, y: number, s: number): Area => { const r = ([[x, y], [x + s, y], [x + s, y + s], [x, y + s]] as Pt[]).map(([u, v]) => F.toModel(...fromUtm(X + u, Y + v))); return { rings: [r], bbox: { x0: r[0][0], y0: r[0][1], x1: r[2][0], y1: r[2][1] } }; };
  const old = box(1, 1, 7), far = box(-40, -40, 8); assert.deepEqual(mergeHouses([old, far], areas), [far, ...areas]);
  // Wahrzeichen, das die Karte viel genauer kennt: bleibt, der amtliche Klotz geht; sind die Teile nicht höher, gilt das Land
  const rich = (h: number) => Array.from({ length: 9 }, (_, i) => ({ ...box(1 + i * 0.8, 1 + i * 0.6, 1.5), height: h })), tall = rich(30);
  assert.deepEqual(mergeHouses(tall, areas), [...tall, ...areas.slice(1)]); assert.deepEqual(mergeHouses(rich(10), areas), areas);
});

test('Reihenhaus mit Satteldach: geschlossen, richtige Höhe und richtiges Volumen, auch gedreht und verbreitert', async () => {
  const wasm = await Module(); wasm.setup();
  for (const o of [{}, { rotation: 33 }, { groundWidth: 1500, fine: 'thicken' as const, nozzle: 0.4 }]) {
    const p = P(o), F = new Frame(p), field = await buildField(p, 1, () => {}), feat = { areas: { building: houseAreas(p, read(1e6)) }, lines: {}, notes: [] }, b = new ModelBuilder(wasm, p, field, feat), mm = 1000 / F.n;
    for (const mode of ['color', 'single'] as const) for (const body of b.build(layout(p).tiles[0], mode)) {
      assert.equal(touchingEdges(body.pos, body.tri).length, 0, body.id);
      const m = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: body.pos, triVerts: body.tri })); assert.equal(m.status(), 'NoError'); assert.ok(m.volume() > 0);
      if (body.id === 'building') {
        const h = m.boundingBox().max[2] - p.base; if (!o.groundWidth) assert.ok(Math.abs(h - 10 * mm) < 0.03, `${h} statt ${10 * mm}`);
        const cut = m.trimByPlane([0, 0, 1], p.base), soll = 30 * 8 * 8 * mm ** 3; if (!o.groundWidth) assert.ok(Math.abs(cut.volume() / soll - 1) < 0.02, `${cut.volume()} statt ${soll}`);
      }
    }
    assert.equal(b.roofed.size, o.fine ? 0 : 3); // zu schmal für die Düse: schlichter Block
  }
});
