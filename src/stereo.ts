import { Frame, layout } from './geo';
import type { Params } from './params';

export interface StereoInfo { ok: 'ja' | 'knapp' | 'nein'; text: string }
/** Prüft, ob Sentinel-2 den Ort aus zwei Umlaufbahnen klar genug sieht, um daraus Höhen zu messen. */
export async function stereoCheck(p: Params): Promise<StereoInfo> {
  const r = await fetch('https://earth-search.aws.element84.com/v1/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    collections: ['sentinel-2-l2a'], intersects: { type: 'Point', coordinates: [p.lon, p.lat] }, datetime: `${new Date().getUTCFullYear() - 3}-01-01T00:00:00Z/..`, query: { 'eo:cloud_cover': { lt: 30 } }, limit: 250,
    fields: { include: ['properties.s2:product_uri', 'properties.view:azimuth', 'properties.view:incidence_angle'], exclude: ['assets', 'links'] },
  }) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const orbits = new Map<string, { days: Set<string>; v?: [number, number] }>();
  for (const { properties: q } of ((await r.json()) as { features: { properties: Record<string, string | number> }[] }).features) {
    const uri = String(q['s2:product_uri']), id = uri.slice(33, 37), o = orbits.get(id) ?? orbits.set(id, { days: new Set() }).get(id)!;
    o.days.add(uri.slice(11, 19));
    if (q['view:azimuth'] !== undefined) { const a = (Number(q['view:azimuth']) * Math.PI) / 180, t = Math.tan((Number(q['view:incidence_angle']) * Math.PI) / 180); o.v ??= [t * Math.sin(a), t * Math.cos(a)]; }
  }
  const L = [...orbits.values()].filter((o) => o.days.size >= 4);
  if (L.length < 2) return { ok: 'nein', text: 'Der Satellit sieht diesen Ort nur aus einer Umlaufbahn. Eine Stereomessung ist hier nicht möglich.' };
  let best = 0, n = 0;
  for (const a of L) for (const b of L) if (a !== b && a.v && b.v) { const h = Math.hypot(a.v[0] - b.v[0], a.v[1] - b.v[1]); if (h > best) { best = h; n = Math.min(a.days.size, b.days.size); } }
  const facts = `Blickwinkel ${best.toLocaleString('de-DE', { maximumFractionDigits: 2 })}, mindestens ${n} klare Tage je Umlaufbahn seit ${new Date().getUTCFullYear() - 3}.`;
  return best >= 0.15 && n >= 12 ? { ok: 'ja', text: `Stereomessung ist hier gut möglich. ${facts}` } : best >= 0.1 ? { ok: 'knapp', text: `Stereomessung ist hier eingeschränkt möglich. ${facts}` } : { ok: 'nein', text: `Die Blickwinkel liegen zu nah beieinander. ${facts}` };
}

export interface StereoState { ready: boolean | null; job: { name: string; state: 'running' | 'done' | 'failed' | 'cancelled'; text: string; progress: number } | null }
/** Stand der Messung auf dem Server; PUT startet, DELETE bricht ab */
export async function stereoState(method = 'GET', body?: object): Promise<StereoState> {
  const r = await fetch(`${location.origin}/api/stereo`, { method, body: body && JSON.stringify(body) }), j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j;
}
/** Kantenlänge des Messgebiets in km, das den Ausschnitt samt Drehung abdeckt */
export function stereoKm(p: Params): number {
  const L = layout(p), n = new Frame(p).n, a = p.shape === 'circle' ? 0 : (p.rotation * Math.PI) / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
  return Math.max(3, Math.ceil((Math.max(L.width * c + L.height * s, L.width * s + L.height * c) * n) / 1e6 / 0.5 - 0.01) * 0.5);
}
