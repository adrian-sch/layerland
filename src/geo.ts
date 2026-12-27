import type { Params } from './params';

export type Pt = [number, number];
const R = 6378137;
const rad = Math.PI / 180;

export const mercX = (lon: number) => R * lon * rad;
export const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2));
export const lonOf = (x: number) => x / R / rad;
export const latOf = (y: number) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / rad;

export interface Tile { name: string; row: number; col: number; cx: number; cy: number; poly: Pt[]; bbox: BBox }
export interface BBox { x0: number; y0: number; x1: number; y1: number }

export const bboxOf = (pts: ArrayLike<Pt>): BBox => {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < b.x0) b.x0 = x; if (x > b.x1) b.x1 = x;
    if (y < b.y0) b.y0 = y; if (y > b.y1) b.y1 = y;
  }
  return b;
};
export const overlaps = (a: BBox, b: BBox, m = 0) => a.x0 <= b.x1 + m && a.x1 >= b.x0 - m && a.y0 <= b.y1 + m && a.y1 >= b.y0 - m;

const SQ3 = Math.sqrt(3);

/** Fliesenraster in Modell-Millimetern, Ursprung in der Mitte, y zeigt nach Norden. Zeile A liegt oben. */
export function layout(p: Params): { width: number; height: number; tiles: Tile[] } {
  const cols = p.shape === 'circle' ? 1 : Math.max(1, Math.round(p.cols));
  const rows = p.shape === 'circle' ? 1 : Math.max(1, Math.round(p.rows));
  const w = p.tileW;
  const h = p.shape === 'rect' ? p.tileH : p.shape === 'circle' ? w : (2 * w) / SQ3;
  const stepY = p.shape === 'hex' ? (1.5 * w) / SQ3 : h;
  const width = cols * w + (p.shape === 'hex' && rows > 1 ? w / 2 : 0);
  const height = (rows - 1) * stepY + h;
  const inset = cols * rows > 1 ? p.gap / 2 : 0;
  const tiles: Tile[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = -width / 2 + w / 2 + c * w + (p.shape === 'hex' && r % 2 ? w / 2 : 0);
      const cy = height / 2 - h / 2 - r * stepY;
      let poly: Pt[];
      if (p.shape === 'rect') {
        const a = w / 2 - inset, b = h / 2 - inset;
        poly = [[cx - a, cy - b], [cx + a, cy - b], [cx + a, cy + b], [cx - a, cy + b]];
      } else {
        const n = p.shape === 'hex' ? 6 : 240;
        const rr = p.shape === 'hex' ? (w - 2 * inset) / SQ3 : w / 2;
        const off = p.shape === 'hex' ? Math.PI / 6 : 0;
        poly = Array.from({ length: n }, (_, i): Pt => {
          const a = off + (i * 2 * Math.PI) / n;
          return [cx + rr * Math.cos(a), cy + rr * Math.sin(a)];
        });
      }
      tiles.push({ name: rowName(r) + (c + 1), row: r, col: c, cx, cy, poly, bbox: bboxOf(poly) });
    }
  }
  return { width, height, tiles };
}
const rowName = (r: number): string => (r >= 26 ? rowName(Math.floor(r / 26) - 1) : '') + String.fromCharCode(65 + (r % 26));

/** Umrechnung geografisch <-> Modell-mm (lokal skalierter Mercator, damit winkeltreu). */
export class Frame {
  readonly n: number; // Maßstabszahl 1:n
  private k: number; private mx: number; private my: number; private c: number; private s: number;
  constructor(p: Params) {
    this.n = (p.groundWidth * 1000) / layout(p).width;
    this.mx = mercX(p.lon); this.my = mercY(p.lat);
    this.k = (Math.cos(p.lat * rad) * 1000) / this.n;
    this.c = Math.cos(p.rotation * rad); this.s = Math.sin(p.rotation * rad);
  }
  /** Mercator-Meter -> mm */
  mm(X: number, Y: number): Pt {
    const x = (X - this.mx) * this.k, y = (Y - this.my) * this.k;
    return [x * this.c - y * this.s, x * this.s + y * this.c];
  }
  merc(x: number, y: number): Pt {
    return [(x * this.c + y * this.s) / this.k + this.mx, (-x * this.s + y * this.c) / this.k + this.my];
  }
  toModel(lon: number, lat: number): Pt { return this.mm(mercX(lon), mercY(lat)); }
  toLonLat(x: number, y: number): Pt { const [X, Y] = this.merc(x, y); return [lonOf(X), latOf(Y)]; }
  /** geografische Hülle eines Modellrechtecks [süd, west, nord, ost] */
  geoBounds(w: number, h: number): [number, number, number, number] {
    const b = bboxOf([[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => this.toLonLat(x / 2, y / 2)));
    return [b.y0, b.x0, b.y1, b.x1];
  }
}

/** Douglas-Peucker, iterativ; funktioniert auch für geschlossene Ringe (erster = letzter Punkt). */
export function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack: Pt[] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = pts[a], dx = pts[b][0] - ax, dy = pts[b][1] - ay, l2 = dx * dx + dy * dy;
    let best = tol * tol, at = -1;
    for (let i = a + 1; i < b; i++) {
      const px = pts[i][0] - ax, py = pts[i][1] - ay;
      const t = l2 ? Math.max(0, Math.min(1, (px * dx + py * dy) / l2)) : 0;
      const d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      if (d > best) { best = d; at = i; }
    }
    if (at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
export const signedArea = (r: Pt[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
};
export const inRing = (x: number, y: number, r: Pt[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    if ((r[i][1] > y) !== (r[j][1] > y) && x < ((r[j][0] - r[i][0]) * (y - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
  }
  return c;
};
