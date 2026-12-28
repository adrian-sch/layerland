import { contours } from './canopy';
import { Frame, bboxOf, inRing, layout, signedArea, simplify, type Pt } from './geo';
import type { Area } from './osm';
import type { Params } from './params';
import type { Grid } from './trees';

/**
 * Wahrzeichen aus dem 3D Model Repository (3dmr.eu), der freien Modellsammlung zu OpenStreetMap.
 * Die Modelle sind selten geschlossene Körper. Gedruckt wird deshalb ihre Oberfläche von oben gesehen, bis zum Boden gefüllt:
 * immer geschlossen, ohne Überhänge und ohne Stützen druckbar. Durchblicke (Torbögen, Beine des Eiffelturms) sind dadurch zu.
 */
export interface Landmark { /** Modell-mm */ g: Grid; /** Höhe in mm über dem Bezugspunkt */ z: Float32Array; at: Pt }
export interface Model { id: number; title: string; lat: number; lon: number; license: number; /** Dreiecke, je Ecke Ost, Nord, Höhe in Metern */ tri: Float32Array }

const API = 'https://3dmr.eu/api/';
const MAX_BYTES = 30e6, MAX_MODELS = 15;
/** Modelle, die nicht in Metern oder an falscher Stelle vorliegen: Maßstab aus der Gesamthöhe, Fußpunkt `lift` Meter über dem Boden */
const FIX: Record<number, { height: number; lift?: number; lat?: number; lon?: number }> = {
  74: { height: 69.3, lift: 23.7, lat: 40.689253, lon: -74.044532 }, // Freiheitsstatue: Modell beginnt über dem sternförmigen Fort, Fackel bei 93 m
  71: { height: 102 }, // Atomium
};

/** Liest die Dreiecke einer GLB-Datei; y zeigt nach oben, −z nach Norden. */
export function readGlb(buf: ArrayBuffer): Float32Array {
  const d = new DataView(buf); if (buf.byteLength < 20 || d.getUint32(0, true) !== 0x46546c67) throw new Error('keine GLB-Datei');
  const n = d.getUint32(12, true), start = 28 + n, m4 = (a: number[], b: number[]) => Array.from({ length: 16 }, (_, i) => { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + (i % 4)] * b[(i >> 2) * 4 + k]; return s; });
  type Access = { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean };
  type Node = { mesh?: number; children?: number[]; matrix?: number[]; rotation?: number[]; scale?: number[]; translation?: number[] };
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n))) as { scene?: number; scenes: { nodes: number[] }[]; nodes: Node[]; meshes: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[]; accessors: Access[]; bufferViews: { byteOffset?: number; byteStride?: number }[]; extensionsRequired?: string[] };
  const foreign = (j.extensionsRequired ?? []).filter((e) => e !== 'KHR_mesh_quantization'); if (foreign.length) throw new Error(`Erweiterung ${foreign.join(', ')}`);
  const TYPE: Record<number, [number, (o: number) => number, number]> = { 5120: [1, (o) => d.getInt8(o), 127], 5121: [1, (o) => d.getUint8(o), 255], 5122: [2, (o) => d.getInt16(o, true), 32767], 5123: [2, (o) => d.getUint16(o, true), 65535], 5125: [4, (o) => d.getUint32(o, true), 1], 5126: [4, (o) => d.getFloat32(o, true), 1] };
  const read = (i: number, w: number) => {
    const a = j.accessors[i], out = new Float64Array(a.count * w); if (a.bufferView === undefined) return out;
    const v = j.bufferViews[a.bufferView], [size, get, one] = TYPE[a.componentType], stride = v.byteStride ?? size * w, o = start + (v.byteOffset ?? 0) + (a.byteOffset ?? 0), f = a.normalized ? 1 / one : 1;
    for (let k = 0; k < a.count; k++) for (let c = 0; c < w; c++) out[k * w + c] = get(o + k * stride + c * size) * f;
    return out;
  };
  const out: number[][] = []; let total = 0;
  const walk = (i: number, up: number[], depth: number) => {
    const q = j.nodes[i], [x, y, z, w] = q.rotation ?? [0, 0, 0, 1], [a, b, c] = q.scale ?? [1, 1, 1], t = q.translation ?? [0, 0, 0];
    const M = m4(up, q.matrix ?? [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, t[0], t[1], t[2], 1]);
    for (const r of q.mesh === undefined ? [] : j.meshes[q.mesh].primitives) {
      if ((r.mode ?? 4) !== 4 || r.attributes.POSITION === undefined) continue;
      const v = read(r.attributes.POSITION, 3), ix = r.indices === undefined ? null : read(r.indices, 1), part: number[] = [];
      for (let k = 0; k < (ix?.length ?? v.length / 3); k++) { const o = (ix ? ix[k] : k) * 3, [X, Y, Z] = [v[o], v[o + 1], v[o + 2]], at = (e: number) => M[e] * X + M[e + 4] * Y + M[e + 8] * Z + M[e + 12]; part.push(at(0), -at(2), at(1)); }
      part.length -= part.length % 9; out.push(part); total += part.length;
    }
    if (depth < 40) for (const k of q.children ?? []) walk(k, M, depth + 1);
  };
  for (const i of j.scenes[j.scene ?? 0].nodes) walk(i, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], 0);
  const tri = new Float32Array(total); let o = 0; for (const q of out) { tri.set(q, o); o += q.length; }
  return tri;
}

const cache = new Map<number, Promise<Model | null>>();
const get = async (path: string) => { const r = await fetch(API + path, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; };
function load(id: number): Promise<Model | null> {
  let m = cache.get(id);
  if (!m) {
    m = (async () => {
      const info = await (await get(`info/${id}`)).json() as { title: string; lat: number | null; lon: number | null; license: number };
      if (info.lat === null || info.lon === null) return null;
      const r = await get(`model/${id}`); if (Number(r.headers.get('content-length')) > MAX_BYTES) { void r.body?.cancel(); return null; }
      let tri: Float32Array; try { tri = readGlb(await r.arrayBuffer()); } catch (e) { console.info('Wahrzeichen', id, e); return null; }
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], fix = FIX[id];
      for (let i = 0; i < tri.length; i++) { const c = i % 3; if (tri[i] < lo[c]) lo[c] = tri[i]; if (tri[i] > hi[c]) hi[c] = tri[i]; }
      if (fix) { const s = fix.height / (hi[2] - lo[2]); for (let i = 0; i < tri.length; i++) tri[i] = i % 3 === 2 ? (tri[i] - lo[2]) * s + (fix.lift ?? 0) : tri[i] * s; }
      else if (Math.max(hi[0] - lo[0], hi[1] - lo[1]) < 3 || hi[2] < 1) return null; // kein Maßstab in Metern oder nur eine Kleinigkeit
      return { id, title: info.title, lat: fix?.lat ?? info.lat, lon: fix?.lon ?? info.lon, license: info.license, tri };
    })();
    m.catch(() => cache.delete(id)); cache.set(id, m);
  }
  return m;
}

export async function loadLandmarks(p: Params): Promise<Model[]> {
  const F = new Frame(p), L = layout(p), r = Math.ceil((Math.hypot(L.width, L.height) / 2 / 1000) * F.n), ids = new Set<number>();
  for (let page = 1; page <= 6; page++) { const list = await (await get(`search/${p.lat.toFixed(5)}/${p.lon.toFixed(5)}/${r}/${page}`)).json() as number[]; list.forEach((i) => ids.add(i)); if (list.length < 20) break; }
  const out: Model[] = [], todo = [...ids].sort((a, b) => a - b).slice(0, MAX_MODELS);
  await Promise.all(Array.from({ length: 3 }, async () => { for (let i; (i = todo.shift()) !== undefined;) { const m = await load(i); if (m) { const [x, y] = F.toModel(m.lon, m.lat); if (Math.abs(x) < L.width / 2 && Math.abs(y) < L.height / 2) out.push(m); } } }));
  return out.sort((a, b) => a.id - b.id);
}

/** Oberfläche des Modells von oben als Höhenraster samt Grundriss */
export function toArea(p: Params, m: Model): Area | null {
  const F = new Frame(p), k = 1000 / F.n, a = (p.rotation * Math.PI) / 180, c = Math.cos(a) * k, s = Math.sin(a) * k, up = k * p.buildingMult, at = F.toModel(m.lon, m.lat), T = m.tri, n = T.length / 3;
  const X = new Float32Array(n), Y = new Float32Array(n); let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, high = 0;
  for (let i = 0; i < n; i++) { const e = T[i * 3], o = T[i * 3 + 1]; X[i] = at[0] + e * c - o * s; Y[i] = at[1] + e * s + o * c; x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i]); y1 = Math.max(y1, Y[i]); high = Math.max(high, T[i * 3 + 2]); }
  if (Math.max(x1 - x0, y1 - y0) < 1) return null; // im Druck kleiner als 1 mm
  const grow = p.fine === 'thicken' ? p.nozzle * 0.6 : 0, pad = grow + 0.5, step = Math.max(0.08, Math.sqrt(((x1 - x0 + 2 * pad) * (y1 - y0 + 2 * pad)) / 250_000));
  const g: Grid = { x0: x0 - pad, y0: y0 - pad, step, nx: Math.ceil((x1 - x0 + 2 * pad) / step) + 1, ny: Math.ceil((y1 - y0 + 2 * pad) / step) + 1 }, { nx, ny } = g;
  let z: Float32Array = new Float32Array(nx * ny);
  for (let t = 0; t < n; t += 3) {
    const [ax, ay, bx, by, cx, cy] = [X[t], Y[t], X[t + 1], Y[t + 1], X[t + 2], Y[t + 2]].map((v, i) => (v - (i % 2 ? g.y0 : g.x0)) / step), az = T[t * 3 + 2], bz = T[t * 3 + 5], cz = T[t * 3 + 8], D = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    for (const [u, v, h] of [[ax, ay, az], [bx, by, bz], [cx, cy, cz]]) { const o = Math.round(v) * nx + Math.round(u); if (h > z[o]) z[o] = h; }
    if (Math.abs(D) < 1e-9) continue;
    for (let j = Math.ceil(Math.min(ay, by, cy)); j <= Math.max(ay, by, cy); j++) for (let i = Math.ceil(Math.min(ax, bx, cx)); i <= Math.max(ax, bx, cx); i++) {
      const u = ((i - ax) * (cy - ay) - (cx - ax) * (j - ay)) / D, v = ((bx - ax) * (j - ay) - (i - ax) * (by - ay)) / D;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) { const h = az + u * (bz - az) + v * (cz - az), o = j * nx + i; if (h > z[o]) z[o] = h; }
    }
  }
  const widen = (f: Float32Array, r: number, only = false) => {
    const e = Math.ceil(r / step), out = f.slice();
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const o = j * nx + i; if (only && f[o]) continue; for (let b = -e; b <= e; b++) for (let q = -e; q <= e; q++) if ((q * q + b * b) * step * step <= r * r + 1e-9 && i + q >= 0 && j + b >= 0 && i + q < nx && j + b < ny) out[o] = Math.max(out[o], f[o + b * nx + q]); }
    return out;
  };
  if (grow) z = widen(z, grow);
  // Viele Modelle stehen auf einer dünnen Bodenplatte, die gehört nicht zum Bauwerk
  const floor = Math.min(3, high * 0.08); for (let i = 0; i < z.length; i++) if (z[i] < floor) z[i] = 0;
  const rings = contours(z.map((v) => (v ? 1 : 0)), g, 0.5).map((q) => simplify([...q, q[0]], step * 0.6).slice(0, -1)).filter((q) => q.length > 2 && Math.abs(signedArea(q)) > 0.15);
  if (!rings.some((q) => signedArea(q) > 0)) return null;
  return { rings, bbox: bboxOf(rings.flat()), height: high, landmark: { g, z: widen(z, step * 2.3, true).map((v) => v * up), at } };
}

const RICH = 25; // so viele Gebäudeteile in fast voller Höhe: Die Karte ist hier genauer als das Modell (etwa Kölner Dom)
/** Anteil eines Gebäudes, der unter dem Modell liegt; niedrigere als `lift` bleiben als Unterbau stehen */
function share(a: Area, b: Area, lift: number): number {
  if (b.bbox.x0 > a.bbox.x1 || b.bbox.x1 < a.bbox.x0 || b.bbox.y0 > a.bbox.y1 || b.bbox.y1 < a.bbox.y0 || (b.height ?? 9) < lift + 1) return 0;
  const { g, z } = a.landmark!, w = (b.bbox.x1 - b.bbox.x0) / 12, h = (b.bbox.y1 - b.bbox.y0) / 12; let all = 0, hit = 0;
  for (let j = 0.5; j < 12; j++) for (let i = 0.5; i < 12; i++) {
    const x = b.bbox.x0 + i * w, y = b.bbox.y0 + j * h; if (!b.rings.reduce((q, r) => q !== inRing(x, y, r), false)) continue;
    all++; const u = Math.round((x - g.x0) / g.step), v = Math.round((y - g.y0) / g.step); if (u >= 0 && v >= 0 && u < g.nx && v < g.ny && z[v * g.nx + u] > 0) hit++;
  }
  return all ? hit / all : 0;
}
/** Setzt Wahrzeichen ein und nimmt die Gebäude heraus, die sie ersetzen. */
export function addLandmarks(p: Params, buildings: Area[], models: Model[]): { areas: Area[]; used: Model[] } {
  const used: Model[] = [], marks: Area[] = []; let rest = buildings;
  for (const m of models) {
    let a = toArea(p, m); if (!a) continue;
    const lift = FIX[m.id]?.lift ?? 0, high = a.height ?? 0, touch = (q: Area) => rest.map((b) => [b, share(q, b, lift)] as const).filter(([, f]) => f > 0.1);
    let near = touch(a);
    if (!FIX[m.id]) {
      // Manche Modelle stehen im Archiv einige Meter daneben: Schwerpunkt der hohen Teile auf den der Karte schieben
      const { g, z } = a.landmark!, up = (new Frame(p).n / 1000) / p.buildingMult; let c = 0, cx = 0, cy = 0, w = 0, wx = 0, wy = 0;
      z.forEach((v, k) => { if (v * up > high / 2) { c++; cx += g.x0 + (k % g.nx) * g.step; cy += g.y0 + Math.floor(k / g.nx) * g.step; } });
      for (const [b] of near) if ((b.height ?? 9) > high / 2) { const s = signedArea(b.rings[0]); w += s; wx += (s * (b.bbox.x0 + b.bbox.x1)) / 2; wy += (s * (b.bbox.y0 + b.bbox.y1)) / 2; }
      if (c && w) {
        const dx = wx / w - cx / c, dy = wy / w - cy / c, far = (Math.hypot(dx, dy) * new Frame(p).n) / 1000;
        if (far > 1.5 && far < 30) { const F = new Frame(p), [x, y] = F.toModel(m.lon, m.lat), [lon, lat] = F.toLonLat(x + dx, y + dy); a = toArea(p, { ...m, lat, lon }) ?? a; near = touch(a); }
      }
    }
    const under = near.filter(([, f]) => f > 0.2).map(([b]) => b); // hohe Teile gehören auch am Rand zum Bauwerk
    const covered = new Set(near.filter(([b, f]) => f >= 0.5 || (b.height ?? 9) > lift + high * 0.3).map(([b]) => b));
    if (under.length >= RICH && Math.max(...under.map((b) => b.height ?? 9)) > high * 0.8) continue;
    rest = rest.filter((b) => !covered.has(b)); used.push(m); marks.push(a);
  }
  return { areas: [...rest, ...marks], used };
}
export const creditOf = (m: Model) => `Modell „${m.title}“: https://3dmr.eu/model/${m.id}, ${m.license === 1 ? 'CC BY 4.0' : 'dort als CC0 1.0 veröffentlicht'}, vereinfacht`;
