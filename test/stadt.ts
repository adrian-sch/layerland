/** Stadtausschnitt mit Live-Daten, ohne Browser: npx tsx test/stadt.ts <lat> <lon> <breite_m> <breite_mm> <ausgabe> [params-json] [server-url]
 *  Schreibt je Farbteil eine STL und prüft, ob alle Körper geschlossen sind. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import decodeWebp, { init as initWebp } from '@jsquash/webp/decode';
import Module from 'manifold-3d';
import { buildCanopy, loadCanopy } from '../src/canopy';
import { toStl } from '../src/export';
import { generalize, shouldGeneralize } from '../src/generalize';
import { Frame, layout } from '../src/geo';
import { ModelBuilder, touchingEdges } from '../src/model';
import { archOpenings, buildDecks } from '../src/bridges';
import { refine } from '../src/dem';
import { addLandmarks, loadLandmarks } from '../src/landmarks';
import { applyLod2, loadLod2, lod2Tiles } from '../src/lod2';
import { placeMarks } from '../src/markers';
import { extract } from '../src/osm';
import { loadOverture, loadRaceways } from '../src/overture';
import { cityPreset, type Params } from '../src/params';
import { buildField } from '../src/terrain';
import { treeStyle } from '../src/trees';

async function main() {
  const [lat, lon, breite, mm, out, extra = '{}', server = ''] = process.argv.slice(2);
  const p: Params = { ...cityPreset(), lat: +lat, lon: +lon, groundWidth: +breite, cols: 1, rows: 1, tileW: +mm, tileH: +mm, ...JSON.parse(extra) };
  let t = performance.now(); const lap = (s: string) => { console.log(`${s}: ${Math.round(performance.now() - t)} ms, ${Math.round(process.memoryUsage().rss / 1e6)} MB`); t = performance.now(); };
  const wasm = await Module(); wasm.setup();
  await initWebp(await WebAssembly.compile(readFileSync('node_modules/@jsquash/webp/codec/dec/webp_dec.wasm')));
  const fine = async (g: Parameters<typeof refine>[1], z: Float32Array) => { const d = await refine(p, g, z, { decode: decodeWebp, local: [], origin: '' }, () => {}); console.log(d.notes.join(' ')); };
  const none = (s: string) => (e: Error) => { console.log(`${s} nicht erreichbar: ${e.message}`); return []; };
  const [field, els, race, models] = await Promise.all([buildField(p, p.resolution, () => {}, fine), loadOverture(p, () => {}), p.layers.raceway.on ? loadRaceways(p).catch(none('Rennstrecken')) : [], p.landmarks ? loadLandmarks(p).catch(none('Wahrzeichen')) : []]); els.push(...race); lap('Laden');
  const n = new Frame(p).n, simple = shouldGeneralize(p, n); let feat = extract(p, els, simple); if (simple) feat = generalize(wasm, p, feat, () => {});
  if (p.lod2 && p.roofs !== 'flat' && !simple && lod2Tiles(p).length) {
    const { houses, missing } = await loadLod2(p, server || null, () => {}), before = feat.areas.building?.length ?? 0, { areas, lands, count } = applyLod2(p, feat.areas.building ?? [], houses); feat.areas.building = areas;
    console.log(`Amtlich: ${lands.join(', ') || 'nichts'}, ${count} Teile im Ausschnitt; Karte ${before}, davon behalten ${areas.length - count}; nicht erreichbar: ${missing.join(', ') || 'nichts'}`); lap('LoD2');
  }
  const { areas, used } = addLandmarks(p, feat.areas.building ?? [], models); if (feat.areas.building) feat.areas.building = areas; feat.decks = buildDecks(p, field, feat.spans ?? []);
  console.log(`Wahrzeichen: ${used.map((m) => m.title).join(', ') || 'keine'} von ${models.length}; Rennstrecken ${feat.lines.raceway?.length ?? 0}; Brücken ${feat.spans?.length} gefunden, ${feat.decks.length} erhöht, höchste ${Math.max(0, ...feat.decks.flatMap((d) => d.z)).toFixed(1)} mm`);
  if (p.bridges === 'arch') console.log(`Brückenbögen: ${archOpenings(p, field, feat.decks).map((a) => `${a.span.toFixed(1)} mm`).join(', ') || 'keine'}`);
  if (p.markers.length) { const m = placeMarks(p, feat.areas.building); feat.marks = m.marks; if (m.building) feat.areas.building = m.building; console.log('Markierungen:', m.marks.map((q) => `${q.id} ${q.houses.size} Teile`).join(', '), m.notes.join(' ')); }
  const style = treeStyle(p), canopy = style && server && p.treeSource === 'measured' ? buildCanopy(p, await loadCanopy(p, server), style) : null;
  if (canopy) feat.areas.forest = [...(feat.areas.forest ?? []), ...canopy.areas]; lap('Aufbereiten');
  const m = new ModelBuilder(wasm, p, field, feat, undefined, 1_500_000, canopy); mkdirSync(out, { recursive: true });
  for (const tile of layout(p).tiles) for (const mode of ['color', 'single'] as const) {
    const bodies = m.build(tile, mode); lap(`${tile.name} ${mode}`);
    for (const b of bodies) {
      const s = new wasm.Manifold(new wasm.Mesh({ numProp: 3, vertProperties: b.pos, triVerts: b.tri })), bad = touchingEdges(b.pos, b.tri).length;
      console.log(`  ${b.id}: ${b.tri.length / 3} Dreiecke, ${s.status()}, Berührungskanten ${bad}`); if (s.status() !== 'NoError' || bad) process.exitCode = 1; s.delete();
      if (mode === 'color') writeFileSync(`${out}/${tile.name}_${b.id}_${b.color.slice(1)}_${tile.cx}_${tile.cy}.stl`, toStl(b));
    }
  }
  console.log(`1:${Math.round(n)}, Gebäude ${feat.areas.building?.length ?? 0}, davon mit Dach ${m.roofed.size}, Bäume ${m.treeCount / 2}`);
}
void main();
