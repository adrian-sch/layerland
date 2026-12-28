import { Frame, bboxOf, inRing, layout, signedArea, type Pt } from './geo';
import type { Area } from './osm';
import type { Params } from './params';

/**
 * Amtliche Gebäude mit echten Dachflächen (3D-Gebäudemodell LoD2 von Geobasis NRW, CityGML in 1-km-Kacheln).
 * Gebraucht werden nur Grundriss und Dachflächen; Wände ergeben sich beim Hochziehen. Eine Stadtkachel hat bis zu 100 MB:
 * Der Layerland-Server streicht sie auf etwa 1 % zusammen und merkt sie sich, ohne Server liest der Browser sie im Durchlauf.
 */
const SOURCE = 'https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/';
export const LOD2_CREDIT = 'Gebäude in Nordrhein-Westfalen: Geobasis NRW, 3D-Gebäudemodell LoD2 (Datenlizenz Deutschland – Zero – Version 2.0), vereinfacht';
const NRW = { e0: 280, e1: 531, n0: 5577, n1: 5820 };
const MAX_TILES = 49, MAX_DIRECT = 150e6;

/** Umriss oder Dachfläche: Ringe aus x, y, z hintereinander, in Metern (UTM 32, Höhe über NHN) */
type Poly = number[][];
export interface House { parts: { ground: Poly[]; roofs: Poly[] }[] }
/** Dachflächen eines Gebäudeteils: Ringe in Modell-mm mit Höhe je Punkt in Metern über dem Boden; `all` sind die Umrisse des ganzen Gebäudes */
export interface Shell { faces: { rings: Pt[][]; z: number[][] }[]; all: Pt[][] }

// UTM-Zone 32 auf GRS80 (Krüger-Reihen, im Bereich von NRW auf Millimeter genau)
const A = 6378137, FL = 1 / 298.257222101, N = FL / (2 - FL), K = 0.9996 * (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64), RAD = Math.PI / 180, Q = (2 * Math.sqrt(N)) / (1 + N);
const AL = [N / 2 - (2 * N ** 2) / 3 + (5 * N ** 3) / 16, (13 * N ** 2) / 48 - (3 * N ** 3) / 5, (61 * N ** 3) / 240];
const BE = [N / 2 - (2 * N ** 2) / 3 + (37 * N ** 3) / 96, N ** 2 / 48 + N ** 3 / 15, (17 * N ** 3) / 480];
const DE = [2 * N - (2 * N ** 2) / 3 - 2 * N ** 3, (7 * N ** 2) / 3 - (8 * N ** 3) / 5, (56 * N ** 3) / 15];
export function toUtm(lon: number, lat: number): Pt {
  const s = Math.sin(lat * RAD), l = (lon - 9) * RAD, t = Math.sinh(Math.atanh(s) - Q * Math.atanh(Q * s)), x = Math.atan2(t, Math.cos(l)), y = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
  let e = y, n = x;
  AL.forEach((a, i) => { const j = 2 * (i + 1); e += a * Math.cos(j * x) * Math.sinh(j * y); n += a * Math.sin(j * x) * Math.cosh(j * y); });
  return [500000 + K * e, K * n];
}
export function fromUtm(E: number, Nn: number): Pt {
  const x = Nn / K, y = (E - 500000) / K; let a = x, b = y;
  BE.forEach((c, i) => { const j = 2 * (i + 1); a -= c * Math.sin(j * x) * Math.cosh(j * y); b -= c * Math.cos(j * x) * Math.sinh(j * y); });
  const chi = Math.asin(Math.sin(a) / Math.cosh(b)); let lat = chi;
  DE.forEach((d, i) => { lat += d * Math.sin(2 * (i + 1) * chi); });
  return [9 + Math.atan2(Math.sinh(b), Math.cos(a)) / RAD, lat / RAD];
}

/** Liest CityGML in beliebigen Stücken; `end` liefert die Gebäude. */
export function reader() {
  const houses: House[] = [], END = '</bldg:Building>'; let rest = '';
  const one = (s: string) => {
    const parts: House['parts'] = [{ ground: [], roofs: [] }]; let list: Poly[] | null = null, poly: Poly = [];
    for (const m of s.matchAll(/<bldg:(BuildingPart|[A-Za-z]*Surface)[\s>]|<gml:(Polygon)[\s>]|<gml:posList[^>]*>([^<]*)</g)) {
      if (m[1] === 'BuildingPart') { parts.push({ ground: [], roofs: [] }); list = null; }
      else if (m[1]) { const p = parts[parts.length - 1]; list = m[1] === 'GroundSurface' ? p.ground : m[1] === 'RoofSurface' ? p.roofs : null; }
      else if (m[2]) { if (list) list.push((poly = [])); }
      else if (list?.length) { const v = m[3].trim().split(/\s+/).map(Number); if (v.length >= 12 && v.length % 3 === 0 && v.every(Number.isFinite)) poly.push(v.slice(0, -3)); }
    }
    const good = parts.map((p) => ({ ground: p.ground.filter((q) => q.length), roofs: p.roofs.filter((q) => q.length) })).filter((p) => p.ground.length && p.roofs.length);
    if (good.length) houses.push({ parts: good });
  };
  return {
    push(s: string) {
      rest += s; let from = 0;
      for (let i; (i = rest.indexOf(END, from)) >= 0; from = i + END.length) { const a = rest.indexOf('<bldg:Building', from); if (a >= 0 && a < i) one(rest.slice(a, i)); }
      rest = rest.slice(from);
    },
    end: () => houses,
  };
}

/** Kilometerkacheln [Ost, Nord] unter dem Ausschnitt, soweit sie in NRW liegen können */
export function lod2Tiles(p: Params): Pt[] {
  const F = new Frame(p), L = layout(p), w = L.width / 2, h = L.height / 2, pts: Pt[] = [];
  for (let i = 0; i <= 8; i++) for (const s of [-1, 1]) pts.push([w * (i / 4 - 1), h * s], [w * s, h * (i / 4 - 1)]);
  const b = bboxOf(pts.map(([x, y]) => toUtm(...F.toLonLat(x, y)))), out: Pt[] = [];
  const e0 = Math.max(NRW.e0, Math.floor(b.x0 / 1000)), e1 = Math.min(NRW.e1, Math.floor(b.x1 / 1000)), n0 = Math.max(NRW.n0, Math.floor(b.y0 / 1000)), n1 = Math.min(NRW.n1, Math.floor(b.y1 / 1000));
  if (e1 < e0 || n1 < n0) return [];
  if ((e1 - e0 + 1) * (n1 - n0 + 1) > 400) return Array.from({ length: 401 }, () => [0, 0]); // ohnehin zu viele
  for (let e = e0; e <= e1; e++) for (let n = n0; n <= n1; n++) out.push([e, n]);
  // Gedrehte Ausschnitte: Kacheln weglassen, die das Rechteck nicht berühren
  return out.filter(([e, n]) => { const q = bboxOf([[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => F.toModel(...fromUtm((e + i) * 1000, (n + j) * 1000)))); return q.x0 <= w && q.x1 >= -w && q.y0 <= h && q.y1 >= -h; });
}

const cache = new Map<string, House[]>();
async function read(url: string): Promise<House[]> {
  const r = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (r.status === 404) return []; // außerhalb des Landes
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const into = reader(), text = new TextDecoder(), body = r.body!.getReader();
  for (let c; !(c = await body.read()).done;) into.push(text.decode(c.value, { stream: true }));
  return into.end();
}

/** `server` leer: direkt vom Land laden. `missing` zählt Kacheln, die nicht zu bekommen waren. */
export async function loadLod2(p: Params, server: string | null, progress: (s: string, f: number) => void): Promise<{ houses: House[]; missing: number }> {
  let todo = lod2Tiles(p);
  if (todo.length > MAX_TILES) throw new RangeError('Für die amtlichen Gebäude ist der Ausschnitt zu groß (höchstens etwa 6 × 6 km).');
  const id = ([e, n]: Pt) => `${e}_${n}`, direct = (t: Pt) => `${SOURCE}LoD2_32_${id(t)}_1_NW.gml`;
  if (server === null) {
    const fresh = todo.filter((t) => !cache.has(id(t)));
    // Fehlende Kacheln meldet das Land ohne Freigabe für Browser, das sieht wie ein Netzfehler aus. Erst wenn alle fehlen, ist es einer.
    const size = await Promise.all(fresh.map((t) => fetch(direct(t), { method: 'HEAD', signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? Number(r.headers.get('content-length')) || 20e6 : 0), () => -1)));
    if (size.length && size.every((s) => s < 0)) throw new Error('Quelle nicht erreichbar');
    const sum = size.reduce((a, s) => a + Math.max(0, s), 0);
    if (sum > MAX_DIRECT) throw new RangeError(`Für die amtlichen Gebäude müsste der Browser hier ${Math.round(sum / 1e6)} MB laden. Über den Layerland-Server oder mit kleinerem Ausschnitt geht es.`);
    todo = todo.filter((t) => { const i = fresh.indexOf(t); return i < 0 || size[i] > 0; });
  }
  const found = new Map<string, House[]>(), queue = [...todo]; let missing = 0, done = 0;
  const step = () => progress(`Amtliche Gebäude laden (${done}/${todo.length}), beim ersten Mal dauert das`, done / Math.max(1, todo.length));
  step();
  await Promise.all([0, 1, 2].map(async () => {
    for (let t; (t = queue.shift());) {
      const k = id(t);
      try { const h = cache.get(k) ?? await read(server === null ? direct(t) : `${server}/api/gebaeude/${k}`); found.set(k, h); cache.set(k, h); if (cache.size > MAX_TILES) cache.delete(cache.keys().next().value!); }
      catch (e) { console.warn('LoD2', k, e); missing++; }
      done++; step();
    }
  }));
  if (missing && missing === todo.length) throw new Error('Quelle nicht erreichbar');
  return { houses: [...found.values()].flat(), missing };
}

/** Gebäude in Modellkoordinaten; je Gebäudeteil eine Fläche */
export function houseAreas(p: Params, houses: House[]): Area[] {
  const F = new Frame(p), L = layout(p), w = L.width / 2 + 1, h = L.height / 2 + 1, out: Area[] = [];
  const flat = (r: number[]): Pt[] => { const o: Pt[] = []; for (let i = 0; i < r.length; i += 3) o.push(F.toModel(...fromUtm(r[i], r[i + 1]))); return o; };
  const zs = (r: number[]) => r.filter((_, i) => i % 3 === 2);
  for (const b of houses) {
    const [x, y] = F.toModel(...fromUtm(b.parts[0].ground[0][0][0], b.parts[0].ground[0][0][1])), far = (500 * 1000) / F.n; // so groß ist kein Gebäude
    if (Math.abs(x) > w + far || Math.abs(y) > h + far) continue;
    const base = Math.min(...b.parts.flatMap((q) => q.ground.flatMap((r) => zs(r[0]))));
    const face = (f: Poly) => {
      const rings = f.map(flat), z = f.map((r) => zs(r).map((v) => v - base));
      rings.forEach((r, i) => { if (signedArea(r) < 0 === (i === 0)) { r.reverse(); z[i].reverse(); } }); // außen gegen, Löcher im Uhrzeigersinn
      return { rings, z };
    };
    const all: Pt[][] = [], mine: Area[] = [];
    for (const q of b.parts) {
      const parts = q.ground.map((g) => g.map((r, i) => { const o = flat(r); return signedArea(o) < 0 === (i === 0) ? o.reverse() : o; })), rings = parts.flat(), top = Math.max(...q.roofs.flatMap((r) => zs(r[0]))) - base;
      if (!(top > 0.5 && top < 400)) continue;
      all.push(...parts.map((g) => g[0]));
      mine.push({ rings, ...(parts.length > 1 && { parts }), bbox: bboxOf(rings.flat()), height: top, shell: { all, faces: q.roofs.map(face) } });
    }
    out.push(...mine.filter(({ bbox: c }) => c.x0 <= w && c.x1 >= -w && c.y0 <= h && c.y1 >= -h));
  }
  return out;
}

const within = (x: number, y: number, rings: Pt[][]) => rings.reduce((c, r) => c !== inRing(x, y, r), false);
/** Setzt die amtlichen Gebäude ein und nimmt dafür die der Karte weg, die an derselben Stelle stehen. Neubauten, die das Land noch nicht kennt, bleiben. */
export function mergeHouses(map: Area[], houses: Area[]): Area[] {
  const cell = Math.max(2, ...houses.slice(0, 400).map((a) => (a.bbox.x1 - a.bbox.x0) / 2)), grid = new Map<string, Area[]>();
  for (const a of houses) for (let i = Math.floor(a.bbox.x0 / cell); i <= Math.floor(a.bbox.x1 / cell); i++) for (let j = Math.floor(a.bbox.y0 / cell); j <= Math.floor(a.bbox.y1 / cell); j++) { const k = `${i},${j}`, l = grid.get(k); if (l) l.push(a); else grid.set(k, [a]); }
  const covered = (a: Area) => {
    const { x0, y0, x1, y1 } = a.bbox, M = 9; let n = 0, c = 0;
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
      const x = x0 + ((i + 0.5) / M) * (x1 - x0), y = y0 + ((j + 0.5) / M) * (y1 - y0); if (!within(x, y, a.rings)) continue;
      n++; if (grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`)?.some((b) => within(x, y, b.rings))) c++;
    }
    return n > 0 && c / n > 0.25;
  };
  return [...map.filter((a) => !covered(a)), ...houses];
}
