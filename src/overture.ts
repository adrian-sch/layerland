import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';
import { FetchSource, PMTiles } from 'pmtiles';
import type { Tags } from './layers';
import { Frame, latOf, layout, lonOf, mercX, mercY, type Pt } from './geo';
import { activeLayers, detailOf, raceFromOsm, type OsmElement } from './osm';
import type { Params } from './params';
import type { Peak } from './peaks';
import type { Waters } from './cut';

const BUCKET = 'https://overturemaps-extras-us-west-2.s3.amazonaws.com/';
const WORLD = 2 * Math.PI * 6378137;
type Theme = 'buildings' | 'transportation' | 'base';
type Props = Record<string, string | number | boolean | undefined>;
/** Grenzen je Thema: feinste Zoomstufe, gröbste brauchbare Stufe und wie viele Kacheln höchstens geladen werden */
const THEMES: Record<Theme, { max: number; min: number; tiles: number }> = {
  buildings: { max: 14, min: 14, tiles: 260 }, transportation: { max: 14, min: 8, tiles: 100 }, base: { max: 13, min: 8, tiles: 100 },
};

let archives: Promise<Record<Theme, PMTiles>> | undefined;
/** Overture hält nur die letzten Ausgaben vor, deshalb wird die neueste zur Laufzeit ermittelt. */
const open = () => (archives ??= (async () => {
  const r = await fetch(`${BUCKET}?list-type=2&delimiter=/&prefix=tiles/`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const releases = [...(await r.text()).matchAll(/<Prefix>(tiles\/\d{4}-[^<]+\/)<\/Prefix>/g)].map((m) => m[1]).sort().reverse();
  for (const rel of releases) {
    const a = Object.fromEntries((Object.keys(THEMES) as Theme[]).map((t) => [t, new PMTiles(new FetchSource(`${BUCKET}${rel}${t}.pmtiles`))])) as Record<Theme, PMTiles>;
    try { await Promise.all(Object.values(a).map((x) => x.getHeader())); return a; } catch { /* Ausgabe noch unvollständig: vorherige nehmen */ }
  }
  throw new Error('keine Ausgabe gefunden');
})().catch((e) => { archives = undefined; throw e; }));

interface Flag { values?: string[]; between?: [number, number] | null }
const flags = (v: Props[string]): Flag[] => { try { return typeof v === 'string' ? JSON.parse(v) as Flag[] : []; } catch { return []; } };
const srcTag = (p: Props, k: string): string | undefined => { try { return typeof p.source_tags === 'string' ? (JSON.parse(p.source_tags) as Tags)[k] : undefined; } catch { return undefined; } };

const LAND: Record<string, [string, string]> = {
  forest: ['natural', 'wood'], wood: ['natural', 'wood'], glacier: ['natural', 'glacier'], bare_rock: ['natural', 'bare_rock'], rock: ['natural', 'rock'],
  scree: ['natural', 'scree'], shingle: ['natural', 'shingle'], sand: ['natural', 'sand'], beach: ['natural', 'beach'], grassland: ['natural', 'grassland'],
  grass: ['landuse', 'grass'], heath: ['natural', 'heath'], scrub: ['natural', 'scrub'], fell: ['natural', 'fell'], wetland: ['natural', 'wetland'],
};
const USE: Record<string, string> = Object.fromEntries([
  ...['meadow', 'grass', 'recreation_ground', 'village_green', 'cemetery', 'allotments', 'farmland', 'vineyard', 'orchard'].map((k) => [k, 'landuse']),
  ...['park', 'garden', 'golf_course', 'pitch'].map((k) => [k, 'leisure']),
]);

/** Übersetzt Overture-Merkmale in OSM-Tags, damit das Ebenen-Register für beide Quellen gilt. */
export function toTags(layer: string, p: Props, type: number): Tags | null {
  const cls = String(p.class ?? ''), sub = String(p.subtype ?? '');
  if (layer === 'building' || layer === 'building_part') {
    if (p.is_underground) return null;
    const t: Tags = { [layer === 'building' ? 'building' : 'building:part']: cls || 'yes' };
    if (Number(p.height) > 0) t.height = String(p.height);
    if (Number(p.num_floors) > 0) t['building:levels'] = String(p.num_floors);
    if (p.roof_shape) {
      t['roof:shape'] = String(p.roof_shape);
      if (Number(p.roof_height) > 0) t['roof:height'] = String(p.roof_height);
      if (p.roof_direction !== undefined) t['roof:direction'] = String(p.roof_direction);
      if (p.roof_orientation) t['roof:orientation'] = String(p.roof_orientation);
    }
    return t;
  }
  if (layer === 'segment') {
    if (sub === 'road') return cls ? { highway: cls + (p.subclass === 'link' ? '_link' : '') } : null;
    const rail: Record<string, string> = { standard_gauge: 'rail', light_rail: 'light_rail', narrow_gauge: 'narrow_gauge', funicular: 'funicular', tram: 'tram' };
    return sub === 'rail' && rail[cls] && !flags(p.rail_flags).some((f) => f.values?.some((v) => /disused|abandoned/.test(v))) ? { railway: rail[cls] } : null;
  }
  if (layer === 'water') {
    if (type === 3) return sub === 'human_made' || cls === 'wastewater' ? null : { natural: 'water' };
    if (type !== 2 || !/^(river|canal|stream)$/.test(cls)) return null;
    const t: Tags = { waterway: cls }, tunnel = srcTag(p, 'tunnel');
    if (tunnel) t.tunnel = tunnel;
    return t;
  }
  if (layer === 'infrastructure') {
    const width: Tags = Number(p.width) > 0 ? { width: String(p.width) } : {};
    if (sub === 'bridge') {
      // Brückenabschnitte liegen hier als eigene Linien vor; `only` = nur Fahrbahn, die Straße selbst kommt aus den Verkehrsdaten
      const highway = srcTag(p, 'highway'), railway = srcTag(p, 'railway');
      return type === 2 && cls !== 'bridge_support' && (highway || railway) ? { bridge: 'only', ...(highway ? { highway } : { railway: railway! }), ...(srcTag(p, 'service') && { service: srcTag(p, 'service')! }) } : null;
    }
    if (sub === 'airport') return type === 3 && cls === 'apron' ? { aeroway: 'apron' } : type === 2 && /^(runway|taxiway)$/.test(cls) ? { aeroway: cls, ...width } : null;
    if (sub === 'aerialway') return type === 2 ? { aerialway: cls } : null;
    if (sub === 'pier' || cls === 'breakwater') return type === 1 ? null : { man_made: sub === 'pier' ? 'pier' : 'breakwater', ...width, ...(type === 3 && { area: 'yes' }) };
    return type === 3 && cls === 'parking' ? { amenity: 'parking' } : null;
  }
  if (type !== 3) return null;
  if (layer === 'land') return LAND[cls] ? { [LAND[cls][0]]: LAND[cls][1] } : null;
  if (layer === 'land_use') return USE[cls] ? { [USE[cls]]: cls } : null;
  return null;
}

/** Entfernt Tunnelabschnitte (Anteile 0–1 der Gesamtlänge); `whole` = Linie liegt vollständig in der Kachel. */
export function withoutTunnels(line: Pt[], fl: Flag[], whole: boolean): Pt[][] {
  const cuts = fl.filter((f) => f.values?.includes('is_tunnel')).map((f) => f.between ?? [0, 1] as [number, number]).sort((a, b) => a[0] - b[0]);
  if (!cuts.length) return [line];
  // Angeschnittene Linien haben eine andere Länge als das Original: dann entscheidet der größere Anteil.
  if (!whole) return cuts.reduce((s, c) => s + c[1] - c[0], 0) >= 0.5 ? [] : [line];
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const L = at[at.length - 1] || 1, out: Pt[][] = [];
  const sub = (a: number, b: number) => {
    if (b - a < 1e-6) return;
    const p = (t: number): Pt => { const d = t * L; let i = 1; while (i < at.length - 1 && at[i] < d) i++; const u = (d - at[i - 1]) / (at[i] - at[i - 1] || 1); return [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * u, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * u]; };
    out.push([p(a), ...line.filter((_, i) => at[i] > a * L && at[i] < b * L), p(b)]);
  };
  let a = 0;
  for (const [x, y] of cuts) { if (x > a) sub(a, x); a = Math.max(a, y); }
  sub(a, 1);
  return out;
}

/** Schneidet eine Linie auf das Quadrat 0…e zu, damit sich Nachbarkacheln nicht überlappen. */
export function clipLine(l: Pt[], e: number): Pt[][] {
  const out: Pt[][] = [];
  let cur: Pt[] = [];
  for (let i = 1; i < l.length; i++) {
    const [x, y] = l[i - 1], dx = l[i][0] - x, dy = l[i][1] - y;
    let a = 0, b = 1;
    for (const [q, k] of [[-dx, x], [dx, e - x], [-dy, y], [dy, e - y]]) {
      if (q === 0) { if (k < 0) b = -1; } else if (q < 0) a = Math.max(a, k / q); else b = Math.min(b, k / q);
    }
    if (a >= b) { if (cur.length > 1) out.push(cur); cur = []; continue; }
    if (!cur.length) cur.push([x + dx * a, y + dy * a]);
    cur.push([x + dx * b, y + dy * b]);
    if (b < 1) { out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}

/** `cut`: Strecke mit Teiltunneln, die über die Kachel hinausläuft; `exits` nennt die Nachbarkacheln, in denen es weitergeht. */
interface Piece { id: string; tags: Tags; peak?: Peak; /** Art des Gewässers */ water?: string; polygons?: Pt[][][]; lines?: Pt[][]; cut?: Flag[]; exits?: [number, number][] }

/** Fügt gleich gerichtete Kachelstücke wieder zur ganzen Strecke zusammen; null, wenn Teile fehlen. */
export function stitch(parts: Pt[][], tol = 2e-5): Pt[][] | null {
  const near = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < tol && Math.abs(a[1] - b[1]) < tol, rest = [...parts];
  const line = [...(rest.shift() ?? [])];
  while (rest.length) {
    const i = rest.findIndex((q) => near(q[0], line[line.length - 1])), j = i < 0 ? rest.findIndex((q) => near(q[q.length - 1], line[0])) : -1;
    if (i >= 0) line.push(...rest.splice(i, 1)[0].slice(1)); else if (j >= 0) line.unshift(...rest.splice(j, 1)[0].slice(0, -1)); else return null;
  }
  return line.length > 1 ? [line] : null;
}
const cache = new Map<string, Promise<Piece[]>>();
const WANT: Record<Theme, string[]> = { buildings: ['building', 'building_part'], transportation: ['segment'], base: ['water', 'land', 'land_use', 'infrastructure'] };

function tile(a: PMTiles, theme: Theme, z: number, x: number, y: number): Promise<Piece[]> {
  const key = `${theme}/${z}/${x}/${y}`;
  let t = cache.get(key);
  if (!t) {
    t = (async () => {
      let data: ArrayBuffer | undefined;
      for (let i = 0; ; i++) {
        try { data = (await a.getZxy(z, x, y))?.data; break; } catch (e) { if (i >= 2) throw e; await new Promise((r) => setTimeout(r, 600 * (i + 1))); }
      }
      if (!data) return [];
      const vt = new VectorTile(new PbfReader(new Uint8Array(data))), out: Piece[] = [], size = WORLD / 2 ** z;
      for (const name of WANT[theme]) {
        const L = vt.layers[name];
        for (let i = 0; i < (L?.length ?? 0); i++) {
          const f = L.feature(i), p = f.properties as Props, tags = toTags(name, p, f.type), e = f.extent;
          const ll = ([u, v]: Pt): Pt => [lonOf(-WORLD / 2 + (x + u / e) * size), latOf(WORLD / 2 - (y + v / e) * size)];
          if (f.type === 1 && /^(peak|volcano)$/.test(String(p.class)) && Number(p.elevation) > 0) {
            const q = f.loadGeometry()[0][0], [lon, lat] = ll([q.x, q.y]);
            out.push({ id: String(p.id), tags: {}, peak: { name: String(p['@name'] ?? 'Gipfel'), lon, lat, ele: Number(p.elevation) } });
          }
          if (!tags) continue;
          const g = f.loadGeometry().map((r) => r.map((q): Pt => [q.x, q.y])), id = String(p.id ?? `${key}/${name}/${i}`);
          if (f.type === 2) {
            const fl = [...flags(p.road_flags), ...flags(p.rail_flags)];
            const whole = g.every((l) => l.every(([u, v]) => u >= 0 && v >= 0 && u <= e && v <= e));
            if (!whole && fl.some((q) => q.values?.includes('is_tunnel') && q.between)) {
              const inner = g.flatMap((l) => clipLine(l, e)), exits: [number, number][] = [];
              for (const l of inner) for (const [u, v] of [l[0], l[l.length - 1]]) { if (u < 0.01) exits.push([-1, 0]); if (u > e - 0.01) exits.push([1, 0]); if (v < 0.01) exits.push([0, -1]); if (v > e - 0.01) exits.push([0, 1]); }
              if (inner.length) out.push({ id, tags, lines: inner.map((l) => l.map(ll)), cut: fl, exits });
              continue;
            }
            const lines = g.flatMap((l) => withoutTunnels(l, fl, l.every(([u, v]) => u >= 0 && v >= 0 && u <= e && v <= e))).flatMap((l) => clipLine(l, e)).map((l) => l.map(ll));
            if (lines.length) out.push({ id, tags, lines });
          } else if (f.type === 3) {
            // Kachelformat: Außenringe und Löcher unterscheiden sich im Umlaufsinn
            const polygons: Pt[][][] = [];
            for (const r of g) {
              let s = 0;
              for (let k = 0, j = r.length - 1; k < r.length; j = k++) s += (r[j][0] - r[k][0]) * (r[k][1] + r[j][1]);
              if (s > 0 || !polygons.length) polygons.push([r.map(ll)]); else polygons[polygons.length - 1].push(r.map(ll));
            }
            out.push({ id, tags, polygons, ...(name === 'water' && { water: String(p.subtype) }) });
          }
        }
      }
      return out;
    })();
    t.catch(() => cache.delete(key));
    cache.set(key, t);
    if (cache.size > 700) cache.delete(cache.keys().next().value!);
  }
  return t;
}

const FREEMAP = 'https://tiles.openfreemap.org/planet';
export const RACE_CREDIT = 'Rennstrecken: OpenFreeMap © OpenMapTiles, Daten von OpenStreetMap, https://openfreemap.org';
let freemap: Promise<string> | undefined;
/** Rennstrecken fehlen in Overture. Die Kacheln von OpenFreeMap (OpenStreetMap-Daten) führen sie als eigene Straßenklasse. */
export async function loadRaceways(p: Params): Promise<OsmElement[]> {
  try {
    const url = await (freemap ??= fetch(FREEMAP, { signal: AbortSignal.timeout(10000) }).then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return ((await r.json()) as { tiles: string[] }).tiles[0]; }).catch((e) => { freemap = undefined; throw e; }));
    const F = new Frame(p), L = layout(p), [s, w, n, e] = F.geoBounds(L.width * 1.02, L.height * 1.02), out: OsmElement[] = [];
    for (let z = 14; z >= 10; z--) {
      const size = WORLD / 2 ** z, x0 = Math.floor((mercX(w) + WORLD / 2) / size), x1 = Math.floor((mercX(e) + WORLD / 2) / size), y0 = Math.floor((WORLD / 2 - mercY(n)) / size), y1 = Math.floor((WORLD / 2 - mercY(s)) / size);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 36 && z > 10) continue;
      const jobs: Promise<void>[] = [];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push((async () => {
        const r = await fetch(url.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), { signal: AbortSignal.timeout(15000) }); if (r.status === 404 || r.status === 204) return; if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const T = new VectorTile(new PbfReader(new Uint8Array(await r.arrayBuffer()))).layers.transportation;
        for (let i = 0; i < (T?.length ?? 0); i++) {
          const f = T.feature(i), q = f.properties, E = f.extent; if (q.class !== 'raceway' || f.type !== 2) continue;
          const lines = f.loadGeometry().flatMap((l) => clipLine(l.map((c): Pt => [c.x, c.y]), E)).map((l) => l.map(([u, v]): Pt => [lonOf(-WORLD / 2 + (x + u / E) * size), latOf(WORLD / 2 - (y + v / E) * size)]));
          if (lines.length) out.push({ type: 'way', id: -1 - out.length, tags: { highway: 'raceway', ...(q.brunnel === 'bridge' && { bridge: 'yes' }), ...(q.brunnel === 'tunnel' && { tunnel: 'yes' }) }, lines });
        }
      })());
      await Promise.all(jobs); break;
    }
    return out;
  } catch (e) { console.warn('OpenFreeMap', e); return raceFromOsm(p); }
}

const PEAK_TILES = 160;
/** Gipfel mit bekannter Höhe; sie stehen nur in der feinsten Zoomstufe. null = Ausschnitt zu groß. */
export async function loadPeaks(p: Params): Promise<Peak[] | null> {
  const L = layout(p), [s, w, n, e] = new Frame(p).geoBounds(L.width * 1.05, L.height * 1.05), z = THEMES.base.max, q = 2 ** z / WORLD;
  const x0 = Math.floor((mercX(w) + WORLD / 2) * q), x1 = Math.floor((mercX(e) + WORLD / 2) * q), y0 = Math.floor((WORLD / 2 - mercY(n)) * q), y1 = Math.floor((WORLD / 2 - mercY(s)) * q);
  if ((x1 - x0 + 1) * (y1 - y0 + 1) > PEAK_TILES) return null;
  const a = await open(), jobs: [number, number][] = [], out = new Map<string, Peak>();
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([x, y]);
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let j; (j = jobs.pop());) for (const o of await tile(a.base, 'base', z, j[0], j[1])) if (o.peak) out.set(o.id, o.peak);
  }));
  // feste Reihenfolge, damit Vorschau und Export dieselben Turmformen ergeben
  return [...out].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, o]) => o);
}

/** Gewässerflächen im Rechteck [Süd, West, Nord, Ost], unabhängig von den eingeschalteten Ebenen */
export async function loadWaters([s, w, n, e]: [number, number, number, number], progress: (f: number) => void = () => {}): Promise<Waters> {
  const T = THEMES.base, jobs: [number, number, number][] = [], out: Waters = { ocean: [], lake: [], river: [] };
  for (let z = T.max; ; z--) {
    const q = 2 ** z / WORLD, x0 = Math.floor((mercX(w) + WORLD / 2) * q), x1 = Math.floor((mercX(e) + WORLD / 2) * q), y0 = Math.floor((WORLD / 2 - mercY(n)) * q), y1 = Math.floor((WORLD / 2 - mercY(s)) * q);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 36 && z > T.min) continue;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push([z, x, y]);
    break;
  }
  const a = await open(), all = jobs.length; let done = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let j; (j = jobs.pop());) {
      for (const q of await tile(a.base, 'base', ...j)) if (q.water && q.polygons) (q.water === 'ocean' ? out.ocean : /^(lake|reservoir)$/.test(q.water) ? out.lake : /^(river|canal|stream|water)$/.test(q.water) ? out.river : []).push(...q.polygons);
      progress(++done / all);
    }
  }));
  return out;
}

export async function loadOverture(p: Params, progress: (s: string, f: number) => void): Promise<OsmElement[]> {
  const F = new Frame(p), L = layout(p), ids = activeLayers(p, F.n).map((l) => l.id);
  const themes = (Object.keys(THEMES) as Theme[]).filter((t) => (t === 'buildings' ? ids.includes('building') : t === 'transportation' ? ids.some((i) => ['road', 'rail', 'tram'].includes(i)) : (p.bridges !== 'flat' && p.terrain) || ids.some((i) => !['building', 'raceway', 'road', 'rail', 'tram'].includes(i))));
  if (!themes.length) return [];
  const [s, w, n, e] = F.geoBounds(L.width * 1.02, L.height * 1.02);
  const jobs: { theme: Theme; z: number; x: number; y: number }[] = [];
  for (const theme of themes) {
    const T = THEMES[theme];
    // Fußwege und Zufahrten gibt es nur in der feinsten Stufe
    for (let z = T.max; ; z--) {
      const q = 2 ** z / WORLD, x0 = Math.floor((mercX(w) + WORLD / 2) * q), x1 = Math.floor((mercX(e) + WORLD / 2) * q), y0 = Math.floor((WORLD / 2 - mercY(n)) * q), y1 = Math.floor((WORLD / 2 - mercY(s)) * q);
      const count = (x1 - x0 + 1) * (y1 - y0 + 1);
      if (count > T.tiles && z > (theme === 'transportation' && detailOf(p, F.n) >= 6 ? T.max : T.min)) continue;
      if (count > T.tiles) throw new RangeError(`Der Ausschnitt ist für ${theme === 'buildings' ? 'Gebäude' : 'diese Ebenen'} zu groß. Ausschnitt verkleinern oder ${theme === 'buildings' ? 'Gebäude ausschalten' : 'weniger Straßendetail wählen'}.`);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push({ theme, z, x, y });
      break;
    }
  }
  progress('Kartendaten laden (Overture)', 0);
  const a = await open(), byId = new Map<string, OsmElement>();
  let done = 0, next = 0;
  const parts: Piece[][] = new Array(jobs.length);
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (next < jobs.length) {
      const i = next++, j = jobs[i];
      parts[i] = await tile(a[j.theme], j.theme, j.z, j.x, j.y);
      progress('Kartendaten laden (Overture)', ++done / jobs.length);
    }
  }));
  // Strecken mit Teiltunneln: fehlende Kacheln nachladen (begrenzt), zusammensetzen, Tunnel herausschneiden
  const open2 = new Map<string, { tags: Tags; cut: Flag[]; lines: Pt[][] }>(), seen = new Set(jobs.map((j) => `${j.z}/${j.x}/${j.y}/${j.theme}`));
  let front = parts.flatMap((list, i) => list.filter((q) => q.cut).map((q) => ({ q, j: jobs[i] })));
  for (let round = 0, budget = 60; front.length; round++) {
    const more = new Map<string, typeof jobs[number]>(), ids2 = new Set<string>();
    for (const { q, j } of front) {
      const o = open2.get(q.id);
      if (o) o.lines.push(...q.lines!); else open2.set(q.id, { tags: q.tags, cut: q.cut!, lines: [...q.lines!] });
      for (const [dx, dy] of q.exits!) { const k = `${j.z}/${j.x + dx}/${j.y + dy}/${j.theme}`; if (!seen.has(k)) { more.set(k, { ...j, x: j.x + dx, y: j.y + dy }); } ids2.add(q.id); }
    }
    if (round >= 12 || more.size > budget) break;
    budget -= more.size;
    const next = await Promise.all([...more].map(async ([k, j]) => { seen.add(k); return (await tile(a[j.theme], j.theme, j.z, j.x, j.y)).filter((q) => q.cut && ids2.has(q.id)).map((q) => ({ q, j })); }));
    front = next.flat();
  }
  const kx = Math.cos((p.lat * Math.PI) / 180);
  const rebuilt: Piece[] = [...open2].map(([id, o]) => {
    const line = stitch(o.lines), flat = (l: Pt[]) => l.map(([x, y]): Pt => [x * kx, y]);
    const lines = (line ?? o.lines).flatMap((l) => withoutTunnels(flat(l), o.cut, !!line)).map((l) => l.map(([x, y]): Pt => [x / kx, y]));
    return { id, tags: o.tags, lines };
  }).filter((q) => q.lines.length);
  // Dasselbe Objekt aus mehreren Kacheln wieder zusammenführen
  for (const list of [...parts, rebuilt]) for (const q of list) {
    if (q.cut || q.peak) continue;
    const key = q.id + (q.lines ? 'l' : 'p'), el = byId.get(key);
    if (!el) byId.set(key, { type: 'way', id: byId.size, tags: q.tags, polygons: q.polygons && [...q.polygons], lines: q.lines && [...q.lines] });
    else { el.polygons?.push(...(q.polygons ?? [])); el.lines?.push(...(q.lines ?? [])); }
  }
  return [...byId.values()];
}
