/** Integrationslauf mit echten Daten: npx tsx test/real.ts <overpass.json> <ausgabeordner> <lat> <lon> <breite_m> [params-json] */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import Module from 'manifold-3d';
import { layout } from '../src/geo';
import { extract } from '../src/osm';
import { cityPreset } from '../src/params';
import { buildField } from '../src/terrain';
import { ModelBuilder } from '../src/model';
import { to3mf, toStl } from '../src/export';

const [json, out, lat, lon, width, extra = '{}'] = process.argv.slice(2);
const p = { ...cityPreset(), lat: +lat, lon: +lon, groundWidth: +width, ...JSON.parse(extra) };
mkdirSync(out, { recursive: true });
const t = (l: string, t0: number) => console.log(l, Math.round(performance.now() - t0), 'ms');
const wasm = await Module(); wasm.setup();
let t0 = performance.now();
const field = await buildField(p, p.resolution, () => {}); t('Gelände', t0);
console.log('Höhe', field.minElev.toFixed(1), field.maxElev.toFixed(1), 'max mm', field.max.toFixed(1), field.nx, field.ny);
t0 = performance.now();
const feat = extract(p, JSON.parse(readFileSync(json, 'utf8')).elements); t('Extrakt', t0);
console.log(Object.entries(feat.areas).map(([k, v]) => `${k}:${v.length}/${feat.lines[k].length}`).join(' '), feat.notes);
const b = new ModelBuilder(wasm, p, field, feat);
for (const tile of layout(p).tiles) for (const mode of ['single', 'color'] as const) {
  t0 = performance.now();
  const bodies = b.build(tile, mode);
  t(`${tile.name} ${mode} ${bodies.map((x) => `${x.id}:${x.tri.length / 3}`).join(' ')}`, t0);
  for (const x of bodies) writeFileSync(`${out}/${tile.name}_${mode}_${x.id}.stl`, toStl(x));
  if (mode === 'color') writeFileSync(`${out}/${tile.name}.3mf`, new Uint8Array(await to3mf(tile.name, bodies).arrayBuffer()));
}
