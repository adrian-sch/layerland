import type { Params } from './params';

export type Pt = [number, number];
const R = 6378137;
const rad = Math.PI / 180;

export const mercX = (lon: number) => R * lon * rad;
export const mercY = (lat: number) => R * Math.log(Math.tan(Math.PI / 4 + (lat * rad) / 2));
export const lonOf = (x: number) => x / R / rad;
export const latOf = (y: number) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / rad;

export interface Tile { name: string; row: number; col: number; cx: number; cy: number; poly: Pt[]; /** Zugeschnittener Umriss samt Löchern; fehlt bei ganzen Kacheln */ rings?: Pt[][]; bbox: BBox }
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

/** Kachelraster in Modell-Millimetern, Ursprung in der Mitte, y zeigt nach Norden. Zeile A liegt oben. */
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

/**
 * Legt den Rahmen um einen Umriss (Ringe in Länge/Breite). Drehung und Kachelgröße bleiben;
 * bei mehreren Rechteck-Kacheln wird die Zahl der Reihen angepasst, damit wenig leer bleibt.
 */
export function fitTo(p: Params, rings: Pt[][], room = 1.03): Pick<Params, 'lat' | 'lon' | 'groundWidth' | 'rows'> {
  let q = { ...p };
  for (let k = 0; k < 3; k++) { // Mitte und Maßstab hängen leicht voneinander ab
    const F = new Frame(q), b = bboxOf(rings.flat().map(([x, y]) => F.toModel(x, y))), w = Math.max(0.01, b.x1 - b.x0) * room, h = Math.max(0.01, b.y1 - b.y0) * room, [lon, lat] = F.toLonLat((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
    let L = layout(q);
    if (p.shape === 'rect' && p.cols > 1) { q.rows = Math.max(1, Math.min(MAX_TILES, Math.ceil((h * L.width) / w / p.tileH - 0.02))); L = layout(q); }
    // Rund: Der Kreis muss die Ecken der Hülle nicht umschließen, wohl aber jeden Punkt
    const f = p.shape === 'circle' ? (2 * room * Math.max(...rings.flat().map(([x, y]) => { const m = F.toModel(x, y); return Math.hypot(m[0] - (b.x0 + b.x1) / 2, m[1] - (b.y0 + b.y1) / 2); }))) / L.width : Math.max(w / L.width, h / L.height);
    q = { ...q, lat, lon, groundWidth: Math.max(200, Math.min(400000, (F.n * L.width * f) / 1000)) };
  }
  return { lat: q.lat, lon: q.lon, groundWidth: q.groundWidth, rows: q.rows };
}

export type Side = 'n' | 'e' | 's' | 'w';
export const MAX_TILES = 12;
/** Fügt an einer Seite eine Reihe oder Spalte an (`by` = 1) oder nimmt sie weg (−1). Maßstab und übrige Kacheln bleiben, wo sie sind; der Ausschnitt wächst. */
export function grow(p: Params, side: Side, by: 1 | -1): Pick<Params, 'cols' | 'rows' | 'groundWidth' | 'lat' | 'lon'> | null {
  const row = side === 'n' || side === 's', count = (row ? p.rows : p.cols) + by;
  if (p.shape === 'circle' || count < 1 || count > MAX_TILES) return null;
  const F = new Frame(p), next = { ...p, [row ? 'rows' : 'cols']: count }, a = layout(p), b = layout(next), groundWidth = (F.n * b.width) / 1000;
  if (groundWidth > 400000 || groundWidth < 200) return null;
  // Eine Kachel, die es vorher und nachher gibt, hält die Lage fest
  const r = side === 'n' && by < 0 ? 1 : 0, c = side === 'w' && by < 0 ? 1 : 0, find = (l: typeof a, i: number, j: number) => l.tiles.find((t) => t.row === i && t.col === j)!;
  const old = find(a, r, c), now = find(b, r + (side === 'n' ? by : 0), c + (side === 'w' ? by : 0)), [lon, lat] = F.toLonLat(old.cx - now.cx, old.cy - now.cy);
  return { cols: next.cols, rows: next.rows, groundWidth, lat, lon };
}

/** Ändert Breite oder Höhe der Rechteck-Kacheln durch Ziehen an einer Seite; Maßstab und gegenüberliegende Seite bleiben. `size` = neues Kachelmaß in mm */
export function stretch(p: Params, side: Side, size: number): Partial<Params> | null {
  if (p.shape !== 'rect') return null;
  const across = side === 'e' || side === 'w', v = Math.max(20, Math.min(500, Math.round(size))), key = across ? 'tileW' : 'tileH', F = new Frame(p), a = layout(p), b = layout({ ...p, [key]: v }), groundWidth = (F.n * b.width) / 1000;
  if (groundWidth > 400000 || groundWidth < 200) return null;
  const dx = (b.width - a.width) / 2, dy = (b.height - a.height) / 2, [lon, lat] = F.toLonLat(side === 'e' ? dx : side === 'w' ? -dx : 0, side === 'n' ? dy : side === 's' ? -dy : 0);
  return { [key]: v, groundWidth, lat, lon };
}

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
