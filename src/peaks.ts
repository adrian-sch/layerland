import { Frame, type Pt } from './geo';
import type { Params } from './params';
import type { Field } from './terrain';

export interface Peak { name: string; lon: number; lat: number; ele: number }
const zFactor = (p: Params) => (1000 / new Frame(p).n) * p.zMult;
const refresh = (f: Field, zf: number) => {
  let max = 0;
  for (const v of f.z) if (v > max) max = v;
  f.max = max; f.maxElev = f.minElev + max / zf;
};
/** Ruft fn für alle Rasterpunkte im Umkreis auf (Abstand in mm, Richtung im Bogenmaß). */
function around(f: Field, [x, y]: Pt, rad: number, fn: (i: number, d: number, a: number) => void) {
  const n = Math.ceil(rad / f.step), ci = Math.round((x - f.x0) / f.step), cj = Math.round((y - f.y0) / f.step);
  for (let j = Math.max(0, cj - n); j <= Math.min(f.ny - 1, cj + n); j++) for (let i = Math.max(0, ci - n); i <= Math.min(f.nx - 1, ci + n); i++) {
    const dx = f.x0 + i * f.step - x, dy = f.y0 + j * f.step - y, d = Math.hypot(dx, dy);
    if (d <= rad) fn(j * f.nx + i, d, Math.atan2(dy, dx));
  }
}

/**
 * Manche Höhenkacheln enthalten falsch gefüllte Datenlücken, die weit über den höchsten Gipfel ragen (Torres del Paine: 6.700 m).
 * Solche Stellen werden samt Umgebung entfernt und glatt aus dem Rand ergänzt.
 */
export function repairField(p: Params, f: Field, peaks: Peak[]): boolean {
  const zf = zFactor(p), mm = 1000 / new Frame(p).n, top = Math.max(...peaks.map((q) => q.ele));
  if (peaks.length < 5 || f.maxElev < top + 300) return false;
  const limit = (top + 50 - f.minElev) * zf, r = Math.max(1, Math.round((600 * mm) / f.step)), bad = new Uint8Array(f.z.length);
  f.z.forEach((v, k) => {
    if (v <= limit) return;
    const ci = k % f.nx, cj = (k - ci) / f.nx;
    for (let j = Math.max(0, cj - r); j <= Math.min(f.ny - 1, cj + r); j++) for (let i = Math.max(0, ci - r); i <= Math.min(f.nx - 1, ci + r); i++) if (Math.hypot(i - ci, j - cj) <= r) bad[j * f.nx + i] = 1;
  });
  const cells: number[] = [];
  let sum = 0, rim = 0;
  bad.forEach((b, k) => {
    if (b) { cells.push(k); return; }
    const i = k % f.nx;
    if ((i && bad[k - 1]) || (i < f.nx - 1 && bad[k + 1]) || bad[k - f.nx] || bad[k + f.nx]) { sum += f.z[k]; rim++; }
  });
  if (!rim) return false;
  for (const k of cells) f.z[k] = sum / rim;
  for (let round = 0; round < 250; round++) for (const k of cells) {
    const i = k % f.nx, a = i ? f.z[k - 1] : f.z[k], b = i < f.nx - 1 ? f.z[k + 1] : f.z[k], c = k >= f.nx ? f.z[k - f.nx] : f.z[k], d = k < f.z.length - f.nx ? f.z[k + f.nx] : f.z[k];
    f.z[k] += 1.8 * ((a + b + c + d) / 4 - f.z[k]);
  }
  for (const k of cells) f.z[k] = Math.max(0, f.z[k]);
  refresh(f, zf);
  return true;
}

/**
 * Gipfel in gemessenem Gelände (rund 10 m Auflösung): Der Turm ist da, nur zu niedrig. Er wird an seinem höchsten Punkt gestreckt
 * und behält so seine Form. Wo das Gelände keinen Turm zeigt, ist eher die Angabe falsch.
 */
export function stretchPeaks(p: Params, f: Field, peaks: Peak[]): { added: [string, number][]; skipped: [string, number][] } {
  const F = new Frame(p), mm = 1000 / F.n, zf = zFactor(p), before = f.z.slice(), added: [string, number][] = [], skipped: [string, number][] = [];
  const spots = peaks.map((q) => {
    const at = F.toModel(q.lon, q.lat);
    let best = -1, k = -1;
    around(f, at, 130 * mm + f.step, (i) => { if (before[i] > best) { best = before[i]; k = i; } });
    return { q, best, at: (k < 0 ? at : [f.x0 + (k % f.nx) * f.step, f.y0 + Math.floor(k / f.nx) * f.step]) as Pt };
  });
  for (const s of spots) {
    if (s.best < 0) continue;
    const miss = (s.q.ele - f.minElev) - s.best / zf;
    if (miss < 40) continue;
    // Gehört der gefundene Hochpunkt schon zu einem höheren Nachbarn, wäre die Streckung doppelt
    if (spots.some((o) => o !== s && o.q.ele > s.q.ele && Math.hypot(o.at[0] - s.at[0], o.at[1] - s.at[1]) < 60 * mm)) { skipped.push([s.q.name, miss]); continue; }
    let sum = 0, n = 0;
    around(f, s.at, 260 * mm + f.step, (i, d) => { if (d >= 180 * mm) { sum += before[i]; n++; } });
    const steep = (s.best - sum / Math.max(1, n)) / zf;
    if (!n || miss > 600 || miss > 1.2 * steep) { skipped.push([s.q.name, miss]); continue; }
    const R = Math.max(2.5 * f.step, 0.8, Math.min(140, 60 + miss * 0.2) * mm);
    around(f, s.at, R, (i, d) => { const w = 1 - (d / R) ** 2; f.z[i] = Math.max(f.z[i], before[i] + miss * zf * w * w); });
    added.push([s.q.name, miss]);
  }
  refresh(f, zf);
  return { added: added.sort((a, b) => b[1] - a[1]), skipped };
}

/**
 * Radar-Höhenmodelle verlieren schmale Felsnadeln. Gipfel mit bekannter Höhe werden als steile Türme ergänzt;
 * das Gelände wird dabei nur angehoben. Unglaubwürdige Angaben (falsche Lage, Höhe in Fuß) bleiben weg.
 */
export function addPeaks(p: Params, f: Field, peaks: Peak[]): { added: [string, number][]; skipped: [string, number][] } {
  const F = new Frame(p), mm = 1000 / F.n, zf = zFactor(p), added: [string, number][] = [], skipped: [string, number][] = [];
  const cap = Math.max(0.5, 78 * mm), before = f.z.slice();
  peaks.forEach((q, id) => {
    const at = F.toModel(q.lon, q.lat), top = (q.ele - f.minElev) * zf;
    if (at[0] < f.x0 || at[1] < f.y0 || at[0] > f.x0 + (f.nx - 1) * f.step || at[1] > f.y0 + (f.ny - 1) * f.step) return;
    let near = 0, lo = Infinity, hi = 0;
    around(f, at, 700 * mm + f.step, (i, d) => { const v = before[i]; if (d <= 200 * mm + f.step) near = Math.max(near, v); lo = Math.min(lo, v); hi = Math.max(hi, v); });
    const miss = (top - near) / zf;
    if (miss < 25) return;
    if (miss > 800 || miss > Math.max(40, (0.9 * (hi - lo)) / zf)) { skipped.push([q.name, miss]); return; }
    // rund 68° steil, oben stumpf (druckbar), mit leichten Kanten statt eines glatten Kegels
    around(f, at, ((miss + 700) / 2) * mm + cap, (i, d, a) => {
      const slope = 2.5 * (1 + 0.13 * Math.cos(4 * a + (id % 6)) + 0.06 * Math.cos(7 * a + (id % 5)));
      f.z[i] = Math.max(f.z[i], top - (Math.hypot(d, cap) - cap) * slope * p.zMult);
    });
    added.push([q.name, miss]);
  });
  refresh(f, zf);
  return { added: added.sort((a, b) => b[1] - a[1]), skipped };
}
