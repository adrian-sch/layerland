import type { CrossSection, ManifoldToplevel } from 'manifold-3d';
import { Frame, bboxOf, layout, latOf, lonOf, mercX, mercY, overlaps, signedArea, simplify, type BBox, type Pt, type Tile } from './geo';
import type { Params } from './params';
import type { Field } from './terrain';
import { rasterize } from './trees';

/** Gewässer in Längen- und Breitengrad, je Fläche Außenring und Löcher */
export interface Waters { ocean: Pt[][][]; lake: Pt[][][]; river: Pt[][][] }
type Keep = <T extends { delete(): void }>(o: T) => T;

const THIN = 0.4; // mm: halbe Breite, unter der Landzungen und Molen entfallen
const MIN_PIECE = 25; // mm²: kleinere Inseln lohnen den Druck nicht
const DAM = 120; // m: halbe Breite, bis zu der ein Damm zum Festland durchtrennt wird
const SCRAP = 80; // mm²: kleinere Kachelreste kommen an die Nachbarkachel

/** Wirksamer Zuschnitt: Oval nur bei Rechtecken, Zeichnung nur, wenn es eine gibt */
export const cutOf = (p: Params) => ((p.cut === 'oval' && p.shape !== 'rect') || (p.cut === 'free' && (p.cutRing?.length ?? 0) < 3) ? 'none' : p.cut ?? 'none');
export const ovalRing = (a: number, b: number, n = 360): Pt[] => Array.from({ length: n }, (_, i): Pt => [a * Math.cos((2 * Math.PI * i) / n), b * Math.sin((2 * Math.PI * i) / n)]);

const scoped = <T>(f: (keep: Keep) => T): T => { const bin: { delete(): void }[] = []; try { return f((o) => { bin.push(o); return o; }); } finally { for (const o of bin) o.delete(); } };
const rings = (c: CrossSection) => c.toPolygons() as Pt[][];

/** Flächen vereinen; ein Hauch Überstand schließt die Nähte zwischen Kartenkacheln */
function area(wasm: ManifoldToplevel, polys: Pt[][][], to: (q: Pt) => Pt, seam: number, tol: number, box: BBox, keep: Keep): CrossSection | null {
  const { CrossSection } = wasm, parts: CrossSection[] = [];
  for (const g of polys) {
    const r = g.map((l) => simplify(l.map(to), tol)).filter((l) => l.length > 3); if (!r.length || !overlaps(bboxOf(r[0]), box)) continue;
    parts.push(keep(CrossSection.evenOdd(r)));
  }
  return parts.length ? keep(keep(CrossSection.union(parts)).offset(seam, 'Miter')) : null;
}

interface Piece { cs: CrossSection; area: number; whole: boolean }
/** Landstücke im Rechteck `box` nach Abzug des Wassers; `whole` = rundum von Wasser umgeben */
function pieces(wasm: ManifoldToplevel, water: CrossSection, box: BBox, fill: boolean, edge: number, keep: Keep, /** halbe Breite von Dämmen, die trennen statt verbinden */ dam = 0): Piece[] {
  const rect = keep(new wasm.CrossSection([[[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]]));
  const land = keep(rect.subtract(water)); let parts = land.decompose().map((c) => keep(c));
  if (dam) parts = splitDams(land, dam, box, keep);
  return parts.map((c) => {
    const b = bboxOf(rings(c).flat()), whole = b.x0 > box.x0 + edge && b.y0 > box.y0 + edge && b.x1 < box.x1 - edge && b.y1 < box.y1 - edge;
    const cs = fill ? keep(new wasm.CrossSection(rings(c).filter((r) => signedArea(r) > 0))) : c; return { cs, area: cs.area(), whole };
  }).sort((a, b) => b.area - a.area);
}

/** Trennt Land an schmalen Dämmen. Landzungen, die nur an einem Stück hängen, bleiben daran. */
function splitDams(land: CrossSection, dam: number, box: BBox, keep: Keep): CrossSection[] {
  const wide = keep(keep(keep(land.offset(-dam, 'Round', 2, 16)).offset(dam * 1.01, 'Round', 2, 16)).intersect(land)), main = wide.decompose().map((c) => keep(c));
  const reach = main.map((c) => keep(c.offset(dam * 0.05, 'Miter')));
  for (const c of keep(land.subtract(wide)).decompose()) {
    keep(c); const at = reach.flatMap((m, i) => (keep(m.intersect(c)).isEmpty() ? [] : [i]));
    // Reicht das Stück bis an den Rand, liegt das Festland vermutlich gleich dahinter
    const b = bboxOf(rings(c).flat()), out = b.x0 < box.x0 + 0.01 || b.y0 < box.y0 + 0.01 || b.x1 > box.x1 - 0.01 || b.y1 > box.y1 - 0.01;
    if (at.length === 1 && !out) main[at[0]] = keep(main[at[0]].add(keep(keep(c.offset(dam * 0.01, 'Miter')).intersect(land))));
  }
  return main;
}

/** Land im Ausschnitt: Meer weg; ohne passende Insel im Meer auch Inseln in Seen und Flüssen */
function landOf(wasm: ManifoldToplevel, p: Params, w: Waters, box: BBox, keep: Keep): CrossSection {
  const F = new Frame(p), to = ([x, y]: Pt) => F.toModel(x, y), cs = (l: Pt[][][]) => area(wasm, l, to, 0.02, 0.03, box, keep), total = (box.x1 - box.x0) * (box.y1 - box.y0);
  const sea = cs(w.ocean); let land = sea ? pieces(wasm, sea, box, false, 0.1, keep) : [];
  const good = (l: Piece[], share: number) => l.some((q) => q.whole && q.area > Math.max(MIN_PIECE, total * share));
  if (!good(land, 0.05)) for (const extra of [w.lake, [...w.lake, ...w.river]]) {
    const more = cs(extra); if (!more) continue;
    const l = pieces(wasm, sea ? keep(sea.add(more)) : more, box, true, 0.1, keep).filter((q) => q.whole);
    if (good(l, sea ? 0.2 : 0)) { land = l; break; }
  }
  if (sea && !land.some((q) => q.whole && q.area > total * 0.05)) { const l = pieces(wasm, sea, box, false, 0.1, keep, (DAM * 1000) / F.n); if (good(l, 0.2)) land = l; }
  land = land.filter((q) => q.area > MIN_PIECE);
  if (!land.length) throw new RangeError('Im Ausschnitt ist keine Insel oder Küste. Rahmen verschieben und „Rahmen an Insel anpassen“ drücken oder den Umriss selbst zeichnen.');
  if (p.cutOne) { const top = land.find((q) => q.whole && q.area > land[0].area * 0.1) ?? land[0]; land = [top]; }
  return keep(wasm.CrossSection.union(land.map((q) => q.cs)));
}

/** Umriss des Modells in mm; null = ganze Kacheln */
export function cutRings(wasm: ManifoldToplevel, p: Params, water: Waters | null): Pt[][] | null {
  const kind = cutOf(p), L = layout(p); if (kind === 'none') return null;
  if (kind === 'oval') return [ovalRing(L.width / 2, L.height / 2)];
  return scoped((keep) => {
    const box = { x0: -L.width / 2, y0: -L.height / 2, x1: L.width / 2, y1: L.height / 2 }, F = new Frame(p); let c: CrossSection;
    if (kind === 'free') c = keep(wasm.CrossSection.nonZero([simplify([...p.cutRing!, p.cutRing![0]].map(([x, y]) => F.toModel(x, y)), 0.05).slice(0, -1)]));
    else c = landOf(wasm, p, water!, box, keep);
    // Haarfeine Landzungen weg, dann nach Wunsch ein Streifen Meer dazu
    c = keep(keep(c.offset(-THIN, 'Miter')).offset(THIN + (kind === 'island' ? Math.max(0, p.cutMargin) : 0), 'Round', 2, 32));
    c = keep(keep(c.intersect(keep(new wasm.CrossSection([[[box.x0, box.y0], [box.x1, box.y0], [box.x1, box.y1], [box.x0, box.y1]]])))).simplify(0.02));
    if (c.area() < MIN_PIECE) throw new RangeError('Der Umriss liegt außerhalb der Kacheln. Rahmen verschieben oder neu zeichnen.');
    return rings(c);
  });
}

/** Schneidet die Kacheln auf den Umriss zu. Leere fallen weg, winzige Reste gehen an die Nachbarkachel. */
export function cutTiles(wasm: ManifoldToplevel, p: Params, cut: Pt[][] | null): Tile[] {
  const { tiles } = layout(p); if (!cut) return tiles;
  return scoped((keep) => {
    const { CrossSection } = wasm, whole = keep(new CrossSection(cut)), close = p.gap + 0.05;
    let list = tiles.flatMap((t) => keep(keep(new CrossSection([t.poly])).intersect(whole)).decompose().map((c) => { keep(c); return { t, c, area: c.area(), far: false }; })).filter((q) => q.area > 0.01);
    const small = (q: typeof list[number]) => q.area < SCRAP || keep(q.c.offset(-1, 'Miter')).isEmpty();
    for (let s; (s = list.filter((q) => !q.far && small(q)).sort((a, b) => a.area - b.area)[0]);) {
      const reach = keep(s.c.offset(close, 'Miter')), near = list.filter((q) => q !== s && q.t !== s!.t).map((q) => ({ q, touch: keep(reach.intersect(q.c)).area() })).filter((q) => q.touch > 0.01).sort((a, b) => b.touch - a.touch)[0];
      if (!near) { s.far = true; continue; }
      const both = keep(near.q.c.add(s.c)), bridged = keep(keep(keep(both.offset(close, 'Miter')).offset(-close, 'Miter')).intersect(keep(whole.intersect(keep(reach.offset(close, 'Miter'))))));
      near.q.c = keep(both.add(bridged)); near.q.area = near.q.c.area(); list = list.filter((q) => q !== s);
    }
    list = list.filter((q) => q.area >= MIN_PIECE);
    return tiles.flatMap((t) => {
      const mine = list.filter((q) => q.t === t); if (!mine.length) return [];
      const r = rings(keep(keep(CrossSection.union(mine.map((q) => q.c))).simplify(0.01))); return [{ ...t, rings: r, bbox: bboxOf(r.flat()) }];
    });
  });
}

/** Tiefster Punkt nur noch innerhalb des Umrisses: Der Boden wird nicht dicker als nötig. */
export function rebase(f: Field, cut: Pt[][], mmPerMeter: number) {
  if (f.nx <= 3) return;
  const inside = rasterize(cut, f); let lo = Infinity, hi = -Infinity;
  for (let j = 1; j < f.ny - 1; j++) for (let i = 1; i < f.nx - 1; i++) {
    const k = j * f.nx + i; if (!inside[k]) continue;
    // Nachbarn mitzählen, weil zwischen Rasterpunkten gemittelt wird
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) lo = Math.min(lo, f.z[k + b * f.nx + a]); hi = Math.max(hi, f.z[k]);
  }
  if (!Number.isFinite(lo)) return;
  for (let i = 0; i < f.z.length; i++) f.z[i] = Math.max(0, f.z[i] - lo);
  f.minElev += lo / mmPerMeter; f.maxElev = f.minElev + (hi - lo) / mmPerMeter; f.max = hi - lo;
}

/** Sucht die Insel um einen Ort: Der Suchbereich wächst, bis das Land ringsum Wasser hat. */
export async function findIsland(wasm: ManifoldToplevel, lat: number, lon: number, load: (box: [number, number, number, number]) => Promise<Waters>, progress: (f: number) => void): Promise<Pt[][] | null> {
  const k = Math.cos((lat * Math.PI) / 180), X = mercX(lon), Y = mercY(lat), to = ([x, y]: Pt): Pt => [(mercX(x) - X) * k, (mercY(y) - Y) * k], sizes = [1.5, 6, 20, 60, 130, 250];
  const found = async (pass: number) => {
    const rivers = pass === 2;
    for (const [i, km] of sizes.entries()) {
      progress((i / sizes.length + pass) / 3);
      const r = km * 1000, box = { x0: -r, y0: -r, x1: r, y1: r }, geo = ([x, y]: Pt): Pt => [lonOf(x / k + X), latOf(y / k + Y)], [w, s] = geo([-r, -r]), [e, n] = geo([r, r]), water = await load([s, w, n, e]);
      const hit = scoped((keep) => {
        const all = area(wasm, [...water.ocean, ...water.lake, ...(rivers ? water.river : [])], to, r / 20000, r / 4000, box, keep); if (!all) return null;
        const list = pieces(wasm, all, box, true, r / 100, keep, pass === 1 ? DAM : 0), spot = keep(new wasm.CrossSection([ovalRing(r / 200, r / 200, 12)])), here = list.find((q) => !keep(q.cs.intersect(spot)).isEmpty());
        // Mitten im Wasser, etwa bei Inselgruppen: das größte Stück im Suchbereich
        const best = here ?? list.find((q) => q.whole && q.area > r * r * 0.02); return best?.whole && best.area > 500 ? rings(best.cs).map((l) => l.map(geo)) : null;
      });
      if (hit) return hit;
    }
    return null;
  };
  return (await found(0)) ?? (await found(1)) ?? found(2);
}
