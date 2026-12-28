import { strToU8, Zip, ZipDeflate } from 'fflate';
import type { Body } from './model';

/** Dreiecke, deren Ecken nach Rundung auf 32 Bit zusammenfallen, haben keine Fläche und stören nur. */
const collapsed = (p: Float32Array, a: number, b: number) => p[a * 3] === p[b * 3] && p[a * 3 + 1] === p[b * 3 + 1] && p[a * 3 + 2] === p[b * 3 + 2];
function* triangles(b: Body) {
  for (let i = 0; i < b.tri.length; i += 3) {
    const [x, y, z] = [b.tri[i], b.tri[i + 1], b.tri[i + 2]];
    if (!collapsed(b.pos, x, y) && !collapsed(b.pos, y, z) && !collapsed(b.pos, z, x)) yield [x, y, z] as const;
  }
}

export function toStl(b: Body): Uint8Array<ArrayBuffer> {
  const buf = new ArrayBuffer(84 + (b.tri.length / 3) * 50), d = new DataView(buf);
  new Uint8Array(buf).set(strToU8('Layerland - (c) OpenStreetMap contributors, Overture, ODbL'));
  let o = 84, n = 0;
  const p = b.pos;
  for (const t of triangles(b)) {
    const [a, c, e] = t.map((i) => i * 3);
    const ux = p[c] - p[a], uy = p[c + 1] - p[a + 1], uz = p[c + 2] - p[a + 2], vx = p[e] - p[a], vy = p[e + 1] - p[a + 1], vz = p[e + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1;
    d.setFloat32(o, nx / l, true); d.setFloat32(o + 4, ny / l, true); d.setFloat32(o + 8, nz / l, true); o += 12;
    for (const i of [a, c, e]) { d.setFloat32(o, p[i], true); d.setFloat32(o + 4, p[i + 1], true); d.setFloat32(o + 8, p[i + 2], true); o += 12; }
    o += 2; n++;
  }
  d.setUint32(80, n, true);
  return new Uint8Array(buf, 0, 84 + n * 50);
}

type Chunk = Uint8Array<ArrayBuffer>;
/** ZIP, das Datei für Datei gefüllt wird, damit nie alle Kacheln gleichzeitig unkomprimiert im Speicher liegen. */
export class ZipWriter {
  private parts: Chunk[] = [];
  private zip = new Zip((err, c) => { if (err) throw err; this.parts.push(c as Chunk); });
  stream(name: string): (data: Uint8Array | string, last?: boolean) => void {
    const f = new ZipDeflate(name, { level: 3 });
    this.zip.add(f);
    return (data, last = false) => f.push(typeof data === 'string' ? strToU8(data) : data, last);
  }
  add(name: string, data: Uint8Array | string) { this.stream(name)(data, true); }
  finish(type = 'application/zip'): Blob { this.zip.end(); return new Blob(this.parts, { type }); }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** 3MF (Core Spec): je Farbe ein Objekt mit Material, alle zu einem Bauteil zusammengefasst. */
export function to3mf(name: string, bodies: Body[]): Blob {
  const z = new ZipWriter();
  z.add('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>');
  z.add('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>');
  const w = z.stream('3D/3dmodel.model');
  w('<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="de" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">'
    + '<metadata name="Application">Layerland</metadata><metadata name="Copyright">Kartendaten: OpenStreetMap contributors, Overture Maps Foundation (ODbL)</metadata><resources><basematerials id="1">'
    + bodies.map((b) => `<base name="${esc(b.name)}" displaycolor="${b.color.toUpperCase()}FF"/>`).join('') + '</basematerials>');
  let minX = Infinity, minY = Infinity;
  bodies.forEach((b, i) => {
    w(`<object id="${i + 2}" type="model" name="${esc(b.name)}" pid="1" pindex="${i}"><mesh><vertices>`);
    let s = '';
    const flush = (force = false) => { if (s && (force || s.length > 1 << 16)) { w(s); s = ''; } };
    for (let k = 0; k < b.pos.length; k += 3) {
      minX = Math.min(minX, b.pos[k]); minY = Math.min(minY, b.pos[k + 1]);
      s += `<vertex x="${b.pos[k]}" y="${b.pos[k + 1]}" z="${b.pos[k + 2]}"/>`; flush();
    }
    s += '</vertices><triangles>';
    for (const [x, y, q] of triangles(b)) { s += `<triangle v1="${x}" v2="${y}" v3="${q}"/>`; flush(); }
    s += '</triangles></mesh></object>'; flush(true);
  });
  const id = bodies.length + 2;
  w(`<object id="${id}" type="model" name="${esc(name)}"><components>${bodies.map((_, i) => `<component objectid="${i + 2}"/>`).join('')}</components></object></resources>`
    + `<build><item objectid="${id}" transform="1 0 0 0 1 0 0 0 1 ${-minX} ${-minY} 0"/></build></model>`, true);
  return z.finish('model/3mf');
}

/** Text für Dateinamen: Kleinbuchstaben ohne Umlaute und Akzente */
export const slug = (s: string, empty = 'teil') => s.toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || empty;
/** Anfang der Dateinamen: der Projekttitel, ohne Titel „karte“ */
export const fileStem = (title: string) => slug(title, 'karte');
