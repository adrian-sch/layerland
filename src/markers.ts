import { Frame, bboxOf, inRing, type Pt } from './geo';
import type { Area } from './osm';
import type { Params } from './params';

/**
 * Markierungen: ein bestimmtes Haus in eigener Farbe oder ein Symbol an einer Koordinate, wahlweise anstelle des Hauses dort.
 * Im einfarbigen Druck wird jede Markierung wie eine eigene Strecke ein separates Teil zum Einstecken.
 */
export type MarkerKind = 'house' | 'symbol' | 'swap';
export type SymbolId = 'heart' | 'star' | 'pin' | 'home' | 'circle' | 'cross' | 'flag';
export interface Marker { name: string; lat: number; lon: number; kind: MarkerKind; symbol: SymbolId; /** größtes Maß in mm */ size: number; /** Höhe über dem Boden in mm */ height: number; color: string; on: boolean }
/** Für den Aufbau vorbereitet; `rings` in Modell-mm fehlt bei eingefärbten Häusern */
export interface Mark { id: string; name: string; color: string; at: Pt; height: number; rings?: Pt[][]; houses: Set<Area> }

export const SYMBOLS: Record<SymbolId, string> = { heart: 'Herz', star: 'Stern', pin: 'Kartennadel', home: 'Haus', circle: 'Kreis', cross: 'Kreuz', flag: 'Fahne' };

const TAU = 2 * Math.PI, arc = (x: number, y: number, r: number, from: number, to: number, n: number): Pt[] => Array.from({ length: n + 1 }, (_, i) => { const a = from + ((to - from) * i) / n; return [x + r * Math.cos(a), y + r * Math.sin(a)]; });
const RAW: Record<SymbolId, () => Pt[][]> = {
  // Quadrat auf der Spitze mit zwei Halbkreisen: gerade Seiten, unten rechtwinklig
  heart: () => [[[0, 0], ...arc(Math.SQRT1_2, 3 * Math.SQRT1_2, 1, -TAU / 8, (3 * TAU) / 8, 32), ...arc(-Math.SQRT1_2, 3 * Math.SQRT1_2, 1, TAU / 8, (5 * TAU) / 8, 32).slice(1)]],
  star: () => [Array.from({ length: 10 }, (_, i): Pt => { const r = i % 2 ? 0.45 : 1, a = Math.PI / 2 + (i * TAU) / 10; return [r * Math.cos(a), r * Math.sin(a)]; })],
  // Tropfen mit Loch; die Spitze liegt auf der Koordinate
  pin: () => [[[0, 0], ...arc(0, 1.7, 1, -0.63, Math.PI + 0.63, 36)], arc(0, 1.7, 0.42, TAU, TAU / 24, 23)],
  home: () => [[[-0.72, -0.9], [0.72, -0.9], [0.72, 0], [1, 0], [0, 0.95], [-1, 0], [-0.72, 0]]],
  circle: () => [arc(0, 0, 1, 0, TAU * (47 / 48), 47)],
  cross: () => [[[-0.28, -1], [0.28, -1], [0.28, 0.1], [0.75, 0.1], [0.75, 0.6], [0.28, 0.6], [0.28, 1.1], [-0.28, 1.1], [-0.28, 0.6], [-0.75, 0.6], [-0.75, 0.1], [-0.28, 0.1]]],
  flag: () => [[[-0.13, 0], [0.13, 0], [0.13, 0.9], [1.35, 1.45], [0.13, 2], [-0.13, 2]]],
};
/** Umriss mit größtem Maß `size` um die Koordinate; Nadel und Fahne stehen mit dem Fuß darauf */
export function symbolRings(id: SymbolId, size: number, [x, y]: Pt = [0, 0]): Pt[][] {
  const raw = (RAW[id] ?? RAW.heart)(), b = bboxOf(raw.flat()), f = size / Math.max(b.x1 - b.x0, b.y1 - b.y0), foot = id === 'pin' || id === 'flag', cx = foot ? 0 : (b.x0 + b.x1) / 2, cy = foot ? 0 : (b.y0 + b.y1) / 2;
  return raw.map((r) => r.map(([u, v]): Pt => [x + (u - cx) * f, y + (v - cy) * f]));
}

const inside = (x: number, y: number, a: Area) => x >= a.bbox.x0 && x <= a.bbox.x1 && y >= a.bbox.y0 && y <= a.bbox.y1 && (a.parts ?? [a.rings]).some((g) => g.reduce((c, r) => c !== inRing(x, y, r), false));
const edge = (x: number, y: number, a: Area) => Math.min(...a.rings.flatMap((r) => r.map(([u, v], i) => { const [s, t] = r[(i + 1) % r.length], dx = s - u, dy = t - v, k = Math.max(0, Math.min(1, ((x - u) * dx + (y - v) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(x - u - k * dx, y - v - k * dy); })));
/** Alle Teile des Hauses an der Stelle; steht dort keins, das nächste im Umkreis von 8 m */
export function houseAt(p: Params, areas: Area[], [x, y]: Pt): Set<Area> {
  const reach = 8000 / new Frame(p).n; let hit = areas.filter((a) => inside(x, y, a));
  if (!hit.length) {
    const near = areas.filter((a) => a.bbox.x0 < x + reach && a.bbox.x1 > x - reach && a.bbox.y0 < y + reach && a.bbox.y1 > y - reach).map((a) => ({ a, d: edge(x, y, a) })).filter((q) => q.d < reach).sort((a, b) => a.d - b.d)[0];
    if (!near) return new Set(); hit = [near.a];
  }
  const keys = new Set(hit.map((a) => a.whole ?? a.shell?.all).filter((k) => k)), out = new Set(hit);
  for (const a of areas) {
    const key = a.whole ?? a.shell?.all; if (key && keys.has(key)) { out.add(a); continue; }
    // Teile ohne gemeinsamen Umriss, die auf dem Haus sitzen
    const m: Pt = [(a.bbox.x0 + a.bbox.x1) / 2, (a.bbox.y0 + a.bbox.y1) / 2]; if (!out.has(a) && hit.some((h) => inside(m[0], m[1], h)) && inside(m[0], m[1], a)) out.add(a);
  }
  return out;
}

/** Bereitet die Markierungen vor und nimmt ersetzte Häuser aus der Karte. */
export function placeMarks(p: Params, building: Area[] | undefined): { marks: Mark[]; building: Area[] | undefined; notes: string[] } {
  const F = new Frame(p), notes: string[] = [], marks: Mark[] = [], used = new Set<Area>(); let left = building;
  (p.markers ?? []).filter((m) => m.on).forEach((m, i) => {
    const at = F.toModel(m.lon, m.lat), id = `mark${i + 1}`, base = { id, name: m.name, color: m.color, at, height: m.height };
    const houses = m.kind === 'symbol' ? new Set<Area>() : houseAt(p, (left ?? []).filter((a) => !used.has(a)), at);
    if (m.kind === 'house') {
      if (!houses.size) { notes.push(building ? `„${m.name}“: An dieser Stelle kennt die Karte kein Haus.` : `„${m.name}“: Dafür muss die Ebene „Gebäude“ eingeschaltet sein.`); return; }
      houses.forEach((a) => used.add(a)); marks.push({ ...base, houses });
    } else {
      if (houses.size) left = left!.filter((a) => !houses.has(a)); else if (m.kind === 'swap') notes.push(`„${m.name}“: Dort steht kein Haus, das Symbol steht einfach auf dem Gelände.`);
      marks.push({ ...base, houses: new Set(), rings: symbolRings(m.symbol, m.size, at) });
    }
  });
  return { marks, building: left, notes };
}
