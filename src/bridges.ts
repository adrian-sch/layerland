import { Frame, bboxOf, type BBox, type Pt } from './geo';
import type { BridgeStyle, Params } from './params';
import { heightAt, type Field } from './terrain';

/** Brückenabschnitt einer Straße oder Bahn aus den Kartendaten, in Modell-mm */
export interface Span { layer: string; pts: Pt[]; width: number }
/** Fahrbahn einer Brücke; z = mm über dem tiefsten Geländepunkt wie im Höhenraster */
export interface Deck { layer: string; pts: Pt[]; z: number[]; width: number; bbox: BBox; /** Unterbau: Absatz je Seite in mm und Zunahme der halben Breite je mm Tiefe */ ledge?: number; slope?: number }
/** Bogenöffnung quer durch eine Brücke: Mitte, Richtung der Fahrbahn, lichte Weite, Scheitelhöhe und Reichweite nach links und rechts */
export interface Opening { x: number; y: number; dir: Pt; span: number; crown: number; left: number; right: number }

const JOIN = 2.5; // m: so nah liegende Enden gehören zusammen (Kacheln der Kartendaten sind auf etwa 1 m gerundet)
const MIN_RISE = 0.5; // mm: flachere Brücken bleiben als gewöhnliche Linie auf dem Gelände

/** Breite der Fahrbahn und Form des Unterbaus. Hohe, schmale Wände wackeln beim Drucken; Sockel und Damm lösen das unten, die Fahrbahn bleibt dort schmal. */
function profile(p: Params, w: number, rise: number): { width: number; ledge: number; slope: number } {
  const least = Math.max(w, 2 * p.nozzle + 0.2), style: BridgeStyle = p.bridges;
  if (style === 'wide') return { width: least, ledge: Math.max(0.8, Math.min(1.5, w * 0.3), (Math.min(6, rise * 0.14) - least) / 2), slope: 0 };
  if (style === 'dam') return { width: least, ledge: 0, slope: 0.2 };
  return { width: Math.max(least, style === 'arch' ? Math.min(4, Math.max(1.6, rise * 0.12)) : Math.min(4, rise * 0.08)), ledge: 0, slope: 0 };
}

/**
 * Geländemodelle enthalten keine Brücken. Die Fahrbahn wird deshalb zwischen den Widerlagern gespannt: Deren Höhe steht im Gelände,
 * dazwischen steigt oder fällt sie gleichmäßig, auch über mehrere aneinanderhängende Abschnitte und Verzweigungen.
 * Den Unterbau bestimmt `p.bridges`; Bögen schneidet `archOpenings` heraus.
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
    for (const d of decks) if (d.pts.length > 1) out.push({ layer: d.s.layer, pts: d.pts, z: d.z, bbox: bboxOf(d.pts), ...profile(p, d.s.width, rise) });
  });
  return out;
}

const MAX_SPAN = 7; // mm: so weit druckt ein Rundbogen ohne Stützen sauber
/** Dicke über dem Bogenscheitel in mm; die Farbschicht der Fahrbahn muss hineinpassen */
export const spandrel = (p: Params) => Math.max(1.2, p.colorDepth + 0.5);

/**
 * Bogenöffnungen für Viadukte. Aneinanderstoßende Abschnitte zählen als eine Brücke, damit die Pfeiler gleichmäßig stehen.
 * Dicht nebeneinander liegende Brücken (zwei Gleise, zwei Richtungsfahrbahnen) bekommen gemeinsame, durchgehende Öffnungen.
 */
export function archOpenings(p: Params, field: Field, decks: Deck[]): Opening[] {
  const tol = Math.max(0.05, (JOIN * 1000) / new Frame(p).n), roof = spandrel(p), free = new Set(decks.keys()), done: { x: number; y: number; dir: Pt; z: number; w: number }[] = [], out: Opening[] = [];
  const STEP = 0.25, low = roof + 1.5, unit = (a: Pt, b: Pt): Pt => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  type P3 = [number, number, number];
  const points = (d: Deck) => d.pts.map(([x, y], i): P3 => [x, y, d.z[i]]), xy = (q: P3): Pt => [q[0], q[1]], length = (d: Deck) => d.pts.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - d.pts[i - 1][0], q[1] - d.pts[i - 1][1]) : 0), 0);
  for (const first of [...decks.keys()].sort((a, b) => length(decks[b]) - length(decks[a]))) if (free.delete(first)) {
    let chain = points(decks[first]), w = decks[first].width;
    for (let side = 0; side < 2; side++) { // an beiden Enden möglichst geradeaus verlängern
      for (;;) {
        const n = chain.length, end = chain[n - 1], out0 = unit(xy(chain[n - 2]), xy(end)); let best = 0.75, next: P3[] | null = null, id = -1;
        for (const k of free) for (const q of [points(decks[k]), points(decks[k]).reverse()]) if (Math.hypot(q[0][0] - end[0], q[0][1] - end[1]) <= tol) {
          const o = unit(xy(q[0]), xy(q[1])), c = o[0] * out0[0] + o[1] * out0[1]; if (c > best) { best = c; next = q; id = k; }
        }
        if (!next) break;
        chain.push(...next.slice(1)); w = Math.max(w, decks[id].width); free.delete(id);
      }
      chain = chain.reverse();
    }
    // Gleichmäßig abtasten
    const s: { x: number; y: number; z: number; dir: Pt; room: number }[] = []; let rest = 0;
    for (let i = 1; i < chain.length; i++) {
      const a = chain[i - 1], b = chain[i], len = Math.hypot(b[0] - a[0], b[1] - a[1]), dir = unit(xy(a), xy(b));
      for (; rest <= len; rest += STEP) {
        const f = len ? rest / len : 0, x = a[0] + (b[0] - a[0]) * f, y = a[1] + (b[1] - a[1]) * f, z = a[2] + (b[2] - a[2]) * f;
        const taken = done.some((q) => Math.abs(q.z - z) < 2 && Math.abs(q.dir[0] * dir[0] + q.dir[1] * dir[1]) > 0.9 && Math.hypot(q.x - x, q.y - y) < (q.w + w) / 2 + 0.5);
        const land = Math.max(...[-0.5, 0, 0.5].map((k) => heightAt(field, x - dir[1] * k * w, y + dir[0] * k * w)));
        s.push({ x, y, z, dir, room: taken ? 0 : z - land });
      }
      rest -= len;
    }
    for (let i = 0; i < s.length; i++) if (s[i].room > low) {
      let j = i, high = 0; while (j < s.length && s[j].room > low) high = Math.max(high, s[j++].room);
      const len = (j - i) * STEP, want = Math.min(MAX_SPAN, Math.max(2, high * 0.55)), pier = Math.max(3 * p.nozzle, 1.2, want * 0.22), n = Math.max(1, Math.ceil((len - pier) / (want + pier))), span = (len - pier) / n - pier;
      if (span >= 1.5) for (let k = 0; k < n; k++) {
        const at = (d: number) => s[Math.min(j - 1, Math.max(i, i + Math.round(d / STEP)))], mid = pier + span / 2 + k * (span + pier), c = at(mid), a = at(mid - span / 2), b = at(mid + span / 2), dir = unit([a.x, a.y], [b.x, b.y]);
        let left = w / 2, right = w / 2, top = Math.min(a.z, b.z, c.z);
        // Parallele Nachbarn mitnehmen, von innen nach außen
        const near: { off: number; w: number; z: number }[] = [];
        for (const d of decks) for (let m = 1; m < d.pts.length; m++) {
          const [q, r] = [d.pts[m - 1], d.pts[m]], o = unit(q, r), along = o[0] * dir[0] + o[1] * dir[1]; if (Math.abs(along) < 0.9) continue;
          const u = (q[0] - c.x) * dir[0] + (q[1] - c.y) * dir[1], v = (r[0] - c.x) * dir[0] + (r[1] - c.y) * dir[1]; if (u * v > 0 || u === v) continue;
          const f = u / (u - v), x = q[0] + (r[0] - q[0]) * f, y = q[1] + (r[1] - q[1]) * f; near.push({ off: -(x - c.x) * dir[1] + (y - c.y) * dir[0], w: d.width, z: Math.min(d.z[m - 1], d.z[m]) });
        }
        for (const q of near.sort((A, B) => Math.abs(A.off) - Math.abs(B.off))) if (Math.abs(q.z - c.z) < 2) {
          if (q.off >= 0 && q.off - q.w / 2 < left + 0.5) { left = Math.max(left, q.off + q.w / 2); top = Math.min(top, q.z); }
          if (q.off <= 0 && -q.off - q.w / 2 < right + 0.5) { right = Math.max(right, -q.off + q.w / 2); top = Math.min(top, q.z); }
        }
        // In Kurven weicht die Fahrbahn von der Sehne ab
        for (let d = -span / 2; d <= span / 2; d += STEP) { const q = at(mid + d), off = -(q.x - c.x) * dir[1] + (q.y - c.y) * dir[0]; left = Math.max(left, off + w / 2); right = Math.max(right, w / 2 - off); }
        const crown = top - roof;
        let land = -Infinity; for (const v of [-right, 0, left]) land = Math.max(land, heightAt(field, c.x - dir[1] * v, c.y + dir[0] * v));
        if (crown - land > 1.2) out.push({ x: c.x, y: c.y, dir, span, crown, left: left + 0.1, right: right + 0.1 });
      }
      i = j;
    }
    for (const q of s) done.push({ ...q, w });
  }
  return out;
}
