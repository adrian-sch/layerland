import { cutOf, ovalRing } from './cut';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type { Font } from 'opentype.js';
import { bboxOf, layout, type BBox, type Pt, type Tile } from './geo';
import type { Params } from './params';

/** Untersetzer bzw. Sockel mit Beschriftung; nur für Modelle aus einer einzigen Kachel. */
export const hasPlinth = (p: Params) => p.plinth !== 'none' && layout(p).tiles.length === 1;
export const plinthLift = (p: Params) => (hasPlinth(p) ? p.plinthHeight : 0);

const dms = (v: number, plus: string, minus: string) => {
  const s = Math.round(Math.abs(v) * 3600), two = (n: number) => String(n).padStart(2, '0');
  return `${Math.floor(s / 3600)}°${two(Math.floor(s / 60) % 60)}′${two(s % 60)}″ ${v < 0 ? minus : plus}`;
};
export function subline(p: Params): string {
  if (p.plinthSub === 'text') return p.plinthSubText.trim();
  if (p.plinthSub === 'coords') return `${Math.abs(p.lat).toFixed(4)}° ${p.lat < 0 ? 'S' : 'N'}  ${Math.abs(p.lon).toFixed(4)}° ${p.lon < 0 ? 'W' : 'E'}`;
  return p.plinthSub === 'dms' ? `${dms(p.lat, 'N', 'S')}  ${dms(p.lon, 'E', 'W')}` : '';
}

const CHAMFER = 0.8, PAD = 1.2;
const DIR = { s: -Math.PI / 2, e: 0, n: Math.PI / 2, w: Math.PI };

interface Glyph { rings: Pt[][]; x: number; w: number }
interface Run { glyphs: Glyph[]; width: number; cap: number }

/** Umrisse je Zeichen; x = Zeichenmitte entlang der Zeile, die Ringe liegen um diese Mitte. Großbuchstabenhöhe 1. */
export function setText(font: Font, text: string, missing: Set<string>): Run {
  const chars = [...text].filter((c) => { const ok = c === ' ' || font.charToGlyphIndex(c) > 0; if (!ok) missing.add(c); return ok; }).join('');
  const size = font.unitsPerEm / (font.tables.os2?.sCapHeight || font.unitsPerEm * 0.7), glyphs: Glyph[] = [];
  let shift = 0, end = 0;
  font.forEachGlyph(chars, 0, 0, size, { kerning: true }, (g, gx) => {
    const w = ((g.advanceWidth ?? 0) / font.unitsPerEm) * size, mid = w / 2, rings: Pt[][] = [];
    let r: Pt[] = [], x = 0, y = 0;
    const add = (a: number, b: number) => { x = a; y = b; r.push([a - mid, -b]); };
    const close = () => { if (r.length > 2) rings.push(r); r = []; };
    for (const c of g.getPath(0, 0, size).commands) {
      if (c.type === 'M') { close(); add(c.x, c.y); } else if (c.type === 'L') add(c.x, c.y); else if (c.type === 'Z') close();
      else {
        const [x0, y0] = [x, y], n = 7;
        for (let i = 1; i <= n; i++) {
          const t = i / n, u = 1 - t;
          if (c.type === 'Q') add(u * u * x0 + 2 * u * t * c.x1 + t * t * c.x, u * u * y0 + 2 * u * t * c.y1 + t * t * c.y);
          else add(u ** 3 * x0 + 3 * u * u * t * c.x1 + 3 * u * t * t * c.x2 + t ** 3 * c.x, u ** 3 * y0 + 3 * u * u * t * c.y1 + 3 * u * t * t * c.y2 + t ** 3 * c.y);
        }
      }
    }
    close();
    glyphs.push({ rings, x: gx + shift + mid, w });
    end = gx + shift + w; shift += 0.05; // leicht gesperrt: druckt sauberer
  });
  return { glyphs: glyphs.filter((g) => g.rings.length), width: end, cap: 1 };
}
const scaled = (r: Run, k: number, dx = 0): Run => ({ cap: r.cap * k, width: r.width * k, glyphs: r.glyphs.map((g) => ({ x: g.x * k + dx, w: g.w * k, rings: g.rings.map((q) => q.map(([x, y]): Pt => [x * k, y * k])) })) });

interface Line { run: Run; /** Grundlinie relativ zur Bandmitte, positiv = oben */ base: number; dir: number; upright: boolean }
type Edge = { len: number; dist: number; angle: number };

export interface Plinth { solid: Manifold; text: Manifold | null; bbox: BBox; cap: number; missing: string[] }

/** Kreis oder Ellipse mit Abstand `d` nach außen, abschreitbar nach Bogenlänge */
function smoothCurve(a: number, b: number) {
  const N = 1440, point = (t: number, d: number): { q: Pt; phi: number } => { const phi = Math.atan2(a * Math.sin(t), b * Math.cos(t)); return { q: [a * Math.cos(t) + d * Math.cos(phi), b * Math.sin(t) + d * Math.sin(phi)], phi }; };
  const length = (d: number) => { let l = 0; for (let i = 0; i < N; i++) { const p = point((2 * Math.PI * i) / N, d).q, q = point((2 * Math.PI * (i + 1)) / N, d).q; l += Math.hypot(q[0] - p[0], q[1] - p[1]); } return l; };
  return {
    ring: (d: number) => Array.from({ length: 360 }, (_, i): Pt => point((i * Math.PI) / 180, d).q), length,
    /** Stelle im Bogenabstand `s` vom Scheitel in Richtung `t` */
    along(d: number, t: number, s: number) {
      const h = (Math.sign(s) * 2 * Math.PI) / N; let left = Math.abs(s), p = point(t, d);
      for (let i = 0; i < N && left > 0; i++) { const q = point(t + h, d), l = Math.hypot(q.q[0] - p.q[0], q.q[1] - p.q[1]); if (l >= left) return point(t + (h * left) / l, d); left -= l; t += h; p = q; }
      return p;
    },
  };
}

/** Baut den Sockel von z = 0 bis plinthHeight. `solid` hat die Schrift bereits aus- oder angeformt, sofern `color` falsch ist. */
export function buildPlinth(wasm: ManifoldToplevel, p: Params, tile: Tile, font: Font, color: boolean, keep: <T extends { delete(): void }>(o: T) => T): Plinth {
  const { CrossSection, Manifold } = wasm, H = p.plinthHeight, rim = p.plinth === 'rim', oval = cutOf(p) === 'oval', round = p.shape === 'circle' || oval, R = p.tileW / 2, Rb = oval ? p.tileH / 2 : R, M = p.plinthMargin;
  const at = smoothCurve(R, Rb);
  const local = oval ? ovalRing(R, Rb) : tile.poly.map(([x, y]): Pt => [x - tile.cx, y - tile.cy]);
  const outline = keep(new CrossSection([local]));
  let body: Manifold, outer = outline;
  if (rim) {
    const grow = (d: number) => (round ? keep(new CrossSection([at.ring(d)])) : keep(keep(keep(outline.offset(d, 'Miter')).offset(-3, 'Miter')).offset(3, 'Round', 2, 48)));
    outer = grow(M);
    body = keep(Manifold.hull([keep(outer.extrude(H - CHAMFER)), keep(grow(M - CHAMFER).extrude(H))]));
  } else body = keep(outline.extrude(H));

  // --- Zeilen setzen ---
  const missing = new Set<string>(), title = p.plinthTitleOn ? p.plinthTitle.trim() : '', sub = subline(p);
  const dir = DIR[p.plinthSide], a = title ? setText(font, title, missing) : null, b = sub ? setText(font, sub, missing) : null;
  const usable = (rim ? M - CHAMFER : H) - 2 * PAD, SUB = 0.62;
  const edges: Edge[] = local.map((q, i) => {
    const r = local[(i + 1) % local.length], dx = r[0] - q[0], dy = r[1] - q[1], len = Math.hypot(dx, dy), angle = Math.atan2(-dx, dy);
    return { len, angle, dist: q[0] * Math.cos(angle) + q[1] * Math.sin(angle) };
  });
  const edgeAt = (t: number) => edges.reduce((m, e) => (Math.cos(e.angle - t) > Math.cos(m.angle - t) + 1e-6 ? e : m));
  const room = (t: number) => (round ? at.length(rim ? M / 2 : 0) * (p.plinthPlace === 'opposite' && a && b ? 0.42 : 0.85) : edgeAt(t).len - (rim ? 2 : 8));
  const fit = (r: Run, cap: number, t: number) => Math.min(cap, room(t) / Math.max(r.width, 0.01));
  const lines: Line[] = [];
  const single = Math.min(p.plinthSize, usable / 1.35);
  if (a && b && p.plinthPlace === 'below') {
    const k = fit(a, Math.min(p.plinthSize, usable / 2.35), dir), s = fit(b, k * SUB, dir), gap = 0.62 * k, total = k + gap + s;
    lines.push({ run: scaled(a, k), base: total / 2 - k, dir, upright: false }, { run: scaled(b, s), base: -total / 2, dir, upright: false });
  } else if (a && b && p.plinthPlace === 'beside') {
    const space = 1.6, w = a.width + space + b.width * SUB, k = Math.min(single, room(dir) / w), l = scaled(a, k), r = scaled(b, k * SUB, (a.width + space) * k);
    lines.push({ run: { cap: k, width: w * k, glyphs: [...l.glyphs, ...r.glyphs] }, base: -k / 2, dir, upright: false });
  } else {
    if (a) { const k = fit(a, single, dir); lines.push({ run: scaled(a, k), base: -k / 2, dir, upright: false }); }
    // Gegenüber: auf dem Rand von derselben Seite lesbar, an der Seitenwand von hinten
    if (b) { const t = a ? dir + Math.PI : dir, k = fit(b, single * (a ? 0.8 : 1), t); lines.push({ run: scaled(b, k), base: -k / 2, dir: t, upright: !!a && rim }); }
  }

  // --- Zeichen platzieren ---
  const D = Math.min(p.plinthDepth, rim ? H - CHAMFER : round ? Math.min(R, Rb) / 4 : 5), raised = p.plinthStyle === 'raised';
  const flat: Pt[][] = [], solids: Manifold[] = [];
  const reach = 3; // so weit ragen die Schriftkörper vor dem Zuschneiden durch die Wand
  for (const { run, base, dir: t, upright } of lines) for (const g of run.glyphs) {
    const s = g.x - run.width / 2, e = round ? null : edgeAt(t);
    if (rim) {
      const off = (M - CHAMFER) / 2, sign = upright ? -1 : 1, on = e ? null : at.along(off, t, sign * s);
      const phi = e ? e.angle : on!.phi, n: Pt = [Math.cos(phi), Math.sin(phi)], right: Pt = [-n[1] * sign, n[0] * sign], up: Pt = [-n[0] * sign, -n[1] * sign], o: Pt = on ? on.q : [n[0] * (e!.dist + off), n[1] * (e!.dist + off)];
      const slide = e ? s : 0;
      for (const r of g.rings) flat.push(r.map(([x, y]): Pt => [o[0] + right[0] * (x + slide) + up[0] * (y + base), o[1] + right[1] * (x + slide) + up[1] * (y + base)]));
    } else {
      const on = e ? null : at.along(0, t, s), phi = e ? e.angle : on!.phi, n: Pt = [Math.cos(phi), Math.sin(phi)], slide = e ? s : 0, o: Pt = on ? [on.q[0] - n[0] * reach, on.q[1] - n[1] * reach] : [n[0] * (e!.dist - reach), n[1] * (e!.dist - reach)];
      const cs = keep(CrossSection.nonZero(g.rings.map((r) => r.map(([x, y]): Pt => [x + slide, y + H / 2 + base]))));
      if (cs.isEmpty()) continue;
      // Spalten: rechts entlang der Wand, z nach oben, Extrusion nach außen
      solids.push(keep(keep(cs.extrude(2 * reach)).transform([-n[1], n[0], 0, 0, 0, 0, 1, 0, n[0], n[1], 0, 0, o[0], o[1], 0, 1])));
    }
  }
  let text: Manifold | null = null;
  if (rim && flat.length) {
    const cs = keep(CrossSection.nonZero(flat));
    text = raised ? keep(keep(cs.extrude(D + (color ? 0 : 0.4))).translate(0, 0, H - (color ? 0 : 0.4))) : keep(keep(cs.extrude(D + (color && p.plinthStyle === 'inlay' ? 0 : 1))).translate(0, 0, H - D));
  } else if (solids.length) {
    const all = keep(Manifold.union(solids)), wall = (d: number) => {
      const cs = round ? keep(new CrossSection([at.ring(d)])) : keep(outline.offset(d, 'Miter'));
      return keep(keep(cs.extrude(H + 2)).translate(0, 0, -1));
    };
    // Erhaben: nur der Teil vor der Wand; sonst: nur der Teil hinter der Schriftfläche
    text = raised ? keep(all.intersect(wall(D))) : keep(all.subtract(wall(-D)));
    if (color && raised) text = keep(text.subtract(body));
    else if (color && p.plinthStyle === 'inlay') text = keep(text.intersect(body));
  }
  let solid = body;
  if (text) {
    if (!raised) solid = keep(body.subtract(text));
    else if (!color) solid = keep(body.add(text));
    if (!color || p.plinthStyle === 'engraved' || text.isEmpty()) text = null;
  }
  const bb = bboxOf((outer.toPolygons() as Pt[][]).flat());
  return { solid, text, bbox: bb, cap: lines[0]?.run.cap ?? 0, missing: [...missing] };
}
/** Außenmaß des Modells inklusive Sockelrand */
export function outerSize(p: Params): [number, number] {
  const L = layout(p);
  if (!hasPlinth(p) || p.plinth !== 'rim') return [L.width, L.height];
  const m = 2 * p.plinthMargin;
  // Sechseck steht auf der Spitze; Eckenradius 3 mm nimmt oben und unten etwas weg
  return [L.width + m, L.height + (p.shape === 'hex' ? (m * 2) / Math.sqrt(3) - 6 * (2 / Math.sqrt(3) - 1) : m)];
}
