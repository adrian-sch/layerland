import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { signedArea, type Pt } from './geo';
import type { Tags } from './layers';

/**
 * Dachformen. Ein Haus mit Dach ist sein senkrechter Grundriss, geschnitten mit einer einfachen Hüllform:
 * Sattel-, Walm-, Pult- und Tonnendächer sind die konvexe Hülle weniger Punkte über dem umschließenden Rechteck,
 * Zelt- und Kuppeldächer laufen vom Umriss zur Mitte. So bleibt jeder Körper geschlossen, auch bei krummen Grundrissen.
 */
export type RoofShape = 'gabled' | 'hipped' | 'half_hipped' | 'mansard' | 'gambrel' | 'round' | 'skillion' | 'pyramidal' | 'dome' | 'onion';
export interface Roof {
  shape: RoofShape;
  /** Dachhöhe in Metern, falls bekannt */
  height?: number;
  /** Himmelsrichtung in Grad, in die die Dachfläche abfällt */
  direction?: number;
  /** First quer zur langen Seite */
  across?: boolean;
  /** Angenommen, nicht aus den Kartendaten; gilt nur für kleine, rechteckige Häuser */
  guess?: boolean;
  /** Die Gebäudehöhe schließt das Dach ein */
  total?: boolean;
}

const SHAPES: Record<string, RoofShape> = {
  gabled: 'gabled', saltbox: 'gabled', hipped: 'hipped', 'side_hipped': 'hipped', half_hipped: 'half_hipped', 'half-hipped': 'half_hipped', mansard: 'mansard', gambrel: 'gambrel',
  round: 'round', skillion: 'skillion', lean_to: 'skillion', pyramidal: 'pyramidal', cone: 'pyramidal', conical: 'pyramidal', dome: 'dome', spherical: 'dome', onion: 'onion',
};
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const NO_GUESS = /^(roof|garages?|carport|shed|hut|kiosk|greenhouse|industrial|warehouse|commercial|retail|supermarket|office|hospital|school|university|grandstand|parking|service|hangar|train_station|transportation|bridge|no)$/;

/** Dach aus den Merkmalen; `guess` ergänzt Satteldächer, wo die Karte nichts sagt. */
export function roofOf(t: Tags, height: number, guess: boolean): Roof | undefined {
  const raw = t['roof:shape'];
  if (raw) {
    const shape = SHAPES[raw];
    if (!shape) return undefined;
    const h = parseFloat((t['roof:height'] ?? '').replace(',', '.')), d = t['roof:direction'], c = COMPASS.indexOf((d ?? '').toUpperCase()), dir = c >= 0 ? c * 22.5 : parseFloat(d ?? '');
    return { shape, ...(h > 0 && { height: h }), ...(Number.isFinite(dir) && { direction: dir }), ...(t['roof:orientation'] === 'across' && { across: true }), total: !!(t.height ?? t['building:height']) };
  }
  return guess && t.building && height < 13 && !NO_GUESS.test(t.building) ? { shape: 'gabled', guess: true } : undefined;
}

interface Box { /** Mitte */ c: Pt; /** Einheitsvektor der langen Seite */ u: Pt; /** halbe Länge und halbe Breite */ a: number; b: number }
/** Kleinstes umschließendes Rechteck */
export function minBox(pts: Pt[]): Box {
  const s = [...pts].sort((p, q) => p[0] - q[0] || p[1] - q[1]), half = (l: Pt[]) => { const o: Pt[] = []; for (const p of l) { while (o.length > 1 && (o[o.length - 1][0] - o[o.length - 2][0]) * (p[1] - o[o.length - 2][1]) - (o[o.length - 1][1] - o[o.length - 2][1]) * (p[0] - o[o.length - 2][0]) <= 0) o.pop(); o.push(p); } o.pop(); return o; };
  const h = [...half(s), ...half(s.reverse())];
  let best: Box = { c: pts[0], u: [1, 0], a: 0, b: 0 }, size = Infinity;
  for (let i = 0; i < h.length; i++) {
    const [p, q] = [h[i], h[(i + 1) % h.length]], l = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (l < 1e-6) continue;
    const u: Pt = [(q[0] - p[0]) / l, (q[1] - p[1]) / l];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of h) { const s = x * u[0] + y * u[1], t = -x * u[1] + y * u[0]; x0 = Math.min(x0, s); x1 = Math.max(x1, s); y0 = Math.min(y0, t); y1 = Math.max(y1, t); }
    const f = (x1 - x0) * (y1 - y0);
    if (f >= size - 1e-9) continue;
    size = f; const m = (x0 + x1) / 2, n = (y0 + y1) / 2, wide = x1 - x0 >= y1 - y0;
    best = { c: [m * u[0] - n * u[1], m * u[1] + n * u[0]], u: wide ? u : [-u[1], u[0]], a: Math.max(x1 - x0, y1 - y0) / 2, b: Math.min(x1 - x0, y1 - y0) / 2 };
  }
  return best;
}

export interface RoofJob {
  /** Umriss, wie er gedruckt wird */ base: CrossSection; /** vollständiger Umriss, nicht an der Kachel beschnitten */ whole: CrossSection;
  roof: Roof; /** Unterkante, höchster Geländepunkt darunter, Oberkante ohne Dachangabe (mm) */ from: number; ground: number; to: number;
  /** mm im Druck je Meter Höhe */ mm: number; /** mm im Druck je Meter in der Fläche */ flat: number; /** Drehung des Ausschnitts in Grad */ rotation: number;
}
const LAYER = 0.2; // mm: niedrigere Dächer verschwinden in einer Druckschicht

/** Hauskörper mit Dach oder null, wenn ein flaches Dach genügt */
export function roofSolid(wasm: ManifoldToplevel, j: RoofJob, keep: <T extends { delete(): void }>(o: T) => T): Manifold | null {
  const { roof } = j, polys = j.whole.toPolygons() as Pt[][], outer = polys.filter((r) => signedArea(r) > 0);
  if (outer.length !== 1) return null;
  const ring = outer[0], B = minBox(ring), area = signedArea(ring);
  if (B.b < 1e-3) return null;
  const short = (2 * B.b) / j.flat; // m
  if (roof.guess && (polys.length > 1 || area < 0.8 * 4 * B.a * B.b || short < 4 || short > 16 || area / j.flat ** 2 > 400)) return null;
  // First längs der langen Seite; eine bekannte Fallrichtung oder „quer“ dreht ihn
  let turn = !!roof.across, sign = 1;
  if (roof.direction !== undefined) {
    const t = (roof.direction * Math.PI) / 180, r = (j.rotation * Math.PI) / 180, E = Math.sin(t), N = Math.cos(t), d: Pt = [E * Math.cos(r) - N * Math.sin(r), E * Math.sin(r) + N * Math.cos(r)];
    const along = d[0] * B.u[0] + d[1] * B.u[1], side = -d[0] * B.u[1] + d[1] * B.u[0];
    turn = Math.abs(along) > Math.abs(side); sign = Math.sign(turn ? -along : side) || 1;
  }
  const u: Pt = turn ? [-B.u[1], B.u[0]] : B.u, a = (turn ? B.b : B.a) + 0.02, b = (turn ? B.a : B.b) + 0.02;
  const wide = (2 * b) / j.flat, high = (j.to - j.ground) / j.mm;
  const pitch = { gabled: 0.42, hipped: 0.38, half_hipped: 0.42, mansard: 0.4, gambrel: 0.45, round: 0.3, skillion: 0.18, pyramidal: 0.5, dome: 0.5, onion: 0.9 }[roof.shape];
  const known = roof.height !== undefined, rm = roof.height ?? Math.min(pitch * (/pyramidal|dome|onion/.test(roof.shape) ? short : wide), 9, Math.max(1, high * 0.6));
  const rise = rm * j.mm;
  if (rise < LAYER) return null;
  // Ist die Gesamthöhe bekannt, liegt das Dach darin; sonst sitzt es zur Hälfte auf der geschätzten Höhe
  const eave = Math.max(j.ground + LAYER, j.to - (roof.total || known ? rise : rise / 2)), top = eave + rise, low = j.from - 1;
  const cut = (shape: Manifold) => keep(keep(keep(j.base.extrude(top + 1 - j.from)).translate(0, 0, j.from)).intersect(shape));
  if (/pyramidal|dome|onion/.test(roof.shape)) {
    const c = centroid(ring);
    if (star(ring, c)) {
      const P: [number, number][] = roof.shape === 'pyramidal' ? [] : roof.shape === 'dome' ? [15, 32, 48, 62, 75].map((g) => [Math.cos((g * Math.PI) / 180), Math.sin((g * Math.PI) / 180)]) : [[1.0, 0.12], [0.93, 0.27], [0.75, 0.42], [0.48, 0.56], [0.24, 0.7], [0.1, 0.85]];
      return cut(keep(tent(wasm, ring, c, low, eave, rise, P)));
    }
  }
  const pts: [number, number, number][] = [], at = (s: number, t: number, z: number) => pts.push([B.c[0] + s * u[0] - t * u[1], B.c[1] + s * u[1] + t * u[0], z]);
  const both = (s: number, t: number, z: number) => { for (const q of s ? [-s, s] : [0]) for (const r of t ? [-t, t] : [0]) at(q, r, z); };
  both(a, b, low);
  if (roof.shape === 'skillion') { for (const s of [-a, a]) { at(s, sign * b, eave); at(s, -sign * b, top); } }
  else {
    both(a, b, eave);
    if (roof.shape === 'gabled') both(a, 0, top);
    else if (roof.shape === 'half_hipped') { both(a, b * 0.45, eave + rise * 0.55); both(Math.max(0, a - b * 0.45), 0, top); }
    else if (roof.shape === 'mansard') { const i = Math.min(a, b) * 0.28; both(a - i, b - i, eave + rise * 0.72); both(Math.max(0, a - b * 0.9), 0, top); }
    else if (roof.shape === 'gambrel') { both(a, b * 0.68, eave + rise * 0.65); both(a, 0, top); }
    else if (roof.shape === 'round') { for (const g of [18, 36, 54, 72]) both(a, b * Math.cos((g * Math.PI) / 180), eave + rise * Math.sin((g * Math.PI) / 180)); both(a, 0, top); }
    else both(Math.max(0, a - b), 0, top); // Walm; auch Zelt und Kuppel über verwinkelten Grundrissen
  }
  return cut(keep(wasm.Manifold.hull(pts)));
}

function centroid(r: Pt[]): Pt {
  let x = 0, y = 0, s = 0;
  r.forEach(([a, b], i) => { const [c, d] = r[(i + 1) % r.length], k = a * d - c * b; x += (a + c) * k; y += (b + d) * k; s += k; });
  return [x / (3 * s), y / (3 * s)];
}
/** Sieht die Mitte jede Kante des Umrisses? */
const star = (r: Pt[], c: Pt) => r.every(([x, y], i) => { const [u, v] = r[(i + 1) % r.length]; return (x - c[0]) * (v - c[1]) - (y - c[1]) * (u - c[0]) > 1e-7; });

/** Umriss, der über die Stufen `P` (Anteil des Umrisses, Anteil der Dachhöhe) zur Spitze läuft */
function tent(wasm: ManifoldToplevel, ring: Pt[], c: Pt, low: number, eave: number, rise: number, P: [number, number][]): Manifold {
  const n = ring.length, levels: [number, number][] = [[1, low], [1, eave], ...P.map(([s, h]): [number, number] => [s, eave + h * rise])], v: number[] = [], t: number[] = [];
  // minimal größer als der Umriss, damit die Wände vom Grundriss kommen und nicht doppelt liegen
  for (const [s, z] of levels) for (const [x, y] of ring) { const k = s * (1 + 0.02 / Math.max(0.05, Math.hypot(x - c[0], y - c[1]))); v.push(c[0] + (x - c[0]) * k, c[1] + (y - c[1]) * k, z); }
  const bottom = v.length / 3; v.push(c[0], c[1], low, c[0], c[1], eave + rise);
  for (let i = 0; i < n; i++) {
    const k = (i + 1) % n, last = (levels.length - 1) * n;
    t.push(bottom, k, i, bottom + 1, last + i, last + k);
    for (let l = 0; l + 1 < levels.length; l++) { const a = l * n + i, b = l * n + k; t.push(a, b, b + n, a, b + n, a + n); }
  }
  return new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: new Float32Array(v), triVerts: new Uint32Array(t) }));
}
