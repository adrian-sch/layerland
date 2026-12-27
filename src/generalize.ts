import type { CrossSection, ManifoldToplevel } from 'manifold-3d';
import { bboxOf, layout, overlaps, signedArea, simplify, type BBox, type Pt } from './geo';
import type { Area, Features, Line } from './osm';
import type { Params } from './params';

/**
 * Kartografische Vereinfachung für kleine Maßstäbe. Alle Maße in Druck-mm, dadurch unabhängig vom Maßstab:
 * Häuser werden zu Blöcken, parallele Gleise zu einer Linie, Splitterflächen verschwinden.
 */
export const GENERALIZE_FROM = 20000;
export const shouldGeneralize = (p: Params, n: number) => (p.simplifyMap === 'on' ? true : p.simplifyMap === 'off' ? false : n >= GENERALIZE_FROM);

type Bin = <T extends { delete(): void }>(o: T) => T;
const len = (l: Pt[]) => { let s = 0; for (let i = 1; i < l.length; i++) s += Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]); return s; };

/** Hängt Teilstücke an gemeinsamen Endpunkten zusammen; an Verzweigungen gewinnt die geradeste Fortsetzung. */
export function joinLines(lines: Pt[][], tol = 0.05): Pt[][] {
  const cell = (p: Pt) => [Math.floor(p[0] / tol), Math.floor(p[1] / tol)];
  const ends = new Map<string, { i: number; end: 0 | 1 }[]>(), at = (i: number, e: 0 | 1) => (e ? lines[i][lines[i].length - 1] : lines[i][0]);
  lines.forEach((_, i) => ([0, 1] as const).forEach((end) => { const k = cell(at(i, end)).join(); (ends.get(k) ?? ends.set(k, []).get(k)!).push({ i, end }); }));
  const used = new Set<number>(), dir = (a: Pt, b: Pt): Pt => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const order = lines.map((l, i) => [len(l), i]).sort((a, b) => b[0] - a[0]);
  const grow = (l: Pt[]) => {
    for (;;) {
      const tip = l[l.length - 1], d = dir(l[l.length - 2], tip), [cx, cy] = cell(tip);
      let best: Pt[] | null = null, bi = -1, score = 0.5; // höchstens 60° Knick
      for (let x = cx - 1; x <= cx + 1; x++) for (let y = cy - 1; y <= cy + 1; y++) for (const { i, end } of ends.get(`${x},${y}`) ?? []) {
        if (used.has(i) || Math.hypot(at(i, end)[0] - tip[0], at(i, end)[1] - tip[1]) > tol) continue;
        const o = end ? [...lines[i]].reverse() : lines[i], e = dir(o[0], o[1]), s = d[0] * e[0] + d[1] * e[1];
        if (s > score) { score = s; best = o; bi = i; }
      }
      if (!best) return l;
      used.add(bi); l.push(...best.slice(1));
    }
  };
  const out: Pt[][] = [];
  for (const [, i] of order) if (!used.has(i)) { used.add(i); out.push(grow(grow([...lines[i]]).reverse())); }
  return out;
}

/** Behält von dicht parallelen Linien nur die längste und schließt offene Enden an. */
export function thinLines(lines: Pt[][], gap: number, minLen: number, reach: number): Pt[][] {
  const step = gap / 4, grid = new Map<string, Pt[]>();
  const near = (p: Pt, r: number): Pt | null => {
    const n = Math.ceil(r / gap), cx = Math.floor(p[0] / gap), cy = Math.floor(p[1] / gap);
    let best: Pt | null = null, bd = r;
    for (let x = cx - n; x <= cx + n; x++) for (let y = cy - n; y <= cy + n; y++) for (const q of grid.get(`${x},${y}`) ?? []) {
      const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (d < bd) { bd = d; best = q; }
    }
    return best;
  };
  const out: Pt[][] = [];
  for (const l of joinLines(lines).sort((a, b) => len(b) - len(a))) {
    const s: Pt[] = [l[0]];
    for (let i = 1; i < l.length; i++) {
      const n = Math.max(1, Math.ceil(Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]) / step));
      for (let k = 1; k <= n; k++) s.push([l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * k) / n, l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * k) / n]);
    }
    const kept: Pt[][] = [];
    let run: Pt[] = [];
    const flush = () => {
      if (len(run) >= minLen) {
        const a = near(run[0], reach), b = near(run[run.length - 1], reach);
        kept.push([...(a ? [a] : []), ...run, ...(b ? [b] : [])]);
      }
      run = [];
    };
    for (const p of s) if (near(p, gap)) flush(); else run.push(p);
    flush();
    for (const k of kept) {
      for (const p of k) { const c = `${Math.floor(p[0] / gap)},${Math.floor(p[1] / gap)}`; (grid.get(c) ?? grid.set(c, []).get(c)!).push(p); }
      out.push(simplify(k, 0.05));
    }
  }
  return out;
}

const rect = (b: BBox): Pt[] => [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]];
const toLine = (pts: Pt[], width: number): Line => ({ pts, width, bbox: bboxOf(pts) });

export function generalize(wasm: ManifoldToplevel, p: Params, f: Features, progress: (f: number) => void): Features {
  const { CrossSection } = wasm, L = layout(p), view: BBox = { x0: -L.width / 2, y0: -L.height / 2, x1: L.width / 2, y1: L.height / 2 };
  const bin: { delete(): void }[] = [];
  const keep: Bin = (o) => { bin.push(o); return o; };
  const clear = () => { for (const o of bin.splice(0)) o.delete(); };
  const shape = (list: Area[]): CrossSection | null => {
    const single: Pt[][] = [], rest: CrossSection[] = [];
    for (const a of list) for (const rings of a.parts ?? [a.rings]) if (rings.length === 1) single.push(rings[0]); else rest.push(keep(CrossSection.evenOdd(rings)));
    if (single.length) rest.push(keep(CrossSection.nonZero(single)));
    return rest.length ? keep(CrossSection.union(rest)) : null;
  };
  const out: Features = { areas: { ...f.areas }, lines: { ...f.lines }, notes: f.notes };
  try {
    // --- Linien ---
    if (out.lines.rail) {
      const w = out.lines.rail[0]?.width ?? 0.6;
      out.lines.rail = thinLines(out.lines.rail.filter((l) => overlaps(l.bbox, view, 5)).map((l) => l.pts), Math.max(1.15, w * 1.7), 6, 2.8).map((l) => toLine(l, w));
    }
    // In bebauten Karten wirken Bäche wie Kratzer; in Gelände­karten zeichnen sie die Täler nach.
    if (out.lines.water && f.areas.building) out.lines.water = out.lines.water.filter((l) => !l.minor);

    // --- Flächen: [schließen, abtragen, Mindestfläche] ---
    const RULE: Record<string, [number, number, number]> = { water: [0, 0, 2.5], forest: [0.3, 0.2, 8], glacier: [0.2, 0.15, 4], rock: [0.3, 0.2, 5], sand: [0.2, 0.15, 4], green: [0.3, 0.25, 12], farm: [0.3, 0.25, 12] };
    for (const [id, [close, open, min]] of Object.entries(RULE)) {
      const list = out.areas[id]?.filter((a) => overlaps(a.bbox, view, 2));
      if (!list?.length) continue;
      let s = shape(list)!;
      if (close) s = keep(keep(keep(s.offset(close, 'Round', 2, 12)).offset(-close - open, 'Round', 2, 12)).offset(open, 'Round', 2, 12));
      s = keep(s.simplify(0.06));
      out.areas[id] = s.decompose().map(keep).flatMap((c) => {
        const polys = c.toPolygons() as Pt[][], outer = polys.filter((r) => signedArea(r) >= min);
        if (!outer.length) return [];
        const rings = [...outer, ...polys.filter((r) => signedArea(r) < -min * 0.5)];
        return [{ rings, bbox: bboxOf(outer.flat()) }];
      });
      clear();
    }

    // --- Gebäude zu Blöcken ---
    const houses = f.areas.building?.filter((a) => overlaps(a.bbox, view, 1));
    if (houses?.length) {
      const CELL = 20, SPLIT = 1.9, result: Area[] = [];
      const info = houses.map((a) => ({ a, x: (a.bbox.x0 + a.bbox.x1) / 2, y: (a.bbox.y0 + a.bbox.y1) / 2, m: Math.max(...a.rings.map(signedArea)) }));
      const heights = new Map<string, typeof info>();
      for (const h of info) { const k = `${Math.floor(h.x / SPLIT)},${Math.floor(h.y / SPLIT)}`; (heights.get(k) ?? heights.set(k, []).get(k)!).push(h); }
      const avg = info.reduce((s, h) => s + (h.a.height ?? 9) * h.m, 0) / info.reduce((s, h) => s + h.m, 0);
      const heightIn = (b: BBox) => {
        let m = 0, s = 0;
        for (let x = Math.floor(b.x0 / SPLIT); x <= Math.floor(b.x1 / SPLIT); x++) for (let y = Math.floor(b.y0 / SPLIT); y <= Math.floor(b.y1 / SPLIT); y++) for (const h of heights.get(`${x},${y}`) ?? []) {
          if (h.x < b.x0 || h.x > b.x1 || h.y < b.y0 || h.y > b.y1) continue;
          m += h.m; s += h.m * (h.a.height ?? 9);
        }
        return m ? s / m : avg;
      };
      const free = [...(out.lines.road ?? []), ...(out.lines.rail ?? [])];
      const nx = Math.ceil(L.width / CELL), ny = Math.ceil(L.height / CELL);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
        progress((j * nx + i) / (nx * ny));
        const cell: BBox = { x0: view.x0 + i * CELL, y0: view.y0 + j * CELL, x1: view.x0 + (i + 1) * CELL, y1: view.y0 + (j + 1) * CELL };
        const s0 = shape(houses.filter((a) => overlaps(a.bbox, cell, 0.5)));
        if (!s0) continue;
        let s = keep(keep(s0.offset(0.18, 'Miter')).offset(-0.13, 'Miter'));
        const roads: Pt[][] = [];
        for (const l of free) if (overlaps(l.bbox, cell, l.width)) for (let k = 1; k < l.pts.length; k++) {
          const [a, b] = [l.pts[k - 1], l.pts[k]];
          if (!overlaps(bboxOf([a, b]), cell, l.width)) continue;
          const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, r = l.width / 2 + 0.05, ex = ((b[0] - a[0]) / d) * r, ey = ((b[1] - a[1]) / d) * r;
          roads.push([[a[0] - ex + ey, a[1] - ey - ex], [b[0] + ex + ey, b[1] + ey - ex], [b[0] + ex - ey, b[1] + ey + ex], [a[0] - ex - ey, a[1] - ey + ex]]);
        }
        if (roads.length) s = keep(s.subtract(keep(CrossSection.nonZero(roads))));
        s = keep(keep(s.intersect(keep(new CrossSection([rect(cell)])))).simplify(0.04));
        // Große Blöcke teilen, damit sie dem Hang stufenweise folgen
        const split = (c: CrossSection) => {
          if (c.isEmpty()) return;
          const rings = c.toPolygons() as Pt[][], b = bboxOf(rings.flat()), w = b.x1 - b.x0, h = b.y1 - b.y0;
          if (Math.max(w, h) <= SPLIT) { if (c.area() >= 0.2) result.push({ rings, bbox: b, height: heightIn(b) }); return; }
          const m = w >= h ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2;
          for (const half of w >= h ? [{ ...b, x1: m }, { ...b, x0: m }] : [{ ...b, y1: m }, { ...b, y0: m }]) for (const q of keep(c.intersect(keep(new CrossSection([rect(half)])))).decompose()) split(keep(q));
        };
        s.decompose().map(keep).forEach(split);
        clear();
      }
      // Hochhäuser bleiben als Orientierungspunkte einzeln stehen
      out.areas.building = result.concat(houses.filter((a) => (a.height ?? 0) > 25 && Math.max(...a.rings.map(signedArea)) >= 0.1));
    }
    return out;
  } finally { clear(); }
}
