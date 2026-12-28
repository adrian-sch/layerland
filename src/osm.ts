import { LAYERS, autoRoadDetail, type Tags } from './layers';
import { Frame, bboxOf, inRing, layout, signedArea, simplify, type BBox, type Pt } from './geo';
import type { Params } from './params';
import { roofOf, type Roof } from './roofs';
import type { Landmark } from './landmarks';
import type { Shell } from './lod2';
import type { Deck, Span } from './bridges';
import type { Mark } from './markers';

interface LL { lat: number; lon: number }
export interface OsmElement {
  type: 'node' | 'way' | 'relation'; id: number; tags?: Tags; geometry?: (LL | null)[];
  /** Overture: Flächen bzw. Linien als [lon, lat], schon zu Ringen sortiert */
  polygons?: Pt[][][]; lines?: Pt[][];
  members?: { type: string; role: string; geometry?: (LL | null)[] }[];
}
/** Fläche: Ringe nach Gerade-Ungerade-Regel; bei nur einem Ring gegen den Uhrzeigersinn. */
export interface Area { rings: Pt[][]; /** aus mehreren Kacheln: einzeln auswerten, dann vereinigen */ parts?: Pt[][][]; bbox: BBox; height?: number; roof?: Roof; landmark?: Landmark; /** amtliche Dachflächen */ shell?: Shell; /** gemeinsamer Schlüssel aller Teile eines Hauses */ whole?: object }
export interface Line { pts: Pt[]; width: number; bbox: BBox; /** Bach */ minor?: boolean }
export interface Features { areas: Record<string, Area[]>; lines: Record<string, Line[]>; notes: string[]; /** Brücken aus den Kartendaten und die daraus gebauten Fahrbahnen */ spans?: Span[]; decks?: Deck[]; marks?: Mark[] }

export const MAX_BUILDING_SCALE = 60000;
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const cache = new Map<string, OsmElement[]>();

export const activeLayers = (p: Params, n: number) =>
  LAYERS.filter((l) => p.layers[l.id]?.on && !(l.id === 'building' && n > MAX_BUILDING_SCALE));
export const detailOf = (p: Params, n: number) => p.roadDetail || autoRoadDetail(n);

export function buildQueries(p: Params): string[] {
  const F = new Frame(p), L = layout(p), layers = activeLayers(p, F.n);
  if (!layers.length) return [];
  const [s, w, n, e] = F.geoBounds(L.width * 1.02, L.height * 1.02);
  const kmY = (n - s) * 111.3, kmX = (e - w) * 111.3 * Math.cos((((s + n) / 2) * Math.PI) / 180);
  const ids = layers.map((l) => l.id);
  const side = ids.includes('building') ? 5 : ids.includes('road') && detailOf(p, F.n) >= 5 ? 12 : 40;
  const nx = Math.ceil(kmX / side), ny = Math.ceil(kmY / side);
  if (nx * ny > 36) {
    throw new Error(`Der Ausschnitt ist für diese Ebenen zu groß (${Math.round(kmX)} × ${Math.round(kmY)} km). Ausschnitt verkleinern oder ${ids.includes('building') ? 'Gebäude ausschalten' : 'Straßendetails reduzieren'}.`);
  }
  const filters = layers.flatMap((l) => l.query(detailOf(p, F.n), F.n));
  const out: string[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const b = [s + ((n - s) * j) / ny, w + ((e - w) * i) / nx, s + ((n - s) * (j + 1)) / ny, w + ((e - w) * (i + 1)) / nx].map((v) => v.toFixed(5));
    out.push(`[out:json][timeout:120][bbox:${b.join(',')}];(${filters.map((f) => f + ';').join('')});out geom;`);
  }
  return out;
}

async function runQuery(q: string, note: (s: string) => void): Promise<OsmElement[]> {
  const hit = cache.get(q);
  if (hit) return hit;
  let last = '', wait = 0;
  for (let attempt = 0; attempt < SERVERS.length * 5; attempt++) {
    const url = SERVERS[attempt % SERVERS.length];
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 150000);
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: ctl.signal });
      // Bei Überlastung die vom Server genannte Pause einhalten (höchstens 30 s).
      wait = r.status === 429 ? Math.min(30, Number(r.headers.get('Retry-After')) || 10) * 1000 : 0;
      if (!r.ok) throw new Error(r.status === 429 ? 'Server ausgelastet (429)' : `HTTP ${r.status}`);
      const j = await r.json() as { elements: OsmElement[]; remark?: string };
      // Overpass meldet Abbrüche mit Status 200 und einem remark; die Daten wären unvollständig.
      if (j.remark && /error/i.test(j.remark)) throw new Error('Abfrage auf dem Server abgebrochen');
      cache.set(q, j.elements);
      return j.elements;
    } catch (e) {
      if (e instanceof TypeError) wait = 0;
      last = (e as Error).name === 'AbortError' ? 'Zeitüberschreitung' : (e as Error).message;
      note(`${new URL(url).hostname}: ${last} – nächster Versuch`);
      await new Promise((r) => setTimeout(r, Math.max(wait, Math.min(8000, 1000 * (attempt + 1)))));
    } finally { clearTimeout(timer); }
  }
  throw new Error(`OpenStreetMap-Daten konnten nicht geladen werden: ${last}. Später erneut versuchen oder den Ausschnitt verkleinern.`);
}

/** Rennstrecken direkt von OpenStreetMap; nur Reserve, weil die Server oft überlastet sind. */
export async function raceFromOsm(p: Params): Promise<OsmElement[]> {
  const F = new Frame(p), L = layout(p), box = F.geoBounds(L.width * 1.02, L.height * 1.02).map((v) => v.toFixed(5)).join(','), q = `[out:json][timeout:15];way["highway"="raceway"](${box});out tags geom;`;
  if (cache.has(q)) return cache.get(q)!;
  let last: unknown;
  for (const url of SERVERS) try {
    const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: q }), signal: AbortSignal.timeout(15000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j = await r.json() as { elements: OsmElement[]; remark?: string }; if (j.remark && /error/i.test(j.remark)) throw new Error(j.remark);
    cache.set(q, j.elements); return j.elements;
  } catch (e) { last = e; }
  throw last;
}

export async function loadOsm(p: Params, progress: (s: string, f: number) => void): Promise<OsmElement[]> {
  const queries = buildQueries(p), seen = new Map<string, OsmElement>();
  for (let i = 0; i < queries.length; i++) {
    const label = `OpenStreetMap laden${queries.length > 1 ? ` (${i + 1}/${queries.length})` : ''}`;
    progress(label, i / queries.length);
    for (const el of await runQuery(queries[i], (s) => progress(s, i / queries.length))) seen.set(el.type + el.id, el);
  }
  return [...seen.values()];
}

const DEFAULT_H: Record<string, number> = {
  garage: 3, garages: 3, shed: 3, hut: 3, kiosk: 3, carport: 3, roof: 4, greenhouse: 4, house: 8, detached: 8, bungalow: 5,
  semidetached_house: 8, terrace: 9, apartments: 14, residential: 11, office: 15, commercial: 12, retail: 8, industrial: 9,
  warehouse: 9, church: 20, cathedral: 35, chapel: 10, hotel: 16, hospital: 16, school: 11, university: 15,
};
export function buildingHeight(t: Tags): number {
  const raw = t.height ?? t['building:height'];
  const m = raw ? parseFloat(raw.replace(',', '.')) * (/ft|'/.test(raw) ? 0.3048 : 1) : NaN;
  if (m > 0) return m;
  const lv = parseFloat(t['building:levels']);
  if (lv > 0) return lv * 3.1 + (parseFloat(t['roof:levels']) || 0) * 2.5 + 1;
  return DEFAULT_H[t.building] ?? DEFAULT_H[t['building:part']] ?? 9;
}

const same = (a: Pt, b: Pt) => a[0] === b[0] && a[1] === b[1];

/** Verkettet offene Wege zu Ringen. Gibt geschlossene Ringe und Reststücke zurück. */
export function assemble(ways: Pt[][], keepDirection = false): { closed: Pt[][]; open: Pt[][] } {
  const closed: Pt[][] = [], open: Pt[][] = [], rest: Pt[][] = [];
  for (const w of ways) if (w.length > 1) (w.length > 3 && same(w[0], w[w.length - 1]) ? closed : rest).push(w);
  const key = (p: Pt) => p[0] + ',' + p[1];
  const starts = new Map<string, Set<Pt[]>>();
  const reg = (w: Pt[], add: boolean) => {
    for (const k of keepDirection ? [key(w[0])] : [key(w[0]), key(w[w.length - 1])]) {
      let s = starts.get(k); if (!s) starts.set(k, (s = new Set()));
      if (add) s.add(w); else s.delete(w);
    }
  };
  rest.forEach((w) => reg(w, true));
  // Bei gerichteten Linien zuerst an echten Anfängen beginnen, sonst zerfällt eine Kette in Stücke.
  const ends = new Set(rest.map((w) => key(w[w.length - 1])));
  const order = keepDirection ? [...rest].sort((a, b) => Number(ends.has(key(a[0]))) - Number(ends.has(key(b[0])))) : rest;
  const used = new Set<Pt[]>();
  for (const w of order) {
    if (used.has(w)) continue;
    used.add(w); reg(w, false);
    const ring = [...w];
    while (!same(ring[0], ring[ring.length - 1])) {
      const tail = ring[ring.length - 1], next = starts.get(key(tail))?.values().next().value as Pt[] | undefined;
      if (!next) break;
      used.add(next); reg(next, false);
      ring.push(...(same(next[0], tail) ? next : [...next].reverse()).slice(1));
    }
    (ring.length > 3 && same(ring[0], ring[ring.length - 1]) ? closed : open).push(ring);
  }
  return { closed, open };
}

/** Meeresflächen aus Küstenlinien (Land liegt links, Wasser rechts), geschlossen entlang des Rechtecks b. */
export function seaFromCoast(ways: Pt[][], b: BBox): Pt[][] {
  const { closed, open } = assemble(ways, true);
  const W = b.x1 - b.x0, H = b.y1 - b.y0, per = 2 * (W + H);
  const inside = (p: Pt) => p[0] > b.x0 && p[0] < b.x1 && p[1] > b.y0 && p[1] < b.y1;
  const pos = ([x, y]: Pt) => { // Umlauf im Uhrzeigersinn ab links unten
    const d = [x - b.x0, b.y1 - y, b.x1 - x, y - b.y0], m = Math.min(...d);
    return m === d[0] ? y - b.y0 : m === d[1] ? H + x - b.x0 : m === d[2] ? H + W + b.y1 - y : 2 * H + W + b.x1 - x;
  };
  const cornersAt: [number, Pt][] = [[0, [b.x0, b.y0]], [H, [b.x0, b.y1]], [H + W, [b.x1, b.y1]], [2 * H + W, [b.x1, b.y0]]];
  const rings: Pt[][] = [], chains: Pt[][] = [];
  const clip = (line: Pt[]) => {
    let cur: Pt[] = [];
    for (let i = 1; i < line.length; i++) {
      const p = line[i - 1], q = line[i], d = [q[0] - p[0], q[1] - p[1]];
      let t0 = 0, t1 = 1;
      for (const [a, k] of [[-d[0], p[0] - b.x0], [d[0], b.x1 - p[0]], [-d[1], p[1] - b.y0], [d[1], b.y1 - p[1]]]) {
        if (a === 0) { if (k < 0) t1 = -1; } else if (a < 0) t0 = Math.max(t0, k / a); else t1 = Math.min(t1, k / a);
      }
      if (t0 >= t1) continue;
      const at = (t: number): Pt => [p[0] + d[0] * t, p[1] + d[1] * t];
      if (!cur.length) cur.push(at(t0));
      cur.push(at(t1));
      if (t1 < 1) { chains.push(cur); cur = []; }
    }
    if (cur.length > 1) chains.push(cur);
  };
  for (const r of closed) {
    if (r.every(inside)) { rings.push(r); continue; }
    const s = r.findIndex((p) => !inside(p)); // außen beginnen, damit keine Kette mittendrin startet
    clip([...r.slice(s), ...r.slice(1, s + 1)]);
  }
  open.forEach(clip);
  // Nur Ketten, die wirklich am Rand beginnen und enden, lassen sich schließen.
  const eps = 1e-6 * (W + H), onEdge = (p: Pt) => Math.min(p[0] - b.x0, b.x1 - p[0], p[1] - b.y0, b.y1 - p[1]) < eps;
  const todo = new Set(chains.filter((c) => onEdge(c[0]) && onEdge(c[c.length - 1])));
  const all = [...todo], incomplete = todo.size < chains.length;
  const sea: Pt[][] = [];
  while (todo.size) {
    const first = todo.values().next().value as Pt[];
    const ring: Pt[] = [];
    for (let c = first; ;) {
      todo.delete(c); ring.push(...c);
      const from = pos(c[c.length - 1]);
      let next = first, best = Infinity;
      for (const o of all) if (o === first || todo.has(o)) {
        const d = (pos(o[0]) - from + per) % per;
        if (d < best) { best = d; next = o; }
      }
      cornersAt.map(([q, pt]) => [(q - from + per) % per, pt] as [number, Pt]).filter(([d]) => d < best).sort((x, y) => x[0] - y[0]).forEach(([, pt]) => ring.push(pt));
      if (next === first) break;
      c = next;
    }
    sea.push(ring);
  }
  if (!sea.length && !incomplete && rings.some((r) => signedArea(r) > 0)) sea.push([[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]]);
  // Ohne Meeresfläche dürfen Inselringe (Land) nicht selbst als Wasser gelten.
  return sea.length ? [...sea, ...rings] : rings.filter((r) => signedArea(r) < 0);
}

const TOL = 0.04; // mm
const MIN_AREA: Record<string, number> = { building: 0.2 };

export function extract(p: Params, els: OsmElement[], fine = false): Features {
  const F = new Frame(p), L = layout(p), layers = activeLayers(p, F.n), d = detailOf(p, F.n), notes: string[] = [];
  if (p.layers.building?.on && F.n > MAX_BUILDING_SCALE) notes.push(`Gebäude wurden weggelassen: Im Maßstab 1:${Math.round(F.n).toLocaleString('de-DE')} wären sie nicht druckbar.`);
  const areas: Record<string, Area[]> = {}, lines: Record<string, Line[]> = {};
  for (const l of layers) { areas[l.id] = []; lines[l.id] = []; }
  const ll = (r: Pt[]) => r.map(([x, y]) => F.toModel(x, y));
  const conv = (g?: (LL | null)[]): Pt[] => (g ?? []).filter((q): q is LL => !!q).map((q) => F.toModel(q.lon, q.lat));
  const ringOf = (r: Pt[]) => { const s = simplify(r, TOL).slice(0, -1); return s.length < 3 ? null : signedArea(s) < 0 ? s.reverse() : s; };
  const parts: Area[] = [], coast: Pt[][] = [], spans: Span[] = [];

  for (const el of els) {
    const t = el.tags;
    if (!t) continue;
    let pts: Pt[][] | null = null, rings: Pt[][] | null = null, pieces: Pt[][][] | undefined;
    for (const l of layers) {
      if (l.area?.(t)) {
        if (!rings && el.polygons) {
          pieces = el.polygons.map((g) => g.map((r) => ringOf(ll(r))).filter((r): r is Pt[] => !!r)).filter((g) => g.length);
          rings = pieces.flat();
        }
        if (!rings) {
          const raw = el.type === 'relation'
            ? assemble((el.members ?? []).filter((m) => m.type === 'way').map((m) => conv(m.geometry))).closed
            : assemble([conv(el.geometry)]).closed;
          rings = raw.map(ringOf).filter((r): r is Pt[] => !!r);
        }
        if (rings.length && rings.reduce((s, r) => Math.max(s, signedArea(r)), 0) >= (fine ? 0.01 : MIN_AREA[l.id] ?? 0.3)) {
          const a: Area = { rings, bbox: bboxOf(rings.flat()) };
          if (pieces && pieces.length > 1) a.parts = pieces;
          if (l.id === 'building') { a.height = buildingHeight(t); if (p.roofs !== 'flat') a.roof = roofOf(t, a.height, p.roofs === 'guess'); }
          (l.id === 'building' && !t.building ? parts : areas[l.id]).push(a);
        }
        continue;
      }
      if (el.type !== 'way' || el.polygons) continue;
      if (l.id === 'water' && t.natural === 'coastline') { coast.push(conv(el.geometry)); continue; }
      const s = l.line?.(t, d, F.n);
      if (s) {
        pts ??= (el.lines ? el.lines.map(ll) : [conv(el.geometry)]).map((q) => simplify(q, TOL));
        const width = Math.max((s.width * 1000) / F.n, (l.minWidth ?? 0.6) * s.weight);
        if (p.bridges !== 'flat' && t.bridge && t.bridge !== 'no' && l.id !== 'lift') for (const q of pts) if (q.length > 1) spans.push({ layer: l.id, pts: q, width });
        if (t.bridge !== 'only') for (const q of pts) if (q.length > 1) lines[l.id].push({ pts: q, width, bbox: bboxOf(q), ...(t.waterway === 'stream' && { minor: true }) });
      }
    }
  }
  if (parts.length) {
    // Besteht ein Gebäude aus Teilen mit eigenen Höhen, ersetzt deren Summe den Gesamtumriss.
    areas.building = areas.building.filter((o) => {
      let sum = 0; const mine: Area[] = [];
      const size = Math.max(...o.rings.map(signedArea)), m = o.rings[0].reduce((s, v) => [s[0] + v[0] / o.rings[0].length, s[1] + v[1] / o.rings[0].length] as Pt, [0, 0] as Pt);
      for (const q of parts) {
        // Doppelt erfasst: Ein mindestens gleich hoher Gebäudeteil umschließt den Umriss, etwa ein Kasten in einer Turmspitze
        if (q.roof && q.height! >= o.height! * 0.99 && q.bbox.x0 <= o.bbox.x0 + 0.1 && q.bbox.x1 >= o.bbox.x1 - 0.1 && q.bbox.y0 <= o.bbox.y0 + 0.1 && q.bbox.y1 >= o.bbox.y1 - 0.1 && signedArea(q.rings[0]) > size * 0.95 && inRing(m[0], m[1], q.rings[0])) return false;
        if (q.bbox.x0 < o.bbox.x0 - 0.1 || q.bbox.x1 > o.bbox.x1 + 0.1 || q.bbox.y0 < o.bbox.y0 - 0.1 || q.bbox.y1 > o.bbox.y1 + 0.1) continue;
        const r = q.rings[0], c = r.reduce((m, v) => [m[0] + v[0] / r.length, m[1] + v[1] / r.length] as Pt, [0, 0] as Pt);
        if (o.rings.some((R) => inRing(c[0], c[1], R))) { sum += signedArea(r); mine.push(q); }
      }
      if (sum < 0.8 * Math.max(...o.rings.map(signedArea))) return true;
      for (const q of mine) q.whole ??= o; return false;
    }).concat(parts);
  }
  if (coast.length) {
    // Genau der Ausschnitt: Die Abfrage reicht etwas weiter, Küstenlinien kreuzen diesen Rand also vollständig.
    const b = { x0: -L.width / 2, y0: -L.height / 2, x1: L.width / 2, y1: L.height / 2 };
    const sea = seaFromCoast(coast, b).map((r) => (same(r[0], r[r.length - 1]) ? r : [...r, r[0]])).map(ringOf).filter((r): r is Pt[] => !!r);
    if (sea.length) areas.water.push({ rings: sea, bbox: bboxOf(sea.flat()) });
  }
  return { areas, lines, notes, spans };
}
