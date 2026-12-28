/**
 * Ebenen-Register: die einzige Stelle, an der eine Ebene/Farbe definiert wird.
 * Reihenfolge = Priorität: Wo sich Ebenen überlappen, gewinnt die weiter oben stehende.
 * Neue Farbebene = neuer Eintrag hier (Abfrage, Erkennung, Farbe, Relief).
 */
export type Tags = Record<string, string>;
export type LayerKind = 'building' | 'line' | 'area' | 'mixed';

export interface LayerDef {
  id: string;
  name: string;
  kind: LayerKind;
  color: string;
  /** Höhe über (+) oder unter (−) der Geländeoberfläche in mm; 0 = nur Farbe */
  relief: number;
  /** Mindestbreite von Linien im Druck (mm) */
  minWidth?: number;
  /** Overpass-Filter; `d` = Detailstufe für Straßen (1–7), `n` = Maßstabszahl */
  query: (d: number, n: number) => string[];
  area?: (t: Tags) => boolean;
  /** Liefert die reale Breite in Metern plus Mindestbreiten-Faktor oder null */
  line?: (t: Tags, d: number, n: number) => { width: number; weight: number } | null;
}

const ROADS: Record<string, [rank: number, width: number, weight: number]> = {
  motorway: [1, 12, 1.7], trunk: [1, 11, 1.6], motorway_link: [2, 6, 1.1], trunk_link: [2, 6, 1.1],
  primary: [2, 10, 1.4], primary_link: [3, 6, 1], secondary: [3, 8, 1.25], secondary_link: [4, 6, 1],
  tertiary: [4, 7, 1.1], tertiary_link: [5, 5, 1], unclassified: [5, 6, 1], residential: [5, 6, 1],
  living_street: [5, 5, 1], pedestrian: [5, 5, 1], service: [6, 4, 0.9], track: [6, 3, 0.9],
  footway: [7, 2, 0.8], path: [7, 2, 0.8], cycleway: [7, 2.5, 0.8], steps: [7, 2, 0.8], bridleway: [7, 2, 0.8],
};

export function autoRoadDetail(n: number): number {
  return n > 300000 ? 1 : n > 120000 ? 2 : n > 50000 ? 3 : n > 25000 ? 4 : n > 9000 ? 5 : 6;
}

const inTunnel = (t: Tags) => (!!t.tunnel && t.tunnel !== 'no') || Number(t.layer) < 0;
const tagArea = (key: string, values: string) => {
  const re = new RegExp(`^(${values})$`);
  return { q: [`way["${key}"~"^(${values})$"]`, `rel["type"="multipolygon"]["${key}"~"^(${values})$"]`], is: (t: Tags) => re.test(t[key] ?? '') };
};
const areas = (...parts: ReturnType<typeof tagArea>[]) => ({
  kind: 'area' as const,
  query: () => parts.flatMap((p) => p.q),
  area: (t: Tags) => parts.some((p) => p.is(t)),
});

export const LAYERS: LayerDef[] = [
  {
    id: 'building', name: 'Gebäude', kind: 'building', color: '#e9e4d8', relief: 0,
    query: () => ['way["building"]', 'rel["type"="multipolygon"]["building"]', 'way["building:part"]'],
    area: (t) => (!!t.building && t.building !== 'no') || (!!t['building:part'] && t['building:part'] !== 'no'),
  },
  {
    id: 'raceway', name: 'Rennstrecken', kind: 'line', color: '#c8202f', relief: 0.6, minWidth: 0.9,
    query: () => ['way["highway"="raceway"]'],
    line: (t) => (t.highway === 'raceway' && !inTunnel(t) && t.area !== 'yes' ? { width: Number(t.width) || (t.raceway === 'pitlane' ? 8 : 11), weight: t.raceway === 'pitlane' || /Boxengasse|pit ?lane/i.test(t.name ?? '') ? 0.7 : 1.3 } : null),
  },
  {
    id: 'road', name: 'Straßen', kind: 'line', color: '#3d4148', relief: 0.4, minWidth: 0.6,
    query: (d) => [`way["highway"~"^(${Object.keys(ROADS).filter((k) => ROADS[k][0] <= d).join('|')})$"]`],
    line: (t, d) => {
      const r = ROADS[t.highway];
      return !r || r[0] > d || inTunnel(t) || t.area === 'yes' ? null : { width: r[1], weight: r[2] };
    },
  },
  {
    id: 'rail', name: 'Bahn', kind: 'line', color: '#8a4b3c', relief: 0.4, minWidth: 0.6,
    query: () => ['way["railway"~"^(rail|light_rail|narrow_gauge|funicular)$"]'],
    line: (t, _d, n) => /^(rail|light_rail|narrow_gauge|funicular)$/.test(t.railway ?? '') && !inTunnel(t)
      && !(n > 15000 && t.service) ? { width: 3.5, weight: 1 } : null,
  },
  {
    id: 'tram', name: 'Straßenbahn', kind: 'line', color: '#8a4b3c', relief: 0.4, minWidth: 0.5,
    query: () => ['way["railway"="tram"]'],
    line: (t) => (t.railway === 'tram' && !inTunnel(t) ? { width: 2.6, weight: 0.9 } : null),
  },
  {
    id: 'lift', name: 'Seilbahnen & Lifte', kind: 'line', color: '#2b2f33', relief: 0.5, minWidth: 0.6,
    query: () => ['way["aerialway"~"^(cable_car|gondola|mixed_lift|chair_lift|drag_lift|t-bar|j-bar|platter|magic_carpet|rope_tow)$"]'],
    line: (t) => (/^(cable_car|gondola|mixed_lift|chair_lift|drag_lift|t-bar|j-bar|platter|magic_carpet|rope_tow)$/.test(t.aerialway ?? '') ? { width: 4, weight: 1 } : null),
  },
  {
    id: 'runway', name: 'Flugpisten', kind: 'mixed', color: '#5d6269', relief: 0.3, minWidth: 0.6,
    query: () => ['way["aeroway"~"^(runway|taxiway|apron)$"]', 'rel["type"="multipolygon"]["aeroway"="apron"]'],
    area: (t) => t.aeroway === 'apron' || (t.aeroway === 'runway' && t.area === 'yes'),
    line: (t) => (t.aeroway === 'runway' ? { width: Number(t.width) || 45, weight: 1.6 } : t.aeroway === 'taxiway' ? { width: Number(t.width) || 20, weight: 0.8 } : null),
  },
  {
    id: 'pier', name: 'Stege & Molen', kind: 'mixed', color: '#a58a68', relief: 0.3, minWidth: 0.6,
    query: () => ['way["man_made"~"^(pier|breakwater)$"]', 'rel["type"="multipolygon"]["man_made"~"^(pier|breakwater)$"]'],
    area: (t) => /^(pier|breakwater)$/.test(t.man_made ?? '') && t.area === 'yes',
    line: (t) => (/^(pier|breakwater)$/.test(t.man_made ?? '') ? { width: Number(t.width) || (t.man_made === 'pier' ? 4 : 10), weight: 1 } : null),
  },
  { id: 'parking', name: 'Parkplätze', color: '#8c9095', relief: 0, ...areas(tagArea('amenity', 'parking')) },
  {
    id: 'water', name: 'Wasser', kind: 'mixed', color: '#2f7fb8', relief: -0.6, minWidth: 0.6,
    query: (_d, n) => [
      ...tagArea('natural', 'water').q, ...tagArea('waterway', 'riverbank|dock').q, ...tagArea('landuse', 'reservoir|basin').q,
      `way["waterway"~"^(river|canal${n < 50000 ? '|stream' : ''})$"]`, 'way["natural"="coastline"]',
    ],
    area: (t) => t.natural === 'water' || /^(riverbank|dock)$/.test(t.waterway ?? '') || /^(reservoir|basin)$/.test(t.landuse ?? ''),
    line: (t, _d, n) => {
      if (inTunnel(t)) return null;
      if (t.waterway === 'river') return { width: 12, weight: 1.3 };
      if (t.waterway === 'canal') return { width: 10, weight: 1.1 };
      return t.waterway === 'stream' && n < 50000 ? { width: 2, weight: 0.9 } : null;
    },
  },
  { id: 'glacier', name: 'Gletscher', color: '#dff1f7', relief: 0, ...areas(tagArea('natural', 'glacier')) },
  { id: 'rock', name: 'Fels & Geröll', color: '#8d8f92', relief: 0, ...areas(tagArea('natural', 'bare_rock|scree|shingle|rock')) },
  { id: 'sand', name: 'Sand & Strand', color: '#e2c98f', relief: 0, ...areas(tagArea('natural', 'beach|sand')) },
  { id: 'forest', name: 'Wald', color: '#3f6f46', relief: 0.2, ...areas(tagArea('landuse', 'forest'), tagArea('natural', 'wood')) },
  {
    id: 'green', name: 'Wiesen & Parks', color: '#8fb56a', relief: 0,
    ...areas(tagArea('landuse', 'meadow|grass|recreation_ground|village_green|cemetery|allotments'),
      tagArea('leisure', 'park|garden|golf_course|pitch'), tagArea('natural', 'grassland|heath|scrub|fell|wetland')),
  },
  { id: 'farm', name: 'Äcker & Weinbau', color: '#d3bd6e', relief: 0, ...areas(tagArea('landuse', 'farmland|vineyard|orchard')) },
];
export const LAYER = Object.fromEntries(LAYERS.map((l) => [l.id, l]));

/** Gliederung der Liste im Menü. Unabhängig von der Reihenfolge oben, die über den Vorrang entscheidet. */
export const GROUPS: { name: string; ids: string[] }[] = [
  { name: 'Gebäude und Verkehr', ids: ['building', 'road', 'rail', 'tram'] },
  { name: 'Wasser und Landschaft', ids: ['water', 'forest', 'green', 'farm', 'sand', 'rock', 'glacier'] },
  { name: 'Sonstiges', ids: ['parking', 'pier', 'runway', 'lift', 'raceway'] },
];
