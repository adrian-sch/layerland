import { LAYERS } from './layers';
import type { Marker } from './markers';

export type BridgeStyle = 'flat' | 'wall' | 'wide' | 'dam' | 'arch';
export type Cut = 'none' | 'oval' | 'island' | 'free';
export type Shape = 'rect' | 'hex' | 'circle';
export interface LayerSetting { on: boolean; color: string; relief: number }
export interface Tour { name: string; color: string; on: boolean; /** [lon, lat][] je Segment */ segments: [number, number][][] }

export interface Params {
  lat: number; lon: number;
  /** reale Breite des Gesamtmodells in Metern */
  groundWidth: number;
  rotation: number;
  shape: Shape;
  cols: number; rows: number;
  /** Kachelmaß in mm; bei Sechseck/Kreis zählt nur tileW (Schlüsselweite/Durchmesser) */
  tileW: number; tileH: number;
  gap: number;
  /** Zuschnitt des ganzen Modells: ganze Kacheln, Oval, Küstenlinie oder gezeichneter Umriss */
  cut: Cut;
  /** gezeichneter Umriss als [lon, lat][] */
  cutRing: [number, number][];
  /** nur die Hauptinsel, ohne Nebeninseln und Festland */
  cutOne: boolean;
  /** Streifen Meer um die Küste in mm */
  cutMargin: number;
  base: number;
  terrain: boolean;
  zMult: number;
  /** Höhenquelle: auto = beste verfügbare, standard = älteres 30-m-Modell (AWS), mapterhorn, lokal:<id> */
  dem: string;
  smooth: number;
  resolution: number;
  clampSea: boolean;
  /** fehlende Felsgipfel nach bekannten Gipfelhöhen ergänzen */
  peaks: boolean;
  buildingMult: number;
  /** Dachformen: aus den Kartendaten, zusätzlich angenommene Satteldächer oder alles flach */
  roofs: 'data' | 'guess' | 'flat';
  /** Wahrzeichen als 3D-Modell aus dem 3D Model Repository */
  /** Amtliche Gebäude mit echten Dachflächen, wo es sie gibt (Deutschland) */
  lod2: boolean;
  landmarks: boolean;
  /** Unterbau der Brücken: flat = Strecke folgt dem Tal, wall = so breit wie die Fahrbahn, wide = breiter, dam = nach unten breiter, arch = Bögen */
  bridges: BridgeStyle;
  minBuilding: number;
  /** Düsendurchmesser in mm: legt fest, was zu fein zum Drucken ist */
  nozzle: number;
  /** zu feine Häuser und Linien nur melden oder auf druckbare Breite bringen */
  fine: 'warn' | 'thicken';
  /** 0 = automatisch nach Maßstab, sonst 1–7 */
  roadDetail: number;
  source: 'overture' | 'osm';
  /** kartografische Vereinfachung: nach Maßstab, immer oder nie */
  simplifyMap: 'auto' | 'on' | 'off';
  colorDepth: number;
  baseColor: string;
  layers: Record<string, LayerSetting>;
  /** vereinfachte Bäume auf Waldflächen; auto = nach Maßstab */
  trees: 'off' | 'auto' | 'rough' | 'blobs';
  /** Kronendurchmesser in mm */
  treeSize: number;
  /** Standort und Höhe der Bäume: gemessen (Meta-Karte über den Server) oder geschätzt, nur auf Waldflächen */
  treeSource: 'measured' | 'forest';
  treeDensity: 'loose' | 'medium' | 'dense';
  tours: Tour[];
  /** hervorgehobene Häuser und Symbole */
  markers: Marker[];
  tourWidth: number;
  tourRelief: number;
  /** einfarbiger Druck: Karte in einer Farbe, jede Tour als eigenes Teil zum Einsetzen */
  mono: boolean; monoColor: string;
  /** Luft zwischen Einlegeteil und Schlitz je Seite in mm */
  tourFit: number;
  /** Sockel unter einer einzelnen Karte: breiter mit Schrift auf dem Rand oder bündig mit Schrift an der Seite */
  plinth: 'none' | 'rim' | 'flush';
  plinthHeight: number; plinthMargin: number;
  /** Projekttitel: Dateiname der Downloads und, mit `plinthTitleOn`, Schrift auf dem Sockel */
  plinthTitle: string;
  plinthTitleOn: boolean;
  /** Ort, zu dem ein automatisch eingetragener Titel gehört; fehlt bei eigenem Text */
  titlePlace?: { name: string; lat: number; lon: number };
  plinthSub: 'none' | 'coords' | 'dms' | 'text'; plinthSubText: string;
  plinthPlace: 'below' | 'beside' | 'opposite';
  plinthSide: 's' | 'e' | 'n' | 'w';
  plinthStyle: 'raised' | 'engraved' | 'inlay';
  plinthFont: 'modern' | 'schmal' | 'klassisch';
  /** größte Großbuchstabenhöhe in mm; wird bei Platzmangel verkleinert */
  plinthSize: number; plinthDepth: number;
  plinthColor: string; plinthTextColor: string;
}
export const PLINTH = {
  plinth: 'none' as const, plinthHeight: 5, plinthMargin: 14, plinthTitle: '', plinthTitleOn: true, plinthSub: 'coords' as const, plinthSubText: '', plinthPlace: 'below' as const,
  plinthSide: 's' as const, plinthStyle: 'raised' as const, plinthFont: 'modern' as const, plinthSize: 7, plinthDepth: 0.8, plinthColor: '#3d4148', plinthTextColor: '#ece4d4',
};

const layerSet = (...on: string[]) =>
  Object.fromEntries(LAYERS.map((l) => [l.id, { on: on.includes(l.id), color: l.color, relief: l.relief }]));

const COMMON = {
  rotation: 0, shape: 'rect' as Shape, tileW: 150, tileH: 150, gap: 0.2, cut: 'none' as Cut, cutRing: [] as [number, number][], cutOne: true, cutMargin: 0, base: 3, clampSea: true, dem: 'auto', peaks: false, trees: 'off' as const, treeSource: 'measured' as const, treeSize: 2.4, treeDensity: 'medium' as const, ...PLINTH,
  buildingMult: 1, roofs: 'data' as const, lod2: true, landmarks: true, bridges: 'wall' as const, minBuilding: 0.8, nozzle: 0.4, fine: 'warn' as const, roadDetail: 0, source: 'overture' as const, simplifyMap: 'auto' as const, colorDepth: 0.8, tourWidth: 1.2, tourRelief: 0.8, mono: false, monoColor: '#f3f2ee', tourFit: 0.15, tours: [] as Tour[], markers: [] as Marker[],
};
export const cityPreset = (): Params => ({
  ...COMMON, lat: 47.9959, lon: 7.8522, groundWidth: 2400, cols: 2, rows: 2, terrain: true, zMult: 1, smooth: 1.5,
  resolution: 0.6, baseColor: '#c9c4b8', layers: layerSet('building', 'raceway', 'road', 'rail', 'runway', 'pier', 'water', 'green', 'forest'),
});
/** Stil „Region“: runde Karte in vier Farben: Creme, Anthrazit, Petrol, Waldgrün */
export const overviewPreset = (): Params => {
  const layers = layerSet('building', 'raceway', 'road', 'rail', 'runway', 'pier', 'water', 'green', 'forest');
  const look: Record<string, [string, number]> = { building: ['#ece4d4', 0], road: ['#3b4046', 0.3], rail: ['#3b4046', 0.3], tram: ['#3b4046', 0.3], runway: ['#3b4046', 0.3], pier: ['#ece4d4', 0.3], water: ['#1f6478', -0.6], forest: ['#5c7a5e', 0.2], green: ['#5c7a5e', 0.2] };
  for (const [id, [color, relief]] of Object.entries(look)) layers[id] = { on: true, color, relief };
  return {
    ...COMMON, lat: 51.39, lon: 7.455, groundWidth: 8600, shape: 'circle', tileW: 220, tileH: 220, cols: 1, rows: 1, terrain: true, zMult: 2.5, smooth: 0.8,
    resolution: 0.45, buildingMult: 1.5, minBuilding: 0.6, roadDetail: 4, simplifyMap: 'on', baseColor: '#ece4d4', layers,
  };
};
export const mountainPreset = (): Params => ({
  ...COMMON, lat: 47.4211, lon: 10.9853, groundWidth: 16000, cols: 2, rows: 2, terrain: true, peaks: true, zMult: 1.5, smooth: 0,
  resolution: 0.5, baseColor: '#b5ab97', layers: layerSet('raceway', 'water', 'glacier', 'rock', 'forest'),
});
