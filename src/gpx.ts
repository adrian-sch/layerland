import { strFromU8, unzipSync } from 'fflate';

type Track = { name: string; segments: [number, number][][] };
const valid = ([x, y]: [number, number]) => Number.isFinite(x) && Number.isFinite(y) && Math.abs(y) < 85;
export const TOUR_FILE = /\.(gpx|kml|kmz|tcx|geojson|json)$/i;

/** Liest eine Tour aus GPX, KML/KMZ, TCX oder GeoJSON; gibt je Segment [lon, lat][] zurück. */
export function parseTour(data: Uint8Array, file: string): Track {
  const fallback = file.replace(/\.[^.]+$/, '');
  if (data[0] === 0x50 && data[1] === 0x4b) { // KMZ ist ein ZIP mit einer KML-Datei
    const kml = Object.entries(unzipSync(data, { filter: (f) => /\.kml$/i.test(f.name) }))[0];
    if (!kml) throw new Error('Die Datei enthält keine KML-Strecke.');
    data = kml[1];
  }
  const text = strFromU8(data).replace(/^\uFEFF/, '');
  return /^\s*[{[]/.test(text) ? parseGeoJson(text, fallback) : parseGpx(text, fallback);
}

function parseGeoJson(text: string, fallback: string): Track {
  let name = '';
  const segments: [number, number][][] = [];
  interface Geo { type?: string; coordinates?: unknown; geometry?: Geo; features?: Geo[]; geometries?: Geo[]; properties?: { name?: unknown } | null }
  const line = (c: unknown) => { const s = (c as [number, number][]).map(([x, y]): [number, number] => [x, y]).filter(valid); if (s.length > 1) segments.push(s); };
  const walk = (g?: Geo | null) => {
    if (!g) return;
    if (!name && typeof g.properties?.name === 'string') name = g.properties.name.trim();
    if (g.type === 'LineString') line(g.coordinates); else if (g.type === 'MultiLineString') (g.coordinates as unknown[]).forEach(line);
    walk(g.geometry); g.features?.forEach(walk); g.geometries?.forEach(walk);
  };
  try { walk(JSON.parse(text)); } catch { throw new Error('Die Datei ist kein gültiges GeoJSON.'); }
  if (!segments.length) throw new Error('Die Datei enthält keine Strecke.');
  return { name: name || fallback, segments };
}

export function parseGpx(text: string, fallback: string): Track {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('Die Datei ist beschädigt oder keine Strecke (XML-Fehler).');
  const all = (root: Document | Element, tag: string) => [...root.getElementsByTagNameNS('*', tag)];
  const num = (s?: string | null) => parseFloat(s ?? '');
  const points = (root: Element, tag: string) => all(root, tag).map((e): [number, number] => [num(e.getAttribute('lon')), num(e.getAttribute('lat'))]).filter(valid);
  const segments = [
    ...all(doc, 'trkseg').map((s) => points(s, 'trkpt')), ...all(doc, 'rte').map((r) => points(r, 'rtept')),
    // KML: Linien als Text „lon,lat,h lon,lat,h“ oder als aufgezeichnete Spur
    ...all(doc, 'LineString').map((l) => (all(l, 'coordinates')[0]?.textContent ?? '').trim().split(/\s+/).map((q): [number, number] => { const [x, y] = q.split(','); return [num(x), num(y)]; }).filter(valid)),
    ...all(doc, 'Track').filter((t) => all(t, 'coord').length).map((t) => all(t, 'coord').map((c): [number, number] => { const [x, y] = (c.textContent ?? '').trim().split(/\s+/); return [num(x), num(y)]; }).filter(valid)),
    // TCX: Trackpoints ohne Position (Pausen) fallen weg
    ...all(doc, 'Track').filter((t) => all(t, 'Trackpoint').length).map((t) => all(t, 'Trackpoint').map((q): [number, number] => [num(all(q, 'LongitudeDegrees')[0]?.textContent), num(all(q, 'LatitudeDegrees')[0]?.textContent)]).filter(valid)),
  ].filter((s) => s.length > 1);
  if (!segments.length) throw new Error('Die Datei enthält keine Strecke, nur einzelne Punkte oder gar nichts.');
  const owner = all(doc, 'trk')[0] ?? all(doc, 'rte')[0] ?? all(doc, 'Placemark').find((q) => all(q, 'LineString').length || all(q, 'Track').length);
  const name = [...(owner?.children ?? [])].find((c) => c.localName === 'name')?.textContent?.trim();
  return { name: name || fallback, segments };
}
