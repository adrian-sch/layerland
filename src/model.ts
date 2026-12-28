import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { LAYERS } from './layers';
import { Frame, bboxOf, overlaps, simplify, type Pt, type Tile } from './geo';
import type { Area, Features, Line } from './osm';
import type { Params } from './params';
import { heightAt, type Field } from './terrain';
import type { Font } from 'opentype.js';
import { rasterize, treeBumps, treeShape, treeStyle, type Grid } from './trees';
import { buildPlinth, hasPlinth } from './plinth';
import { minBox, roofSolid } from './roofs';
import type { Shell } from './lod2';
import { canopyBumps, type Canopy } from './canopy';

export interface Body { id: string; name: string; color: string; /** xyz in mm, relativ zur Kachelmitte */ pos: Float32Array; tri: Uint32Array }
export type Mode = 'color' | 'single';

const MIN_FEATURE = 0.12; // halbe Mindestbreite von Restflächen (mm); schmaler ist nicht druckbar
const TOUCH = 0.015; // mm
const SEAT = 2; // mm: so tief sitzt die Einlege-Strecke an ihrer tiefsten Stelle im Gelände
const UNDER = 0.2; // mm Luft unter dem Einlegeteil, damit es nicht aufsitzt
const EPS_FLOOR = 0.8; // so viel Boden bleibt unter jeder Vertiefung

/** Linie als Vereinigung aus Rechtecken und Kreisscheiben an Knicken und Enden */
function lineContours(l: Line, out: Pt[][]) {
  const r = l.width / 2, n = r > 1 ? 16 : 10, p = l.pts;
  for (let i = 0; i < p.length; i++) {
    if (i) {
      const dx = p[i][0] - p[i - 1][0], dy = p[i][1] - p[i - 1][1], len = Math.hypot(dx, dy);
      if (len < 1e-6) continue;
      const ox = (-dy / len) * r, oy = (dx / len) * r;
      out.push([[p[i - 1][0] - ox, p[i - 1][1] - oy], [p[i][0] - ox, p[i][1] - oy], [p[i][0] + ox, p[i][1] + oy], [p[i - 1][0] + ox, p[i - 1][1] + oy]]);
    }
    out.push(Array.from({ length: n }, (_, k): Pt => [p[i][0] + r * Math.cos((k * 2 * Math.PI) / n), p[i][1] + r * Math.sin((k * 2 * Math.PI) / n)]));
  }
}

/**
 * Kanten, an denen sich zwei Oberflächen nur berühren. Nach dem Zusammenfassen gleicher Punkte (STL kennt nur Koordinaten)
 * hingen dort vier statt zwei Dreiecke. Liefert je Stelle [x, y, z0, z1].
 */
export function touchingEdges(pos: Float32Array, tri: Uint32Array): [number, number, number, number][] {
  const n = pos.length / 3, bits = new Int32Array(pos.buffer, pos.byteOffset, pos.length);
  let cap = 1; while (cap < n * 2) cap *= 2;
  const table = new Int32Array(cap).fill(-1), first = new Int32Array(n), dup = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i++) {
    const a = i * 3;
    let h = (Math.imul(bits[a], 73856093) ^ Math.imul(bits[a + 1], 19349663) ^ Math.imul(bits[a + 2], 83492791));
    h = (h ^ (h >>> 15)) & (cap - 1);
    for (; table[h] >= 0; h = (h + 1) & (cap - 1)) { const b = table[h] * 3; if (bits[a] === bits[b] && bits[a + 1] === bits[b + 1] && bits[a + 2] === bits[b + 2]) break; }
    if (table[h] < 0) { table[h] = i; first[i] = i; } else { first[i] = table[h]; dup[i] = dup[table[h]] = 1; any = true; }
  }
  if (!any) return [];
  const count = new Map<string, number>();
  for (let t = 0; t < tri.length; t += 3) for (let k = 0; k < 3; k++) {
    const u = tri[t + k], v = tri[t + ((k + 1) % 3)];
    // Oft ist nur ein Endpunkt doppelt vorhanden, der andere gehört beiden Oberflächen
    if ((!dup[u] && !dup[v]) || first[u] === first[v]) continue;
    const key = first[u] < first[v] ? `${first[u]},${first[v]}` : `${first[v]},${first[u]}`;
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count].filter(([, c]) => c > 2).map(([k]) => {
    const [u, v] = k.split(',').map((i) => Number(i) * 3);
    return [(pos[u] + pos[v]) / 2, (pos[u + 1] + pos[v + 1]) / 2, Math.min(pos[u + 2], pos[v + 2]), Math.max(pos[u + 2], pos[v + 2])];
  });
}

export class ModelBuilder {
  private tours: { id: string; name: string; color: string; lines: Line[] }[];
  treeCount = 0;
  /** Gebäude, die ein echtes oder angenommenes Dach bekommen haben */
  roofed = new Set<Area>();
  /** Gebäude, die in einer berechneten Kachel stehen (geladen werden immer mehr) */
  built = new Set<Area>();
  /** Was schmaler ist, als die Düse sauber druckt: Gebäude und Ebenen mit zu dünnen Linien */
  tooFine = { buildings: new Set<Area>(), lines: new Set<string>() };
  /** größte Höhe der Einlege-Streckeen in mm und Anzahl loser Stücke */
  insert = { height: 0, pieces: 0 };
  plinthInfo: { cap: number; missing: string[] } | null = null;
  constructor(private wasm: ManifoldToplevel, private p: Params, private field: Field, private feat: Features, private font?: Font, /** Obergrenze der Rasterpunkte für Bäume je Kachel */ private treeCells = 1_500_000, /** gemessene Bäume statt geschätzter */ private canopy: Canopy | null = null) {
    const F = new Frame(p);
    this.tours = p.tours.filter((t) => t.on).map((t, i) => ({
      id: `tour${i + 1}`, name: t.name, color: t.color,
      lines: t.segments.map((s) => simplify(s.map(([lon, lat]) => F.toModel(lon, lat)), 0.05)).filter((s) => s.length > 1)
        .map((pts) => ({ pts, width: p.tourWidth, bbox: bboxOf(pts) })),
    }));
  }

  /** Geschlossener Geländekörper über dem Kachelbereich, Oberseite = Gelände + Sockel, Unterseite weit unter 0. */
  private terrainSolid(tile: Tile): Manifold {
    const f = this.field, { base } = this.p, low = -60;
    const i0 = Math.max(0, Math.floor((tile.bbox.x0 - f.x0) / f.step + 1e-6) - 1), i1 = Math.min(f.nx - 1, Math.ceil((tile.bbox.x1 - f.x0) / f.step - 1e-6) + 1);
    const j0 = Math.max(0, Math.floor((tile.bbox.y0 - f.y0) / f.step + 1e-6) - 1), j1 = Math.min(f.ny - 1, Math.ceil((tile.bbox.y1 - f.y0) / f.step - 1e-6) + 1);
    const g: Grid = { x0: f.x0 + i0 * f.step - tile.cx, y0: f.y0 + j0 * f.step - tile.cy, step: f.step, nx: i1 - i0 + 1, ny: j1 - j0 + 1 };
    return this.solidUnder(g, (i, j) => f.z[(j0 + j) * f.nx + i0 + i] + base, low);
  }

  /** Waldoberfläche mit Bäumen über dem Bereich `s`; `room` = Wald ohne Straßen und Häuser, darf über die Kachel hinausreichen. */
  private treeSolid(tile: Tile, s: CrossSection, room: CrossSection, relief: number, keep: <T extends { delete(): void }>(o: T) => T): Manifold | null {
    const { p, field } = this, style = treeStyle(p);
    if (!style) return null;
    const shape = treeShape(p, style), b = bboxOf((s.toPolygons() as Pt[][]).flat()), w = b.x1 - b.x0, h = b.y1 - b.y0, pad = shape.diameter;
    const step = Math.max(0.2, Math.min(0.5, shape.diameter / 8), Math.sqrt(((w + 2 * pad) * (h + 2 * pad)) / this.treeCells));
    const g: Grid = { x0: b.x0 - pad, y0: b.y0 - pad, step, nx: Math.ceil((w + 2 * pad) / step) + 1, ny: Math.ceil((h + 2 * pad) / step) + 1 };
    // Kuppen stehen ganz im Wald, damit am Waldrand keine angeschnittenen Bäume stehen
    const c = this.canopy, inside = (d: number) => rasterize(keep(room.offset(-d, 'Miter')).toPolygons() as Pt[][], g), at = { ...g, x0: g.x0 + tile.cx, y0: g.y0 + tile.cy };
    const { z, count } = c ? canopyBumps(c, at, inside(0.15)) : treeBumps(shape, at, style === 'blobs' ? inside(shape.diameter * 0.42) : null);
    if (!count) return null;
    this.treeCount += count;
    return keep(this.solidUnder(g, (i, j) => heightAt(field, g.x0 + i * step + tile.cx, g.y0 + j * step + tile.cy) + p.base + relief + z[j * g.nx + i], -60));
  }

  /**
   * Haus aus amtlichen Dachflächen: Jede Fläche wird bis zum Boden hochgezogen und oben mit ihrer Ebene schräg geschnitten.
   * Ein Hauch Überlappung verbindet die Stücke; mehr als die Firsthöhe kann dabei nicht herausstehen.
   */
  private shellSolid(tile: Tile, s: Shell, base: CrossSection, outline: CrossSection, from: number, least: number): Manifold {
    // Hunderte Häuser mit je etlichen Flächen: Zwischenstücke gleich wieder freigeben
    const bin: { delete(): void }[] = [], keep = <T extends { delete(): void }>(o: T): T => { bin.push(o); return o; };
    const { Manifold, CrossSection } = this.wasm, { p, field } = this, mm = (1000 * p.buildingMult) / new Frame(p).n;
    let lo = Infinity; for (const r of s.all) for (const [x, y] of r) lo = Math.min(lo, heightAt(field, x, y));
    // Sockel über den ganzen Grundriss: nichts verschwindet im Hang
    const solids = [keep(keep(base.extrude(least - from)).translate(0, 0, from))];
    for (const f of s.faces) {
      const pts = f.rings[0].map(([x, y], i): [number, number, number] => [x - tile.cx, y - tile.cy, p.base + lo + f.z[0][i] * mm]);
      let top = -Infinity, nx = 0, ny = 0, nz = 0, cx = 0, cy = 0, cz = 0;
      pts.forEach((a, i) => { const b = pts[(i + 1) % pts.length]; nx += (a[1] - b[1]) * (a[2] + b[2]); ny += (a[2] - b[2]) * (a[0] + b[0]); nz += (a[0] - b[0]) * (a[1] + b[1]); cx += a[0]; cy += a[1]; cz += a[2]; top = Math.max(top, a[2]); });
      const len = Math.hypot(nx, ny, nz) * Math.sign(nz);
      if (Math.abs(nz) < 1e-3 || Math.abs(nz / len) < 0.01 || top <= least) continue; // senkrecht, winzig oder ganz im Sockel
      const cs = keep(keep(keep(new CrossSection(f.rings.map((r) => r.map(([x, y]): Pt => [x - tile.cx, y - tile.cy])))).offset(TOUCH, 'Miter')).intersect(outline));
      if (cs.isEmpty()) continue;
      let m = keep(keep(cs.extrude(top - from)).translate(0, 0, from));
      const n: [number, number, number] = [-nx / len, -ny / len, -nz / len], k = pts.length;
      if (pts.some((a) => a[2] < top - 0.005)) m = keep(m.trimByPlane(n, (n[0] * cx + n[1] * cy + n[2] * cz) / k));
      if (!m.isEmpty()) solids.push(m);
    }
    const out = keep(Manifold.union(solids)).simplify(0.01); out.numTri(); // jetzt ausrechnen, nicht erst am Ende
    for (const o of bin) o.delete();
    return out;
  }

  private solidUnder({ x0, y0, step, nx, ny }: Grid, height: (i: number, j: number) => number, low: number): Manifold {
    const ring: number[] = [];
    for (let i = 0; i < nx - 1; i++) ring.push(i);
    for (let j = 0; j < ny - 1; j++) ring.push(j * nx + nx - 1);
    for (let i = nx - 1; i > 0; i--) ring.push((ny - 1) * nx + i);
    for (let j = ny - 1; j > 0; j--) ring.push(j * nx);
    const nTop = nx * ny, m = ring.length;
    const v = new Float32Array((nTop + m + 1) * 3), t = new Uint32Array(((nx - 1) * (ny - 1) * 2 + m * 3) * 3);
    let q = 0;
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      v[q++] = x0 + i * step; v[q++] = y0 + j * step; v[q++] = height(i, j);
    }
    for (const r of ring) { v[q++] = v[r * 3]; v[q++] = v[r * 3 + 1]; v[q++] = low; }
    v[q++] = (v[0] + v[(nTop - 1) * 3]) / 2; v[q++] = (v[1] + v[(nTop - 1) * 3 + 1]) / 2; v[q++] = low;
    let k = 0;
    const tri = (a: number, b: number, c: number) => { t[k++] = a; t[k++] = b; t[k++] = c; };
    const z = (a: number) => v[a * 3 + 2];
    for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      // Diagonale entlang der kleineren Höhendifferenz: Grate und Täler bleiben sauber
      if (Math.abs(z(a) - z(d)) <= Math.abs(z(b) - z(c))) { tri(a, b, d); tri(a, d, c); } else { tri(a, b, c); tri(b, d, c); }
    }
    for (let r = 0; r < m; r++) {
      const s = (r + 1) % m, a = ring[r], b = ring[s], A = nTop + r, B = nTop + s;
      tri(a, A, b); tri(b, A, B); tri(B, A, nTop + m);
    }
    return new this.wasm.Manifold(new this.wasm.Mesh({ numProp: 3, vertProperties: v, triVerts: t }));
  }

  private shape(tile: Tile, areas: Area[], lines: Line[], keep: <T extends { delete(): void }>(o: T) => T): CrossSection | null {
    const { CrossSection } = this.wasm, local = (r: Pt[]): Pt[] => r.map(([x, y]) => [x - tile.cx, y - tile.cy]);
    const simple: Pt[][] = [], parts: CrossSection[] = [];
    for (const a of areas) if (overlaps(a.bbox, tile.bbox)) {
      for (const rings of a.parts ?? [a.rings]) if (rings.length === 1) simple.push(local(rings[0])); else parts.push(keep(CrossSection.evenOdd(rings.map(local))));
    }
    for (const l of lines) if (overlaps(l.bbox, tile.bbox, l.width)) {
      // Nur die Abschnitte in Kachelnähe übernehmen; lange Wege laufen oft weit hinaus.
      let run: Pt[] = [];
      const flush = () => { if (run.length > 1) lineContours({ ...l, pts: local(run) }, simple); run = []; };
      for (let i = 1; i < l.pts.length; i++) {
        if (overlaps(bboxOf([l.pts[i - 1], l.pts[i]]), tile.bbox, l.width)) { if (!run.length) run.push(l.pts[i - 1]); run.push(l.pts[i]); } else flush();
      }
      flush();
    }
    if (simple.length) parts.push(keep(CrossSection.nonZero(simple)));
    if (!parts.length) return null;
    const u = parts.length > 1 ? keep(CrossSection.union(parts)) : parts[0];
    return u.isEmpty() ? null : u;
  }

  /** Form des Einlegeteils: enge Kehren verschmelzen, winzige Löcher und Reststücke entfallen, damit Teil und Schlitzwände halten. */
  private insertShape(raw: CrossSection, keep: <T extends { delete(): void }>(o: T) => T): CrossSection | null {
    const r = 0.7 + this.p.tourFit, size = (q: Pt[]) => q.reduce((s, [x, y], i) => { const [u, v] = q[(i + 1) % q.length]; return s + (x * v - u * y) / 2; }, 0);
    const closed = keep(keep(raw.offset(r, 'Round', 2, 24)).offset(-r, 'Round', 2, 24));
    const rings = (closed.toPolygons() as Pt[][]).filter((q) => { const a = size(q); return a > 0 ? a > this.p.tourWidth * 4 : a < -6; });
    if (!rings.length) return null;
    const s = keep(keep(new this.wasm.CrossSection(rings)).simplify(0.02));
    return s.isEmpty() ? null : s;
  }

  /** Schneidet die Touren als senkrechte Schlitze mit ebenem Boden aus und liefert die passenden Einlegeteile. */
  private inserts(tile: Tile, terrain: Manifold, outline: CrossSection, top: number, keep: <T extends { delete(): void }>(o: T) => T) {
    const { p, field } = this, cuts: Manifold[] = [], parts: { id: string; name: string; color: string; m: Manifold }[] = [];
    let used: CrossSection | null = null;
    for (const t of this.tours) {
      const raw = this.shape(tile, [], t.lines, keep);
      if (!raw) continue;
      let clipped = keep(raw.intersect(outline));
      if (used) clipped = keep(clipped.subtract(used));
      if (clipped.isEmpty()) continue;
      let s = this.insertShape(clipped, keep);
      if (s) s = keep(s.intersect(outline));
      if (s && used) s = keep(s.subtract(used));
      if (!s || s.isEmpty()) continue;
      let lo = Infinity;
      for (const r of s.toPolygons() as Pt[][]) r.forEach(([x, y], i) => {
        const [u, v] = r[(i + 1) % r.length], n = Math.max(1, Math.ceil(Math.hypot(u - x, v - y) / field.step));
        for (let k = 0; k < n; k++) lo = Math.min(lo, heightAt(field, x + ((u - x) * k) / n + tile.cx, y + ((v - y) * k) / n + tile.cy));
      });
      const floor = Math.max(EPS_FLOOR, p.base + lo - SEAT - UNDER), seat = floor + UNDER;
      const m = keep(keep(keep(s.extrude(top - seat)).translate(0, 0, seat)).intersect(keep(terrain.translate(0, 0, p.tourRelief))));
      if (m.isEmpty()) continue;
      const slot = keep(s.offset(p.tourFit, 'Miter'));
      // Ohne den Rand des Schlitzes; der Zuschlag hält Nachbarstrecken auseinander
      const around: CrossSection = keep(s.offset(2 * p.tourFit + 0.01, 'Miter'));
      used = used ? keep(used.add(around)) : around;
      cuts.push(keep(keep(slot.extrude(top + 200 - floor)).translate(0, 0, floor)));
      const b = m.boundingBox();
      this.insert.height = Math.max(this.insert.height, b.max[2] - b.min[2]);
      this.insert.pieces += (s.toPolygons() as Pt[][]).filter((q) => q.reduce((a, [x, y], i) => { const [u, v] = q[(i + 1) % q.length]; return a + x * v - u * y; }, 0) > 0).length;
      parts.push({ id: t.id, name: t.name, color: t.color, m });
    }
    return { cuts, parts };
  }

  /** Fehlende Breite eines Gebäudes in mm bis zur druckbaren Wand aus zwei Bahnen; 0 = breit genug oder von gleich hohen Nachbarn gestützt */
  private missing(tile: Tile, b: Area, raw: CrossSection, all: Area[], keep: <T extends { delete(): void }>(o: T) => T): number {
    const min = 2 * this.p.nozzle, width = Math.max(...(raw.toPolygons() as Pt[][]).map((r) => 2 * minBox(r).b));
    if (width >= min - 0.01) return 0;
    const tol = new Frame(this.p).n / 1000 / this.p.buildingMult; // 1 mm im Druck
    const near = all.filter((a) => a === b || ((a.height ?? 9) >= (b.height ?? 9) - tol && overlaps(a.bbox, b.bbox, min)));
    if (near.length > 1) {
      const u = keep(this.shape(tile, near, [], keep)!.offset(0.03, 'Miter')), wide = keep(keep(u.offset(-min / 2, 'Miter')).offset(min / 2 + 0.02, 'Miter'));
      if (keep(raw.intersect(wide)).area() > raw.area() * 0.6) return 0;
    }
    return min - width;
  }

  build(tile: Tile, mode: Mode): Body[] {
    const { Manifold, CrossSection } = this.wasm, { p, field } = this;
    const bin: { delete(): void }[] = [];
    const keep = <T extends { delete(): void }>(o: T): T => { bin.push(o); return o; };
    try {
      const outline = keep(new CrossSection([tile.poly.map(([x, y]): Pt => [x - tile.cx, y - tile.cy])]));
      const F = new Frame(p), thin = 1.1 * p.nozzle, top = Math.max(field.max, ...(this.feat.decks ?? []).map((d) => Math.max(...d.z))) + p.base + 20 + p.treeSize + (this.canopy?.top ?? 0);
      const terrain = keep(this.terrainSolid(tile));
      const block = keep(outline.extrude(top));
      let ground = keep(terrain.intersect(block));
      const bodies: { id: string; name: string; color: string; m: Manifold }[] = [];
      let taken: CrossSection | null = null;
      const claim = (s: CrossSection) => { taken = taken ? keep(taken.add(s)) : s; };

      const builds = (this.feat.areas.building ?? []).filter((a) => overlaps(a.bbox, tile.bbox));
      let buildings: Manifold | null = null;
      if (builds.length) {
        const solids: Manifold[] = [], feet: CrossSection[] = [];
        for (const b of builds) {
          let raw = this.shape(tile, [b], [], keep);
          if (!raw) continue;
          this.built.add(b);
          const lack = b.landmark ? 0 : this.missing(tile, b, raw, builds, keep);
          if (lack) { this.tooFine.buildings.add(b); if (p.fine === 'thicken') raw = keep(raw.offset(lack / 2, 'Miter')); }
          // Hauch von Überstand: Gebäude, die sich nur an einer Ecke berühren, ergäben sonst eine nicht-mannigfaltige Kante.
          const cs = keep(keep(raw.offset(TOUCH, 'Miter')).intersect(outline));
          if (cs.isEmpty()) continue;
          feet.push(cs);
          if (b.landmark) {
            const { g, z, at } = b.landmark, ground = p.base + heightAt(field, at[0], at[1]);
            const under = keep(this.solidUnder({ ...g, x0: g.x0 - tile.cx, y0: g.y0 - tile.cy }, (i, j) => ground + z[j * g.nx + i], -60));
            solids.push(keep(keep(under.intersect(keep(keep(cs.extrude(2000)).translate(0, 0, EPS_FLOOR)))).simplify(0.01)));
            continue;
          }
          let lo = Infinity, hi = -Infinity;
          for (const r of b.rings) for (const [x, y] of r) { const h = heightAt(field, x, y); if (h < lo) lo = h; if (h > hi) hi = h; }
          const h = Math.max(((b.height ?? 9) * 1000 * p.buildingMult) / F.n, p.minBuilding);
          const from = Math.max(EPS_FLOOR, p.base + lo - p.colorDepth), to = p.base + Math.max(lo + h, hi + p.minBuilding / 2);
          if (b.shell && !(lack && p.fine === 'thicken')) { // zu schmale Häuser werden beim Verbreitern zu schlichten Blöcken
            solids.push(keep(this.shellSolid(tile, b.shell, cs, outline, from, p.base + hi + p.minBuilding / 2)));
            if (b.shell.faces.some((f) => Math.max(...f.z[0]) - Math.min(...f.z[0]) > 0.3)) this.roofed.add(b);
            continue;
          }
          const roofed = b.roof && roofSolid(this.wasm, { base: cs, whole: raw, roof: b.roof, from, ground: p.base + hi, to, mm: (1000 * p.buildingMult) / F.n, flat: 1000 / F.n, rotation: p.rotation }, keep);
          if (roofed) this.roofed.add(b);
          solids.push(roofed || keep(keep(cs.extrude(to - from)).translate(0, 0, from)));
        }
        if (solids.length) { buildings = keep(Manifold.union(solids)); claim(keep(CrossSection.union(feet))); }
      }

      // Brücken: massive Wand unter der Fahrbahn, obenauf die Farbe ihrer Ebene
      const tops = new Map<string, Manifold>(), decks = (this.feat.decks ?? []).filter((d) => overlaps(d.bbox, tile.bbox, d.width));
      let bridges: Manifold | null = null, decked: CrossSection | null = null;
      for (const l of LAYERS) {
        const mine = decks.filter((d) => d.layer === l.id); if (!mine.length || !p.layers[l.id]?.on) continue;
        const relief = p.layers[l.id].relief, solids: Manifold[] = [];
        for (const d of mine) for (let i = 1; i < d.pts.length; i++) {
          if (!overlaps(bboxOf([d.pts[i - 1], d.pts[i]]), tile.bbox, d.width)) continue;
          const c: [number, number, number][] = [], r = d.width / 2 + TOUCH;
          for (const k of [i - 1, i]) for (let a = 0; a < 12; a++) for (const z of [EPS_FLOOR, Math.max(EPS_FLOOR + 0.2, p.base + d.z[k] + relief)]) c.push([d.pts[k][0] - tile.cx + r * Math.cos((a * Math.PI) / 6), d.pts[k][1] - tile.cy + r * Math.sin((a * Math.PI) / 6), z]);
          solids.push(keep(Manifold.hull(c)));
        }
        if (!solids.length) continue;
        let wall = keep(keep(Manifold.union(solids)).intersect(keep(outline.extrude(2000))));
        if (buildings) wall = keep(wall.subtract(buildings));
        let cap: Manifold | null = mode === 'color' ? keep(wall.subtract(keep(wall.translate(0, 0, -p.colorDepth)))) : null;
        for (const t of tops.values()) { wall = keep(wall.subtract(t)); if (cap) cap = keep(cap.subtract(t)); }
        if (cap) tops.set(l.id, cap);
        bridges = bridges ? keep(bridges.add(wall)) : wall;
        const foot = this.shape(tile, [], mine.map((d) => ({ pts: d.pts, width: d.width + 2 * TOUCH, bbox: d.bbox })), keep);
        if (foot) { const s = keep(foot.intersect(outline)); decked = decked ? keep(decked.add(s)) : s; }
      }
      const surface = bridges ? keep(terrain.add(bridges)) : terrain; // worauf eigene Strecken liegen
      if (bridges) { ground = keep(ground.add(bridges)); if (tops.size) ground = keep(ground.subtract(keep(Manifold.union([...tops.values()])))); }

      // Einfarbig mit Einlegeteil: Touren werden am Ende aus dem fertigen Modell geschnitten
      const separate = mode === 'single' && p.mono;
      const tourLayers = (separate ? [] : this.tours).map((t) => ({ ...t, areas: [] as Area[], relief: p.tourRelief }));
      const osmLayers = LAYERS.filter((l) => l.id !== 'building' && p.layers[l.id]?.on).map((l) => ({
        id: l.id, name: l.name, color: p.layers[l.id].color, relief: p.layers[l.id].relief,
        areas: this.feat.areas[l.id] ?? [], lines: this.feat.lines[l.id] ?? [],
      }));
      for (const l of [...tourLayers, ...osmLayers]) if (l.lines.some((q) => q.width < thin && overlaps(q.bbox, tile.bbox))) {
        this.tooFine.lines.add(l.name); if (p.fine === 'thicken') l.lines = l.lines.map((q) => (q.width < thin ? { ...q, width: thin } : q));
      }
      const raise: Manifold[] = [];
      for (const l of [...tourLayers, ...osmLayers]) {
        const own = l.id.startsWith('tour'), land = own ? surface : terrain;
        if (!own && decked) { claim(decked); decked = null; }
        const wooded = l.id === 'forest' && !!treeStyle(p);
        if (mode === 'single' && Math.abs(l.relief) < 0.01 && !wooded) {
          // Ohne Relief unsichtbar im einfarbigen Druck; Fläche trotzdem reservieren, damit nichts darunter durchscheint.
          const s = this.shape(tile, l.areas, l.lines, keep);
          if (s) claim(keep(s.intersect(outline)));
          continue;
        }
        const raw = this.shape(tile, l.areas, l.lines, keep);
        if (!raw) continue;
        const clipped = keep(raw.intersect(outline));
        const free = taken ? keep(clipped.subtract(taken)) : clipped;
        const least = p.fine === 'thicken' ? Math.max(MIN_FEATURE, p.nozzle / 2) : MIN_FEATURE;
        const open = keep(keep(keep(free.offset(-least, 'Miter')).offset(least - MIN_FEATURE * 0.02, 'Miter')).simplify(0.01));
        // Vereinfachen kann Ecken aufeinanderlegen; ein minimaler Einzug trennt solche Punktberührungen wieder.
        const s = keep(open.offset(-0.005, 'Miter'));
        const room = wooded ? (taken ? keep(raw.subtract(taken)) : raw) : null;
        claim(clipped);
        if (s.isEmpty()) continue;
        const relief = Math.max(l.relief, EPS_FLOOR - p.base), depth = Math.min(p.colorDepth, p.base + relief - EPS_FLOOR * 0.75);
        const prism = keep(s.extrude(top));
        const upper = relief ? keep(land.translate(0, 0, relief)) : land;
        const trees = room && this.treeSolid(tile, s, room, relief, keep);
        if (mode === 'single' && trees) {
          // Unter dem Wald eine Tasche öffnen, sonst lägen zwei fast gleiche Oberflächen übereinander
          ground = keep(ground.subtract(keep(prism.subtract(keep(terrain.translate(0, 0, relief - depth))))));
          raise.push(keep(prism.intersect(trees)));
        } else if (mode === 'single') {
          if (relief > 0) raise.push(keep(prism.intersect(upper)));
          else ground = keep(ground.subtract(keep(prism.subtract(upper))));
        } else {
          const pocket = keep(prism.subtract(keep(land.translate(0, 0, relief - depth))));
          ground = keep(ground.subtract(pocket));
          if (own) for (const [id, t] of tops) tops.set(id, keep(t.subtract(prism)));
          const m = keep(pocket.intersect(trees ?? upper)), t = tops.get(l.id);
          bodies.push({ id: l.id, name: l.name, color: l.color, m: t ? keep(m.add(t)) : m }); tops.delete(l.id);
        }
      }
      for (const [id, m] of tops) { const l = osmLayers.find((q) => q.id === id)!; bodies.push({ id, name: l.name, color: l.color, m }); }
      if (mode === 'single') {
        if (buildings) raise.push(buildings);
        if (raise.length) ground = keep(Manifold.union([ground, ...raise]));
        const ins = separate ? this.inserts(tile, surface, outline, top, keep) : null;
        if (ins?.cuts.length) ground = keep(ground.subtract(keep(Manifold.union(ins.cuts))));
        bodies.push({ id: 'model', name: 'Modell', color: p.mono ? p.monoColor : p.baseColor, m: ground }, ...(ins?.parts ?? []));
      } else {
        if (buildings) { ground = keep(ground.subtract(buildings)); bodies.unshift({ id: 'building', name: 'Gebäude', color: p.layers.building.color, m: buildings }); }
        bodies.unshift({ id: 'base', name: 'Gelände', color: p.baseColor, m: ground });
      }
      if (hasPlinth(p) && this.font) {
        const s = buildPlinth(this.wasm, p, tile, this.font, mode === 'color', keep);
        for (const b of bodies) b.m = keep(b.m.translate(0, 0, p.plinthHeight));
        if (mode === 'single') bodies[0].m = keep(bodies[0].m.add(s.solid));
        else {
          bodies.push({ id: 'plinth', name: 'Sockel', color: p.plinthColor, m: s.solid });
          if (s.text) bodies.push({ id: 'plinthText', name: 'Schrift', color: p.plinthTextColor, m: s.text });
        }
        this.plinthInfo = { cap: s.cap, missing: s.missing };
      }
      return bodies.filter((b) => {
        const st = b.m.status();
        if (st !== 'NoError') throw new Error(`Geometriefehler in Kachel ${tile.name}, Ebene ${b.name}: ${st}`);
        return !b.m.isEmpty();
      }).map(({ m, ...b }) => {
        let mesh = m.getMesh();
        // Berührungskanten mit einer unsichtbar kleinen Kerbe (0,04 mm) trennen
        for (let round = 0, body = m; round < 8; round++) {
          const bad = touchingEdges(mesh.vertProperties, mesh.triVerts);
          if (!bad.length) break;
          const notches = bad.map(([x, y, z0, z1]) => keep(keep(keep(Manifold.cube([0.04, 0.04, z1 - z0 + 0.02], true)).rotate(0, 0, 17 + round * 20)).translate(x, y, (z0 + z1) / 2)));
          body = keep(body.subtract(keep(Manifold.union(notches))));
          mesh = body.getMesh();
        }
        return { ...b, pos: new Float32Array(mesh.vertProperties), tri: new Uint32Array(mesh.triVerts) };
      });
    } finally {
      for (const o of bin) o.delete();
    }
  }
}
