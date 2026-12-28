import { Frame, bboxOf, type BBox, type Pt } from './geo';
import type { Params } from './params';
import { heightAt, type Field } from './terrain';

/** Brückenabschnitt einer Straße oder Bahn aus den Kartendaten, in Modell-mm */
export interface Span { layer: string; pts: Pt[]; width: number }
/** Fahrbahn einer Brücke; z = mm über dem tiefsten Geländepunkt wie im Höhenraster */
export interface Deck { layer: string; pts: Pt[]; z: number[]; width: number; bbox: BBox }

const JOIN = 2.5; // m: so nah liegende Enden gehören zusammen (Kacheln der Kartendaten sind auf etwa 1 m gerundet)
const MIN_RISE = 0.5; // mm: flachere Brücken bleiben als gewöhnliche Linie auf dem Gelände

/**
 * Geländemodelle enthalten keine Brücken. Die Fahrbahn wird deshalb zwischen den Widerlagern gespannt: Deren Höhe steht im Gelände,
 * dazwischen steigt oder fällt sie gleichmäßig, auch über mehrere aneinanderhängende Abschnitte und Verzweigungen.
 * Gebaut wird daraus eine massive Wand ohne Bögen, die sich ohne Stützen drucken lässt.
 */
export function buildDecks(p: Params, field: Field, spans: Span[]): Deck[] {
  const mm = 1000 / new Frame(p).n, tol = Math.max(0.02, JOIN * mm), nodes: { x: number; y: number; ends: { e: number; out: Pt }[]; h: number; fixed: boolean }[] = [], cells = new Map<string, number[]>();
  const node = ([x, y]: Pt) => {
    const a = Math.floor(x / tol), b = Math.floor(y / tol);
    for (let i = a - 1; i <= a + 1; i++) for (let j = b - 1; j <= b + 1; j++) for (const k of cells.get(`${i},${j}`) ?? []) if (Math.hypot(nodes[k].x - x, nodes[k].y - y) <= tol) return k;
    const c = `${a},${b}`; (cells.get(c) ?? cells.set(c, []).get(c)!).push(nodes.length);
    return nodes.push({ x, y, ends: [], h: 0, fixed: false }) - 1;
  };
  const unit = (a: Pt, b: Pt): Pt => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const edges = spans.filter((s) => s.pts.length > 1).map((s, e) => {
    const n = s.pts.length, at = [0]; for (let i = 1; i < n; i++) at.push(at[i - 1] + Math.hypot(s.pts[i][0] - s.pts[i - 1][0], s.pts[i][1] - s.pts[i - 1][1]));
    const a = node(s.pts[0]), b = node(s.pts[n - 1]);
    nodes[a].ends.push({ e, out: unit(s.pts[1], s.pts[0]) }); nodes[b].ends.push({ e, out: unit(s.pts[n - 2], s.pts[n - 1]) });
    return { s, a, b, at, len: Math.max(1e-3, at[n - 1]) };
  });
  const inside = (x: number, y: number) => x > field.x0 && y > field.y0 && x < field.x0 + (field.nx - 1) * field.step && y < field.y0 + (field.ny - 1) * field.step;
  for (const v of nodes) if (v.ends.length === 1 && inside(v.x, v.y)) {
    // Ein paar Meter hinter dem Ende nachsehen: Die Kante der Böschung liegt oft nicht genau am Brückenende
    const [dx, dy] = v.ends[0].out; v.fixed = true; v.h = Math.max(...[0, 4, 8].map((m) => heightAt(field, v.x + dx * m * mm, v.y + dy * m * mm)));
  }
  // Zusammenhängende Brücken getrennt behandeln
  const group = new Int32Array(nodes.length).fill(-1), groups: number[][] = [];
  for (let i = 0; i < nodes.length; i++) if (group[i] < 0) {
    const list = [i]; group[i] = groups.length;
    for (let k = 0; k < list.length; k++) for (const { e } of nodes[list[k]].ends) for (const o of [edges[e].a, edges[e].b]) if (group[o] < 0) { group[o] = groups.length; list.push(o); }
    groups.push(list);
  }
  const out: Deck[] = [];
  groups.forEach((list, g) => {
    const known = list.filter((i) => nodes[i].fixed), mine = edges.filter((e) => group[e.a] === g);
    if (!known.length) return; // beide Enden außerhalb der Karte: Höhe unbekannt
    const mean = known.reduce((s, i) => s + nodes[i].h, 0) / known.length, free = list.filter((i) => !nodes[i].fixed);
    for (const i of free) nodes[i].h = mean;
    for (let round = 0; round < 400 && free.length; round++) {
      let move = 0;
      for (const i of free) {
        let s = 0, w = 0; for (const { e } of nodes[i].ends) { const E = edges[e], o = E.a === i ? E.b : E.a; if (o === i) continue; s += nodes[o].h / E.len; w += 1 / E.len; }
        if (w) { move = Math.max(move, Math.abs(s / w - nodes[i].h)); nodes[i].h = s / w; }
      }
      if (move < 1e-3) break;
    }
    let rise = 0;
    const decks = mine.map(({ s, a, b, at, len }) => {
      const pts: Pt[] = [], z: number[] = [], add = (q: Pt, d: number) => { const h = nodes[a].h + ((nodes[b].h - nodes[a].h) * d) / len, t = heightAt(field, q[0], q[1]); if (inside(q[0], q[1])) rise = Math.max(rise, h - t); pts.push(q); z.push(Math.max(h, t)); };
      add(s.pts[0], 0);
      for (let i = 1; i < s.pts.length; i++) {
        const [p0, p1] = [s.pts[i - 1], s.pts[i]], d = at[i] - at[i - 1], n = Math.max(1, Math.ceil(d / 3)); if (d < 1e-6) continue;
        for (let k = 1; k <= n; k++) add([p0[0] + ((p1[0] - p0[0]) * k) / n, p0[1] + ((p1[1] - p0[1]) * k) / n], at[i - 1] + (d * k) / n);
      }
      return { s, pts, z };
    });
    if (rise < MIN_RISE) return;
    // Hohe Wände brauchen Breite, sonst wackeln sie beim Drucken
    for (const d of decks) { const width = Math.max(d.s.width, 2 * p.nozzle + 0.2, Math.min(4, rise * 0.08)); if (d.pts.length > 1) out.push({ layer: d.s.layer, pts: d.pts, z: d.z, width, bbox: bboxOf(d.pts) }); }
  });
  return out;
}
