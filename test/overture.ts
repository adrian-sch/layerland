/** Live-Lauf ohne Browser: npx tsx test/overture.ts <lat> <lon> <ausgabe> [single|color] */
import { mkdirSync, writeFileSync } from 'node:fs';
import Module from 'manifold-3d';
import { to3mf, toStl } from '../src/export';
import { generalize } from '../src/generalize';
import { layout } from '../src/geo';
import { ModelBuilder } from '../src/model';
import { extract } from '../src/osm';
import { loadOverture } from '../src/overture';
import { overviewPreset } from '../src/params';
import { buildField } from '../src/terrain';

const [lat, lon, out, mode = 'single'] = process.argv.slice(2);
const p = { ...overviewPreset(), lat: +lat, lon: +lon };
const wasm = await Module(); wasm.setup();
let t = performance.now();
const lap = (s: string) => { console.log(s, Math.round(performance.now() - t), 'ms'); t = performance.now(); };
const [field, els] = await Promise.all([buildField(p, p.resolution, () => {}), loadOverture(p, () => {})]); lap('Laden');
const feat = generalize(wasm, p, extract(p, els, true), () => {}); lap('Vereinfachen');
console.log(Object.entries(feat.areas).map(([k, v]) => `${k}:${v.length}`).join(' '));
const bodies = new ModelBuilder(wasm, p, field, feat).build(layout(p).tiles[0], mode as 'single' | 'color'); lap('Modell');
mkdirSync(out, { recursive: true });
if (mode === 'single') writeFileSync(`${out}/karte.stl`, toStl(bodies[0])); else writeFileSync(`${out}/karte.3mf`, new Uint8Array(await to3mf('Karte', bodies).arrayBuffer()));
