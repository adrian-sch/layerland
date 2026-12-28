import Module, { type ManifoldToplevel } from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url&inline';
import { Frame, layout, type Pt } from './geo';
import { extract, loadOsm } from './osm';
import { addLandmarks, creditOf, loadLandmarks } from './landmarks';
import { applyLod2, LANDS, lod2Credit, loadLod2, lod2Tiles } from './lod2';
import { buildDecks } from './bridges';
import { cutOf, cutRings, cutTiles, findIsland, rebase } from './cut';
import { placeMarks } from './markers';
import { generalize, shouldGeneralize } from './generalize';
import { loadOverture, loadPeaks, loadWaters, loadRaceways, RACE_CREDIT } from './overture';
import { addPeaks, repairField, stretchPeaks } from './peaks';
import { treeStyle } from './trees';
import { hasPlinth, outerSize } from './plinth';
import { buildCanopy, CANOPY_CREDIT, loadCanopy, type Canopy } from './canopy';
import { parse, type Font } from 'opentype.js';
import modern from './fonts/modern.ttf?url&inline';
import schmal from './fonts/schmal.ttf?url&inline';
import klassisch from './fonts/klassisch.ttf?url&inline';
import { buildField } from './terrain';
import decodeWebp, { init as initWebp } from '@jsquash/webp/decode';
import webpUrl from '@jsquash/webp/codec/dec/webp_dec.wasm?url&inline';
import { refine, type LocalSource, type Refined } from './dem';
import { ModelBuilder, type Body } from './model';
import { toStl, to3mf, ZipWriter } from './export';
import type { Params } from './params';

export type Format = 'stl' | 'parts' | '3mf';
export interface Local { origin: string; sources: LocalSource[]; /** Läuft das Tool über den Layerland-Server? */ server: boolean }
export type Request = ({ type: 'preview'; p: Params } | { type: 'island'; p: Params } | { type: 'export'; p: Params; format: Format; tile: string | null }) & { local: Local };
export interface PreviewTile { name: string; cx: number; cy: number; /** Mitte und Größe des Kastens zum Anklicken */ mx: number; my: number; width: number; height: number; bodies: Body[] }
export type Response =
  | { type: 'progress'; text: string; fraction: number }
  | { type: 'preview-start'; n: number; minElev: number; maxElev: number; relief: number; notes: string[] }
  | { type: 'preview-tile'; tile: PreviewTile }
  | { type: 'done'; blob?: Blob; name?: string; notes?: string[] }
  | { type: 'island'; rings: Pt[][] | null }
  | { type: 'error'; message: string };

const post = (m: Response, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);
const progress = (text: string, fraction: number) => post({ type: 'progress', text, fraction });
let wasm: Promise<ManifoldToplevel> | undefined;
const getWasm = () => (wasm ??= (async () => {
  const wasmBinary = await (await fetch(wasmUrl)).arrayBuffer();
  const m = await (Module as unknown as (o: object) => Promise<ManifoldToplevel>)({ wasmBinary, locateFile: () => 'manifold.wasm' });
  m.setup();
  return m;
})());

const FONTS = { modern, schmal, klassisch }, fonts = new Map<string, Promise<Font>>();
const getFont = (id: keyof typeof FONTS) => fonts.get(id) ?? fonts.set(id, fetch(FONTS[id] ?? modern).then(async (r) => parse(await r.arrayBuffer()))).get(id)!;

const PREVIEW_CELLS = 500_000;
const COPYRIGHT = `Kartendaten: © OpenStreetMap contributors, Overture Maps Foundation, Open Database License (ODbL), https://www.openstreetmap.org/copyright, https://docs.overturemaps.org/attribution/
Höhendaten: Mapzen/AWS Terrain Tiles, u. a. SRTM, EU-DEM, GMTED, https://github.com/tilezen/joerd/blob/master/docs/attribution.md
Bei Weitergabe oder Veröffentlichung diese Quellen bitte nennen.
`;

let webp: Promise<void> | undefined;
const decode = async (b: ArrayBuffer) => {
  await (webp ??= (async () => initWebp(await WebAssembly.compile(await (await fetch(webpUrl)).arrayBuffer())))());
  return decodeWebp(b);
};

async function prepare(p: Params, step: number, local: Local, treeCells?: number) {
  const w = await getWasm();
  let water: Awaited<ReturnType<typeof loadWaters>> | null = null;
  if (cutOf(p) === 'island') {
    progress('Küstenlinie laden', 0);
    const L = layout(p);
    try { water = await loadWaters(new Frame(p).geoBounds(L.width * 1.02, L.height * 1.02), (f) => progress('Küstenlinie laden', f * 0.05)); }
    catch (e) { console.warn('Küste', e); throw new Error('Die Küstenlinie ist gerade nicht erreichbar. Später noch einmal versuchen oder den Umriss selbst zeichnen.'); }
    cutRings(w, p, water); // Fehlt die Insel, gleich melden statt erst nach dem Laden
  }
  let dem: Refined = { notes: [], credits: [], fine: 0, measured: 0 };
  const field = await buildField(p, step, (s, f) => progress(s, f * 0.1), async (g, z) => { dem = await refine(p, g, z, { decode, local: local.sources, origin: local.origin }, (s, f) => progress(s, 0.1 + f * 0.1)); });
  const onLoad = (s: string, f: number) => progress(s, 0.2 + f * 0.25), notes: string[] = [...dem.notes];
  let els;
  if (p.source === 'osm') els = await loadOsm(p, onLoad);
  else {
    // Rennstrecken nebenbei holen; ein Ausfall darf die Karte nicht verhindern
    const race = p.layers.raceway?.on && new Frame(p).n < 200000 ? loadRaceways(p).catch((e) => { console.warn('Rennstrecken', e); notes.push('Rennstrecken fehlen: Die Quelle war gerade nicht erreichbar. Später noch einmal berechnen.'); return []; }) : Promise.resolve([]);
    try { els = await loadOverture(p, onLoad); els.push(...await race); } catch (e) {
      if (e instanceof RangeError) throw e; // Ausschnitt zu groß: hilft auch beim anderen Server nicht
      console.warn('Overture', e);
      notes.push('Overture war nicht erreichbar, die Daten stammen direkt von OpenStreetMap.');
      els = await loadOsm(p, onLoad);
    }
  }
  progress('Kartendaten aufbereiten', 0.45);
  const simple = shouldGeneralize(p, new Frame(p).n);
  let feat = extract(p, els, simple);
  if (simple) feat = generalize(w, p, feat, (f) => progress('Karte vereinfachen', 0.45 + f * 0.05));
  if (feat.lines.raceway?.length) dem.credits.push(RACE_CREDIT);
  if (p.lod2 && p.roofs !== 'flat' && !simple && feat.areas.building && lod2Tiles(p).length) {
    try {
      const { houses, missing } = await loadLod2(p, local.server ? local.origin : null, (s, f) => progress(s, 0.45 + f * 0.05)), { areas, lands } = applyLod2(p, feat.areas.building, houses), names = (l: string[]) => l.map((k) => LANDS[k].name).join(', ');
      feat.areas.building = areas; dem.credits.push(...lands.map(lod2Credit));
      if (lands.length) notes.push(`Gebäude mit amtlichen Dachformen (${names(lands)}).`);
      if (missing.length) notes.push(`Amtliche Gebäude waren gerade nicht vollständig erreichbar (${names(missing)}); wo sie fehlen, stehen die der Karte. Später noch einmal berechnen.`);
    } catch (e) { console.warn('LoD2', e); notes.push(e instanceof RangeError ? e.message : 'Amtliche Gebäude waren nicht erreichbar, es stehen die der Karte.'); }
  }
  if (p.landmarks && feat.areas.building) {
    progress('Wahrzeichen laden', 0.5);
    try {
      const { areas, used } = addLandmarks(p, feat.areas.building, await loadLandmarks(p)); feat.areas.building = areas;
      if (used.length) { notes.push(`Wahrzeichen als 3D-Modell: ${used.slice(0, 4).map((m) => m.title).join(', ')}${used.length > 4 ? ' u. a.' : ''}.`); dem.credits.push(...used.map(creditOf)); }
    } catch (e) { console.warn('Wahrzeichen', e); notes.push('3D-Modelle für Wahrzeichen waren nicht erreichbar.'); }
  }
  if (p.peaks && p.terrain && dem.fine < 0.95) { // genaue Daten brauchen keine nachgesetzten Gipfel
    progress('Gipfel ergänzen', 0.5);
    try {
      const peaks = await loadPeaks(p);
      if (!peaks) notes.push('Für die Gipfelergänzung ist der Ausschnitt zu groß.');
      else {
        if (repairField(p, field, peaks)) notes.push('Eine fehlerhafte Stelle in den Höhendaten wurde geglättet.');
        const { added, skipped } = (dem.measured > 0.5 ? stretchPeaks : addPeaks)(p, field, peaks);
        if (skipped.length) console.info('Gipfel ausgelassen', skipped);
        if (added.length) notes.push(`${added.length} Gipfel ergänzt: ${added.slice(0, 3).map(([n, m]) => `${n} +${Math.round(m)} m`).join(', ')}${added.length > 3 ? ' u. a.' : ''}`.replace(/\.?$/, '.'));
      }
    } catch (e) { console.warn('Gipfel', e); notes.push('Gipfeldaten waren nicht erreichbar, das Gelände ist unverändert.'); }
  }
  const cut = cutRings(w, p, water), tiles = cutTiles(w, p, cut);
  if (cut && p.terrain) rebase(field, cut, (1000 / new Frame(p).n) * p.zMult);
  if (p.terrain) feat.decks = buildDecks(p, field, feat.spans ?? []);
  if (p.markers?.some((m) => m.on)) {
    const m = placeMarks(p, feat.areas.building); feat.marks = m.marks; if (m.building) feat.areas.building = m.building; notes.push(...m.notes);
    if (simple && m.marks.some((q) => q.houses.size)) notes.push('In diesem Maßstab sind Häuser zu Blöcken zusammengefasst, markiert ist deshalb der ganze Block. Abhilfe: „Karte vereinfachen“ ausschalten.');
  }
  let canopy: Canopy | null = null; const style = treeStyle(p);
  if (style && p.treeSource === 'measured') {
    if (!local.server) notes.push('Gemessene Bäume brauchen den Layerland-Server. Hier stehen geschätzte Bäume auf den Waldflächen.');
    else {
      progress('Baumhöhen laden', 0.5);
      try {
        canopy = buildCanopy(p, await loadCanopy(p, local.origin), style);
        // Auch Bäume in Parks, Gärten und an Straßen; Waldflächen der Karte bleiben als Fläche erhalten
        feat.areas.forest = [...(feat.areas.forest ?? []), ...canopy.areas]; dem.credits.push(CANOPY_CREDIT);
      } catch (e) { console.warn('Bäume', e); notes.push(`Gemessene Baumhöhen fehlen: ${(e as Error).message} Hier stehen geschätzte Bäume auf den Waldflächen.`); }
    }
  }
  feat.notes.push(...notes);
  return { field, feat, dem, tiles, builder: new ModelBuilder(w, p, field, feat, hasPlinth(p) ? await getFont(p.plinthFont) : undefined, treeCells, canopy) };
}

/** Hinweis auf Teile, die für die Düse zu schmal sind */
export function fineNote(p: Params, b: ModelBuilder): string {
  const n = b.tooFine.buildings.size, lines = [...b.tooFine.lines], mm = (v: number) => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });
  const what = [...(n ? [`${n.toLocaleString('de-DE')} von ${b.built.size.toLocaleString('de-DE')} Gebäuden${n === 1 ? ' ist' : ' sind'} schmaler als ${mm(2 * p.nozzle)} mm`] : []), ...(lines.length ? [`Linien (${lines.join(', ')}) sind schmaler als ${mm(1.1 * p.nozzle)} mm`] : [])].join(', ');
  if (!what) return '';
  return p.fine === 'thicken' ? `Für die ${mm(p.nozzle)}-mm-Düse verbreitert: ${what}.` : `Zu fein für die ${mm(p.nozzle)}-mm-Düse: ${what}. Abhilfe: „Feine Details“ auf „verbreitern“ stellen, einen kleineren Ausschnitt oder größere Kacheln wählen.`;
}

async function preview(p: Params, local: Local) {
  const L = layout(p);
  const { field, feat, tiles, builder } = await prepare(p, Math.max(p.resolution, Math.sqrt((L.width * L.height) / PREVIEW_CELLS)), local, Math.max(60_000, 1_200_000 / L.tiles.length));
  post({ type: 'preview-start', n: new Frame(p).n, minElev: field.minElev, maxElev: field.maxElev, relief: field.max, notes: feat.notes });
  tiles.forEach((t, i) => {
    progress(`Kachel ${t.name} berechnen (${i + 1}/${tiles.length})`, 0.5 + (0.5 * i) / tiles.length);
    const bodies = builder.build(t, p.mono ? 'single' : 'color');
    post({ type: 'preview-tile', tile: { name: t.name, cx: t.cx, cy: t.cy, ...(hasPlinth(p) ? { mx: 0, my: 0, width: outerSize(p)[0], height: outerSize(p)[1] } : { mx: (t.bbox.x0 + t.bbox.x1) / 2, my: (t.bbox.y0 + t.bbox.y1) / 2, width: t.bbox.x1 - t.bbox.x0, height: t.bbox.y1 - t.bbox.y0 }), bodies } },
      bodies.flatMap((b) => [b.pos.buffer, b.tri.buffer] as Transferable[]));
  });
  const s = builder.plinthInfo, notes: string[] = [], fine = fineNote(p, builder);
  if (fine) notes.push(fine);
  if (treeStyle(p)) notes.push(builder.treeCount ? (treeStyle(p) === 'rough' ? 'Wald als geschlossenes Kronendach.' : `${builder.treeCount.toLocaleString('de-DE')} Bäume gesetzt.`) : p.treeSource === 'measured' ? 'Im Ausschnitt stehen keine Bäume, die sich drucken ließen.' : 'Im Ausschnitt ist kein Wald, der groß genug für Bäume ist.');
  if (p.mono && builder.insert.height) {
    const { height, pieces } = builder.insert;
    notes.push(`Die Strecke ist ein eigenes Teil zum Einsetzen, bis ${height.toLocaleString('de-DE', { maximumFractionDigits: 0 })} mm hoch${pieces > 1 ? `, in ${pieces} Stücken` : ''}.`);
    if (height > p.tourWidth * 25) notes.push('Das ist für die Linienbreite recht hoch und wackelt beim Drucken. Breitere Linie oder geringere Überhöhung hilft.');
  }
  if (s?.missing.length) notes.push(`Diese Zeichen kennt die Schrift nicht: ${s.missing.join(' ')}`);
  if (s?.cap && s.cap < 3) notes.push(`Die Sockelschrift ist nur ${s.cap.toLocaleString('de-DE', { maximumFractionDigits: 1 })} mm hoch und druckt kaum lesbar. Kürzerer Text, mehr Rand oder mehr Höhe hilft.`);
  post({ type: 'done', notes });
}

const slug = (s: string) => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'teil';

async function exportTiles(p: Params, format: Format, only: string | null, local: Local) {
  const { builder, dem, tiles: every } = await prepare(p, p.resolution, local);
  const tiles = every.filter((t) => !only || t.name === only);
  const zip = new ZipWriter();
  let paired = false;
  for (const [i, t] of tiles.entries()) {
    progress(`Kachel ${t.name} exportieren (${i + 1}/${tiles.length})`, 0.5 + (0.5 * i) / tiles.length);
    const bodies = builder.build(t, format === 'stl' ? 'single' : 'color');
    if (format === '3mf') {
      const blob = to3mf(`Kachel ${t.name}`, bodies);
      if (tiles.length === 1) return post({ type: 'done', blob, name: `karte_${t.name}.3mf` });
      zip.add(`karte_${t.name}.3mf`, new Uint8Array(await blob.arrayBuffer()));
    } else if (format === 'stl') {
      if (bodies.length > 1) { // Karte und Einlegeteile, jedes liegt für sich auf dem Druckbett
        const dir = tiles.length > 1 ? `${t.name}/` : '';
        for (const b of bodies) {
          if (b.id !== 'model') { let z = Infinity; for (let k = 2; k < b.pos.length; k += 3) z = Math.min(z, b.pos[k]); for (let k = 2; k < b.pos.length; k += 3) b.pos[k] -= z; }
          zip.add(`${dir}${t.name}_${b.id === 'model' ? 'karte' : `${b.id}_${slug(b.name)}`}.stl`, toStl(b));
        }
        paired = true; continue;
      }
      const stl = toStl(bodies[0]);
      if (tiles.length === 1) return post({ type: 'done', blob: new Blob([stl], { type: 'model/stl' }), name: `karte_${t.name}.stl` });
      zip.add(`karte_${t.name}.stl`, stl);
    } else {
      for (const b of bodies) zip.add(`${t.name}/${t.name}_${b.id === 'base' ? 'gelaende' : slug(b.name)}${/^(tour|mark)/.test(b.id) ? '-' + b.id : ''}.stl`, toStl(b));
    }
  }
  zip.add('QUELLEN.txt', COPYRIGHT + (dem.credits.length ? `\nWeitere Daten in diesem Ausschnitt:\n${dem.credits.join('\n')}\n` : ''));
  progress('ZIP abschließen', 1);
  post({ type: 'done', blob: zip.finish(), name: paired ? 'karte_mit_einlegeteilen.zip' : only ? `karte_${only}_farben.zip` : format === 'parts' ? 'karte_farben.zip' : `karte_${format}.zip` });
}

self.onmessage = async ({ data }: MessageEvent<Request>) => {
  try {
    if (data.type === 'island') {
      const w = await getWasm(), rings = await findIsland(w, data.p.lat, data.p.lon, loadWaters, (f) => progress('Insel suchen', f));
      post({ type: 'island', rings }); post({ type: 'done' });
    } else if (data.type === 'preview') await preview(data.p, data.local); else await exportTiles(data.p, data.format, data.tile, data.local);
  } catch (e) {
    console.error(e);
    const m = e instanceof Error ? e.message : String(e);
    post({ type: 'error', message: /memory|allocation/i.test(m) ? 'Der Speicher reicht nicht aus. Gröbere Auflösung wählen oder Kacheln einzeln exportieren.' : m });
  }
};
