import { Frame, bboxOf, inRing, layout, signedArea, type Pt } from './geo';
import type { Area } from './osm';
import type { Params } from './params';

/**
 * Amtliche Gebäude mit echten Dachflächen (3D-Gebäudemodell LoD2 der Bundesländer). Das Format ist überall gleich (CityGML nach
 * AdV-Profil), verschieden sind Adresse, Kachelgröße und UTM-Zone. Gebraucht werden nur Grundriss und Dachflächen; Wände ergeben
 * sich beim Hochziehen. Eine Kachel hat bis zu 160 MB: Der Layerland-Server streicht sie auf etwa 1 % zusammen und merkt sie sich.
 * Ohne Server liest der Browser sie im Durchlauf, das erlaubt und lohnt sich nur in NRW.
 */
const SOURCE = 'https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/';
const MAX_AREA = 40, MAX_DIRECT = 150e6, KEEP = 60; // km², Byte, Kacheln im Speicher
const ZERO = 'dl-de/zero-2-0', BY2 = 'dl-de/by-2-0', CC = 'CC BY 4.0';
interface Land { name: string; owner: string; license: string; zone: 32 | 33; /** Kachelgröße in km */ km: number; /** erste und letzte Kachel; dieselben Werte stehen in server/server.py */ from: Pt; to: Pt }
export const LANDS: Record<string, Land> = {
  NW: { name: 'Nordrhein-Westfalen', owner: 'Geobasis NRW', license: ZERO, zone: 32, km: 1, from: [280, 5577], to: [531, 5820] },
  NI: { name: 'Niedersachsen', owner: 'LGLN', license: CC, zone: 32, km: 1, from: [340, 5683], to: [675, 5990] },
  SH: { name: 'Schleswig-Holstein', owner: 'GeoBasis-DE/LVermGeo SH', license: CC, zone: 32, km: 1, from: [420, 5910], to: [655, 6105] },
  RP: { name: 'Rheinland-Pfalz', owner: 'GeoBasis-DE/LVermGeoRP', license: BY2, zone: 32, km: 2, from: [290, 5420], to: [470, 5650] },
  BY: { name: 'Bayern', owner: 'Bayerische Vermessungsverwaltung – www.geodaten.bayern.de', license: CC, zone: 32, km: 2, from: [494, 5230], to: [880, 5610] },
  BW: { name: 'Baden-Württemberg', owner: 'LGL, www.lgl-bw.de', license: BY2, zone: 32, km: 2, from: [387, 5260], to: [613, 5520] },
  SN: { name: 'Sachsen', owner: 'GeoSN', license: BY2, zone: 33, km: 2, from: [276, 5554], to: [504, 5730] },
  TH: { name: 'Thüringen', owner: 'GDI-Th', license: CC, zone: 32, km: 2, from: [560, 5560], to: [760, 5726] },
  BB: { name: 'Brandenburg', owner: 'GeoBasis-DE/LGB', license: BY2, zone: 33, km: 1, from: [245, 5660], to: [485, 5940] },
  BE: { name: 'Berlin', owner: 'Geoportal Berlin', license: ZERO, zone: 33, km: 1, from: [368, 5798], to: [418, 5840] },
  MV: { name: 'Mecklenburg-Vorpommern', owner: 'GeoBasis-DE/M-V', license: CC, zone: 33, km: 2, from: [200, 5880], to: [470, 6070] },
  HH: { name: 'Hamburg', owner: 'Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung', license: BY2, zone: 32, km: 1, from: [460, 5915], to: [592, 5982] },
  HB: { name: 'Bremen', owner: 'Landesamt GeoInformation Bremen', license: CC, zone: 32, km: 2, from: [464, 5872], to: [502, 5942] },
  ST: { name: 'Sachsen-Anhalt', owner: 'GeoBasis-DE/LVermGeo ST', license: BY2, zone: 32, km: 2, from: [600, 5640], to: [790, 5890] },
  SL: { name: 'Saarland', owner: 'GeoBasis DE/LVGL-SL', license: BY2, zone: 32, km: 1, from: [304, 5440], to: [388, 5502] },
  HE: { name: 'Hessen', owner: 'Hessische Verwaltung für Bodenmanagement und Geoinformation', license: BY2, zone: 32, km: 1, from: [410, 5470], to: [590, 5725] },
};
export const lod2Credit = (land: string) => { const l = LANDS[land]; return `Gebäude in ${l.name}: © ${l.owner} (${new Date().getFullYear()}), 3D-Gebäudemodell LoD2, ${l.license}, vereinfacht`; };

/** Umriss oder Dachfläche: Ringe aus x, y, z hintereinander, in Metern (UTM, Höhe über NHN) */
type Poly = number[][];
export interface House { zone?: number; parts: { ground: Poly[]; roofs: Poly[] }[] }
/** Dachflächen eines Gebäudeteils: Ringe in Modell-mm mit Höhe je Punkt in Metern über dem Boden; `all` sind die Umrisse des ganzen Gebäudes */
export interface Shell { faces: { rings: Pt[][]; z: number[][] }[]; all: Pt[][] }

// UTM auf GRS80 (Krüger-Reihen, in Deutschland auf Millimeter genau)
const A = 6378137, FL = 1 / 298.257222101, N = FL / (2 - FL), K = 0.9996 * (A / (1 + N)) * (1 + N ** 2 / 4 + N ** 4 / 64), RAD = Math.PI / 180, Q = (2 * Math.sqrt(N)) / (1 + N);
const AL = [N / 2 - (2 * N ** 2) / 3 + (5 * N ** 3) / 16, (13 * N ** 2) / 48 - (3 * N ** 3) / 5, (61 * N ** 3) / 240];
const BE = [N / 2 - (2 * N ** 2) / 3 + (37 * N ** 3) / 96, N ** 2 / 48 + N ** 3 / 15, (17 * N ** 3) / 480];
const DE = [2 * N - (2 * N ** 2) / 3 - 2 * N ** 3, (7 * N ** 2) / 3 - (8 * N ** 3) / 5, (56 * N ** 3) / 15];
export function toUtm(lon: number, lat: number, zone = 32): Pt {
  const s = Math.sin(lat * RAD), l = (lon - zone * 6 + 183) * RAD, t = Math.sinh(Math.atanh(s) - Q * Math.atanh(Q * s)), x = Math.atan2(t, Math.cos(l)), y = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
  let e = y, n = x;
  AL.forEach((a, i) => { const j = 2 * (i + 1); e += a * Math.cos(j * x) * Math.sinh(j * y); n += a * Math.sin(j * x) * Math.cosh(j * y); });
  return [500000 + K * e, K * n];
}
export function fromUtm(E: number, Nn: number, zone = 32): Pt {
  const x = Nn / K, y = (E - 500000) / K; let a = x, b = y;
  BE.forEach((c, i) => { const j = 2 * (i + 1); a -= c * Math.sin(j * x) * Math.cosh(j * y); b -= c * Math.cos(j * x) * Math.sinh(j * y); });
  const chi = Math.asin(Math.sin(a) / Math.cosh(b)); let lat = chi;
  DE.forEach((d, i) => { lat += d * Math.sin(2 * (i + 1) * chi); });
  return [zone * 6 - 183 + Math.atan2(Math.sinh(b), Math.cos(a)) / RAD, lat / RAD];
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
    const good = parts.map((p) => ({ ground: p.ground.filter((q) => q.length), roofs: p.roofs.filter((q) => q.length) })).filter((p) => p.roofs.length);
    // Kuppeln und Türme obenauf haben manchmal keine eigene Grundfläche; ganz ohne ist unklar, wo der Boden liegt
    if (good.some((p) => p.ground.length)) good.sort((a, b) => Number(!a.ground.length) - Number(!b.ground.length));
    if (good[0]?.ground.length) houses.push({ parts: good });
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

export interface Tile2 { land: string; e: number; n: number }
/** Kacheln aller Länder unter dem Ausschnitt. An Grenzen überlappen sich die Rechtecke der Länder; eine leere Kachel kostet nur eine Nachfrage. */
export function lod2Tiles(p: Params): Tile2[] {
  const F = new Frame(p), L = layout(p), w = L.width / 2, h = L.height / 2, pts: Pt[] = [], out: Tile2[] = [];
  for (let i = 0; i <= 8; i++) for (const s of [-1, 1]) pts.push([w * (i / 4 - 1), h * s], [w * s, h * (i / 4 - 1)]);
  const geo = pts.map(([x, y]) => F.toLonLat(x, y));
  for (const [land, { zone, km, from, to }] of Object.entries(LANDS)) {
    const b = bboxOf(geo.map(([x, y]) => toUtm(x, y, zone))), first = (v: number, k: 0 | 1) => Math.max(from[k], from[k] + Math.floor((v / 1000 - from[k]) / km) * km);
    const e0 = first(b.x0, 0), n0 = first(b.y0, 1), e1 = Math.min(to[0], b.x1 / 1000), n1 = Math.min(to[1], b.y1 / 1000);
    if (e1 < e0 || n1 < n0) continue;
    if (tooLarge(p)) { out.push({ land, e: e0, n: n0 }); continue; } // wird ohnehin abgelehnt
    for (let e = e0; e <= e1; e += km) for (let n = n0; n <= n1; n += km) {
      // Gedrehte Ausschnitte: Kacheln weglassen, die das Rechteck nicht berühren
      const q = bboxOf([[0, 0], [1, 0], [0, 1], [1, 1]].map(([i, j]) => F.toModel(...fromUtm((e + i * km) * 1000, (n + j * km) * 1000, zone))));
      if (q.x0 <= w && q.x1 >= -w && q.y0 <= h && q.y1 >= -h) out.push({ land, e, n });
    }
  }
  return out;
}
const tooLarge = (p: Params) => { const L = layout(p), k = new Frame(p).n / 1e6; return L.width * k * L.height * k > MAX_AREA; };

const cache = new Map<string, House[]>();
async function read(url: string, zone: number): Promise<House[]> {
  const r = await fetch(url, { signal: AbortSignal.timeout(900000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const into = reader(), text = new TextDecoder(), body = r.body!.getReader();
  for (let c; !(c = await body.read()).done;) into.push(text.decode(c.value, { stream: true }));
  return into.end().map((h) => ({ ...h, zone }));
}

/** `server` leer: direkt vom Land laden (nur NRW). `missing` nennt die Länder, von denen etwas nicht zu bekommen war. */
export async function loadLod2(p: Params, server: string | null, progress: (s: string, f: number) => void): Promise<{ houses: Map<string, House[]>; missing: string[] }> {
  if (tooLarge(p)) throw new RangeError(`Für die amtlichen Gebäude ist der Ausschnitt zu groß (höchstens ${MAX_AREA} km²).`);
  let todo = lod2Tiles(p);
  const id = (t: Tile2) => `${t.land}_${t.e}_${t.n}`, direct = (t: Tile2) => `${SOURCE}LoD2_32_${t.e}_${t.n}_1_NW.gml`;
  if (server === null) {
    todo = todo.filter((t) => t.land === 'NW');
    if (!todo.length) throw new RangeError('Amtliche Gebäude gibt es hier nur über den Layerland-Server.');
    const fresh = todo.filter((t) => !cache.has(id(t)));
    // Fehlende Kacheln meldet das Land ohne Freigabe für Browser, das sieht wie ein Netzfehler aus. Erst wenn alle fehlen, ist es einer.
    const size = await Promise.all(fresh.map((t) => fetch(direct(t), { method: 'HEAD', signal: AbortSignal.timeout(20000) }).then((r) => (r.ok ? Number(r.headers.get('content-length')) || 20e6 : 0), () => -1)));
    if (size.length && size.every((s) => s < 0)) throw new Error('Quelle nicht erreichbar');
    const sum = size.reduce((a, s) => a + Math.max(0, s), 0);
    if (sum > MAX_DIRECT) throw new RangeError(`Für die amtlichen Gebäude müsste der Browser hier ${Math.round(sum / 1e6)} MB laden. Über den Layerland-Server oder mit kleinerem Ausschnitt geht es.`);
    todo = todo.filter((t) => { const i = fresh.indexOf(t); return i < 0 || size[i] > 0; });
  }
  const houses = new Map<string, House[]>(), queue = [...todo], missing = new Set<string>(); let done = 0;
  const step = () => progress(`Amtliche Gebäude laden (${done}/${todo.length}), beim ersten Mal dauert das`, done / Math.max(1, todo.length));
  step();
  await Promise.all([0, 1, 2].map(async () => {
    for (let t; (t = queue.shift());) {
      const k = id(t);
      try { const h = cache.get(k) ?? await read(server === null ? direct(t) : `${server}/api/gebaeude/${k}`, LANDS[t.land].zone); houses.set(t.land, (houses.get(t.land) ?? []).concat(h)); cache.set(k, h); if (cache.size > KEEP) cache.delete(cache.keys().next().value!); }
      catch (e) { console.warn('LoD2', k, e); missing.add(t.land); }
      done++; step();
    }
  }));
  return { houses, missing: [...missing] };
}

/** Karte und amtliche Gebäude zusammen; `lands` sind die Länder, die etwas beigetragen haben */
export function applyLod2(p: Params, map: Area[], houses: Map<string, House[]>): { areas: Area[]; lands: string[]; count: number } {
  let own: Area[] = []; const lands: string[] = [];
  for (const [land, h] of [...houses].sort(([a], [b]) => a.localeCompare(b))) {
    const a = houseAreas(p, h); if (!a.length) continue;
    own = mergeHouses(own, a); lands.push(land); // Häuser an der Grenze führen manchmal beide Länder
  }
  return { areas: own.length ? mergeHouses(map, own) : map, lands, count: own.length };
}

/** Gebäude in Modellkoordinaten; je Gebäudeteil eine Fläche */
export function houseAreas(p: Params, houses: House[]): Area[] {
  const F = new Frame(p), L = layout(p), w = L.width / 2 + 1, h = L.height / 2 + 1, out: Area[] = [];
  const flat = (r: number[], zone?: number): Pt[] => { const o: Pt[] = []; for (let i = 0; i < r.length; i += 3) o.push(F.toModel(...fromUtm(r[i], r[i + 1], zone))); return o; };
  const zs = (r: number[]) => r.filter((_, i) => i % 3 === 2);
  for (const b of houses) {
    const [x, y] = F.toModel(...fromUtm(b.parts[0].ground[0][0][0], b.parts[0].ground[0][0][1], b.zone)), far = (500 * 1000) / F.n; // so groß ist kein Gebäude
    if (Math.abs(x) > w + far || Math.abs(y) > h + far) continue;
    const base = Math.min(...b.parts.flatMap((q) => q.ground.flatMap((r) => zs(r[0]))));
    const face = (f: Poly) => {
      const rings = f.map((r) => flat(r, b.zone)), z = f.map((r) => zs(r).map((v) => v - base));
      rings.forEach((r, i) => { if (signedArea(r) < 0 === (i === 0)) { r.reverse(); z[i].reverse(); } }); // außen gegen, Löcher im Uhrzeigersinn
      return { rings, z };
    };
    const all: Pt[][] = [], mine: Area[] = [];
    for (const q of b.parts) {
      const parts = (q.ground.length ? q.ground : q.roofs).map((g) => g.map((r, i) => { const o = flat(r, b.zone); return signedArea(o) < 0 === (i === 0) ? o.reverse() : o; })), rings = parts.flat(), top = Math.max(...q.roofs.flatMap((r) => zs(r[0]))) - base;
      if (!(top > 0.5 && top < 400)) continue;
      all.push(...parts.map((g) => g[0]));
      mine.push({ rings, ...(parts.length > 1 && { parts }), bbox: bboxOf(rings.flat()), height: top, shell: { all, faces: q.roofs.map(face) } });
    }
    out.push(...mine.filter(({ bbox: c }) => c.x0 <= w && c.x1 >= -w && c.y0 <= h && c.y1 >= -h));
  }
  return out;
}

const within = (x: number, y: number, rings: Pt[][]) => rings.reduce((c, r) => c !== inRing(x, y, r), false);
/**
 * Setzt die amtlichen Gebäude ein und nimmt dafür die der Karte weg, die an derselben Stelle stehen. Neubauten, die das Land noch
 * nicht kennt, bleiben. Manche Wahrzeichen sind amtlich nur ein Klotz (Berliner Dom): Kennt die Karte dort viele und deutlich
 * höhere Teile, bleibt die Karte.
 */
export function mergeHouses(map: Area[], houses: Area[]): Area[] {
  const cell = Math.max(2, ...houses.slice(0, 400).map((a) => (a.bbox.x1 - a.bbox.x0) / 2)), grid = new Map<string, Area[]>(), whole = (a: Area): unknown => a.shell?.all ?? a;
  for (const a of houses) for (let i = Math.floor(a.bbox.x0 / cell); i <= Math.floor(a.bbox.x1 / cell); i++) for (let j = Math.floor(a.bbox.y0 / cell); j <= Math.floor(a.bbox.y1 / cell); j++) { const k = `${i},${j}`, l = grid.get(k); if (l) l.push(a); else grid.set(k, [a]); }
  /** das amtliche Gebäude, das den größten Teil verdeckt */
  const cover = (a: Area): unknown => {
    const { x0, y0, x1, y1 } = a.bbox, M = 9, hits = new Map<unknown, number>(); let n = 0, c = 0;
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++) {
      const x = x0 + ((i + 0.5) / M) * (x1 - x0), y = y0 + ((j + 0.5) / M) * (y1 - y0); if (!within(x, y, a.rings)) continue;
      n++; const b = grid.get(`${Math.floor(x / cell)},${Math.floor(y / cell)}`)?.find((b) => within(x, y, b.rings)); if (b) { c++; hits.set(whole(b), (hits.get(whole(b)) ?? 0) + 1); }
    }
    return n > 0 && c / n > 0.25 ? [...hits].sort((a, b) => b[1] - a[1])[0][0] : null;
  };
  const under = new Map<unknown, Area[]>(), rest: Area[] = [], top = (l: Area[]) => l.reduce((m, a) => Math.max(m, a.height ?? 0), 0);
  for (const a of map) { const b = cover(a); if (b === null) rest.push(a); else under.set(b, [...(under.get(b) ?? []), a]); }
  const own = new Map<unknown, Area[]>(); for (const a of houses) if (under.has(whole(a))) own.set(whole(a), [...(own.get(whole(a)) ?? []), a]);
  const poor = new Set([...under].filter(([b, l]) => l.length >= 8 && top(l) > 1.25 * top(own.get(b)!)).map(([b]) => b));
  return [...rest, ...[...poor].flatMap((b) => under.get(b)!), ...houses.filter((a) => !poor.has(whole(a)))];
}
