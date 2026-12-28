import { addPeaks, repairField, stretchPeaks } from '../src/peaks';
import { hasPlinth, subline } from '../src/plinth';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Frame, grow, layout, signedArea, type Pt, type Side } from '../src/geo';
import { assemble, buildQueries, buildingHeight, seaFromCoast } from '../src/osm';
import { joinLines, thinLines } from '../src/generalize';
import { despike, type Field } from '../src/terrain';
import { touchingEdges } from '../src/model';
import { clipLine, stitch, toTags, withoutTunnels } from '../src/overture';
import { cityPreset, mountainPreset } from '../src/params';

const box = { x0: 0, y0: 0, x1: 10, y1: 10 };
const net = (rings: Pt[][]) => Math.abs(rings.map((r) => signedArea(r)).reduce((a, b) => a + b, 0));

test('4×6 Kacheln zu 15 cm', () => {
  const L = layout({ ...cityPreset(), cols: 4, rows: 6 });
  assert.deepEqual([L.width, L.height, L.tiles.length, L.tiles[0].name, L.tiles[23].name], [600, 900, 24, 'A1', 'F4']);
});
test('Sechsecke überlappen nicht und lassen nur die Fuge', () => {
  const L = layout({ ...cityPreset(), shape: 'hex', cols: 3, rows: 3, tileW: 100, gap: 0.2 });
  for (const a of L.tiles) for (const b of L.tiles) if (a !== b) assert.ok(Math.hypot(a.cx - b.cx, a.cy - b.cy) >= 100 - 1e-9);
  assert.ok(Math.abs(L.tiles[0].bbox.x1 - L.tiles[0].bbox.x0 - 99.8) < 1e-9);
});
test('Projektion hin und zurück, Maßstab stimmt', () => {
  const p = { ...mountainPreset(), rotation: 33 }, F = new Frame(p), [lon, lat] = F.toLonLat(120, -70), [x, y] = F.toModel(lon, lat);
  assert.ok(Math.hypot(x - 120, y + 70) < 1e-6);
  const north = new Frame({ ...p, rotation: 0 }).toModel(p.lon, p.lat + 0.01)[1]; // 0,01° ≈ 1113 m
  assert.ok(Math.abs((north * F.n) / 1000 - 1113.2) < 2);
});
test('Küste: Wasser liegt rechts der Linie', () => {
  assert.ok(Math.abs(net(seaFromCoast([[[-5, 4], [15, 4]]], box)) - 40) < 1e-9);      // nach Osten -> Süden ist Meer
  assert.ok(Math.abs(net(seaFromCoast([[[15, 4], [5, 4]], [[5, 4], [-5, 4]]], box)) - 60) < 1e-9);
});
test('Küste: Insel allein, zwei Küsten, Bucht', () => {
  const island: Pt[] = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
  const s = seaFromCoast([island], box);
  assert.equal(s.length, 2);
  assert.ok(Math.abs(net(seaFromCoast([[[-5, 2], [15, 2]], [[15, 8], [-5, 8]]], box)) - 40) < 1e-9); // Meer unten und oben
  assert.ok(Math.abs(net(seaFromCoast([[[-5, 8], [15, 8]], [[15, 2], [-5, 2]]], box)) - 60) < 1e-9); // Meerenge
  assert.ok(Math.abs(net(seaFromCoast([[[12, 7], [5, 7], [5, 3], [12, 3]].reverse() as Pt[]], box)) - 20) < 1e-9);
});
test('Küste: abgeschnittene Daten fluten nicht das Land', () => {
  const island: Pt[] = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
  assert.equal(seaFromCoast([island, [[2, 2], [8, 2]]], box).length, 0);
});
test('Ringe aus gedrehten Teilstücken', () => {
  const r = assemble([[[0, 0], [1, 0]], [[1, 1], [1, 0]], [[1, 1], [0, 0]]]);
  assert.equal(r.closed.length, 1); assert.equal(r.open.length, 0);
});
test('Gebäudehöhen', () => {
  assert.equal(buildingHeight({ building: 'yes', height: '12,5 m' }), 12.5);
  assert.ok(Math.abs(buildingHeight({ building: 'yes', height: "100 ft" }) - 30.48) < 1e-9);
  assert.ok(Math.abs(buildingHeight({ building: 'yes', 'building:levels': '4' }) - 13.4) < 1e-9);
  assert.equal(buildingHeight({ building: 'garage' }), 3);
});
test('Overpass-Abfragen: große Städte werden geteilt, Riesenflächen abgelehnt', () => {
  assert.equal(buildQueries(cityPreset()).length, 1);
  assert.ok(buildQueries({ ...cityPreset(), groundWidth: 9000 }).length > 1);
  assert.throws(() => buildQueries({ ...cityPreset(), cols: 12, rows: 12, groundWidth: 80000 }), /zu groß/);
});
test('Overture: Merkmale werden zu OSM-Tags', () => {
  assert.deepEqual(toTags('building', { class: 'house', height: 7.5 }, 3), { building: 'house', height: '7.5' });
  assert.equal(toTags('building', { is_underground: true }, 3), null);
  assert.deepEqual(toTags('segment', { subtype: 'road', class: 'primary', subclass: 'link' }, 2), { highway: 'primary_link' });
  assert.equal(toTags('segment', { subtype: 'rail', class: 'standard_gauge', rail_flags: '[{"values":["is_disused"]}]' }, 2), null);
  assert.equal(toTags('water', { subtype: 'human_made', class: 'swimming_pool' }, 3), null);
  assert.deepEqual(toTags('water', { subtype: 'ocean', class: 'ocean' }, 3), { natural: 'water' });
});
test('Overture: Tunnelabschnitte und Kachelränder', () => {
  const l: Pt[] = [[0, 0], [10, 0]];
  assert.deepEqual(withoutTunnels(l, [{ values: ['is_tunnel'], between: [0.2, 0.5] }], true), [[[0, 0], [2, 0]], [[5, 0], [10, 0]]]);
  assert.deepEqual(withoutTunnels(l, [{ values: ['is_tunnel'], between: null }], true), []);
  assert.deepEqual(withoutTunnels(l, [{ values: ['is_bridge'] }], true), [l]);
  assert.deepEqual(clipLine([[-5, 5], [5, 5], [5, 15]], 10), [[[0, 5], [5, 5], [5, 10]]]);
});
test('Zerschnittene Strecken werden wieder ganz', () => {
  assert.deepEqual(stitch([[[1, 0], [2, 0]], [[0, 0], [1, 0]], [[2, 0], [3, 0]]]), [[[0, 0], [1, 0], [2, 0], [3, 0]]]);
  assert.equal(stitch([[[0, 0], [1, 0]], [[2, 0], [3, 0]]]), null);
});
test('Berührungskanten werden erkannt', () => {
  const box = (o: number, i: number) => ({ p: [0, 1, 2, 3, 4, 5, 6, 7].flatMap((k) => [o + (k & 1), o + ((k >> 1) & 1), k >> 2]), t: [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5].map((k) => k + i * 8) });
  const run = (o: number) => { const a = box(0, 0), b = box(o, 1); return touchingEdges(new Float32Array([...a.p, ...b.p]), new Uint32Array([...a.t, ...b.t])); };
  assert.deepEqual(run(1), [[1, 1, 0, 1]]);
  const a = box(0, 0), b = box(1, 1); // unterer Punkt (1,1,0) gemeinsam benutzt
  assert.equal(touchingEdges(new Float32Array([...a.p, ...b.p]), new Uint32Array([...a.t, ...b.t.map((i) => (i === 8 ? 3 : i))])).length, 1);
  assert.deepEqual(run(3), []);
});
test('Kaputte Höhenpixel verschwinden, echte Hänge bleiben', () => {
  const W = 40, z = Float32Array.from({ length: W * W }, (_, i) => (i % W) * 30), good = z.slice(); // 30 m je 10-m-Pixel
  assert.equal(despike(z, W, W, 10), 0);
  z[20 * W + 20] = -6000; z[20 * W + 21] = -5000; z[5 * W + 5] = 4000;
  assert.equal(despike(z, W, W, 10), 3);
  assert.ok(z.every((v, i) => Math.abs(v - good[i]) <= 60));
});
test('Vereinfachung: Teilstücke verbinden, Parallelgleise ausdünnen', () => {
  assert.equal(joinLines([[[0, 0], [5, 0]], [[10, 0], [5, 0]], [[5, 0], [5, 4]]]).length, 2);
  const t = thinLines([[[0, 0], [40, 0]], [[2, 0.5], [30, 0.5]], [[0, 5], [40, 5]]], 1.15, 6, 2.8);
  assert.equal(t.length, 2);
  const y = thinLines([[[0, 0], [40, 0]], [[20, 0], [20, 15]]], 1.15, 6, 2.8); // Abzweig bleibt angeschlossen
  assert.equal(y.length, 2);
  assert.ok(Math.min(...y[1].map((p) => Math.abs(p[1]))) < 1e-9);
});
test('Fehlende Gipfel werden ergänzt, unglaubwürdige nicht, falsche Lücken geglättet', () => {
  const p = { ...mountainPreset(), cols: 1, rows: 1, tileW: 200, tileH: 200, groundWidth: 20000, zMult: 1 }, F = new Frame(p), n = 201, step = 1;
  const mk = (h: (x: number, y: number) => number): Field => { const z = new Float32Array(n * n); let hi = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = h(i - 100, j - 100); z[j * n + i] = v / 100; hi = Math.max(hi, v); } return { x0: -100, y0: -100, step, nx: n, ny: n, z, max: hi / 100, minElev: 0, maxElev: hi }; };
  const at = (x: number, y: number, ele: number, name = 'G') => { const [lon, lat] = F.toLonLat(x, y); return { name, lon, lat, ele }; };
  const f = mk((x, y) => Math.max(0, 2000 - 150 * Math.hypot(x, y)));
  const r = addPeaks(p, f, [at(0, 0, 2500, 'Nadel'), at(80, 80, 700, 'Fuß'), at(10, 0, 600, 'tief')]);
  assert.deepEqual(r.added.map((a) => a[0]), ['Nadel']);
  assert.deepEqual(r.skipped.map((a) => a[0]), ['Fuß']);
  assert.ok(Math.abs(f.maxElev - 2500) < 5);
  const g = mk((x, y) => (Math.hypot(x - 20, y) < 4 ? 6000 : 1000)), five = Array.from({ length: 5 }, (_, i) => at(-60 + i * 10, 50, 1400));
  assert.equal(repairField(p, g, five), true);
  assert.ok(Math.abs(g.maxElev - 1000) < 20, String(g.maxElev));
  assert.equal(repairField(p, g, five), false);
});
test('Gemessene Türme werden gestreckt, erfundene nicht', () => {
  const p = { ...mountainPreset(), cols: 1, rows: 1, groundWidth: 6000, zMult: 1 }, F = new Frame(p), zf = 1000 / F.n, n = 301, step = 0.5;
  const at = (x: number, y: number, ele: number, name: string) => { const [lon, lat] = F.toLonLat(x, y); return { name, lon, lat, ele }; };
  // Turm bei (1, 1) mit 400 m Höhe, flache Kuppe bei (40, 40)
  const h = (x: number, y: number) => 1000 + Math.max(0, 400 - 100 * Math.hypot(x - 1, y - 1)) + Math.max(0, 200 - 5 * Math.hypot(x - 40, y - 40));
  const z = new Float32Array(n * n); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) z[j * n + i] = (h(i * step - 75, j * step - 75) - 1000) * zf;
  const f: Field = { x0: -75, y0: -75, step, nx: n, ny: n, z, max: 400 * zf, minElev: 1000, maxElev: 1400 };
  const r = stretchPeaks(p, f, [at(0, 0, 1700, 'Turm'), at(2, 1, 1600, 'Nachbar'), at(40, 40, 1500, 'Kuppe'), at(-50, 0, 1020, 'passt')]);
  assert.deepEqual(r.added.map((a) => a[0]), ['Turm']); assert.deepEqual(r.skipped.map((a) => a[0]).sort(), ['Kuppe', 'Nachbar']);
  const k = 152 * n + 152; assert.ok(Math.abs(f.z[k] / zf - 700) < 3); assert.ok(Math.abs(f.maxElev - 1700) < 3); assert.equal(f.z[0], 0);
});
test('Sockel: Koordinatenzeile', () => {
  const p = { ...mountainPreset(), lat: -50.975, lon: -73.035 };
  assert.equal(subline({ ...p, plinthSub: 'coords' }), '50.9750° S  73.0350° W');
  assert.equal(subline({ ...p, plinthSub: 'dms' }), '50°58′30″ S  73°02′06″ W');
  assert.equal(subline({ ...p, lat: 9.99999, plinthSub: 'dms' }).split('  ')[0], '10°00′00″ N');
  assert.equal(hasPlinth({ ...p, plinth: 'rim' }), false); // 2 × 2 Kacheln
});

test('Reihen und Spalten anfügen: Ausschnitt wächst, vorhandene Kacheln bleiben liegen', () => {
  for (const shape of ['rect', 'hex'] as const) for (const side of ['n', 'e', 's', 'w'] as Side[]) {
    const p = { ...cityPreset(), shape, cols: 3, rows: 2, tileH: 100, rotation: 25 }, c = grow(p, side, 1)!, q = { ...p, ...c }, F = new Frame(p), G = new Frame(q);
    assert.equal(q.cols * q.rows, side === 'n' || side === 's' ? 9 : 8); assert.ok(Math.abs(F.n - G.n) < 1e-6 * F.n);
    const at = (f: Frame, P: typeof p, r: number, k: number) => { const t = layout(P).tiles.find((x) => x.row === r && x.col === k)!; return f.toLonLat(t.cx, t.cy); };
    const [a, b] = [at(F, p, 0, 1), at(G, q, side === 'n' ? 1 : 0, side === 'w' ? 2 : 1)], mm = F.toModel(b[0], b[1]), was = F.toModel(a[0], a[1]);
    assert.ok(Math.hypot(mm[0] - was[0], mm[1] - was[1]) < 0.05, `${shape} ${side}`);
    const back = { ...q, ...grow(q, side, -1)! }; assert.equal(back.cols, p.cols); assert.equal(back.rows, p.rows); assert.ok(Math.abs(back.lat - p.lat) < 1e-6 && Math.abs(back.lon - p.lon) < 1e-6, `${shape} ${side} zurück`);
  }
  assert.equal(grow({ ...cityPreset(), cols: 1 }, 'e', -1), null); assert.equal(grow({ ...cityPreset(), cols: 12 }, 'w', 1), null); assert.equal(grow({ ...cityPreset(), shape: 'circle' }, 'n', 1), null);
});
