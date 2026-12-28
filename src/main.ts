import { CLASSES, LOCAL, MapView, UNSURE } from './map';
import { Preview } from './preview';
import { Frame, layout, bboxOf, fitTo } from './geo';
import { cutOf } from './cut';
import { parseTour, TOUR_FILE } from './gpx';
import demoGpx from '../beispiele/mirador-base-torres.gpx?raw';
import { SYMBOLS, type Marker, type MarkerKind, type SymbolId } from './markers';
import { GROUPS, LAYER, LAYERS } from './layers';
import { cityPreset, mountainPreset, overviewPreset, PLINTH, type Cut, type Params, type Shape } from './params';
import { ROUGH_FROM, treeStyle } from './trees';
import { hasPlinth, outerSize, plinthLift } from './plinth';
import { localSources, mhInFrame, overlaps, type LocalSource, type MhSource } from './dem';
import { stereoCheck, stereoKm, stereoState, type StereoState } from './stereo';
import { fileStem } from './export';
import type { Format, Request, Response } from './worker';
import ModelWorker from './worker?worker&inline';

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const $$ = <T extends HTMLElement = HTMLElement>(s: string) => [...document.querySelectorAll<T>(s)];
const de = (v: number, d = 0) => v.toLocaleString('de-DE', { maximumFractionDigits: d });
const STORE = 'layerland';

function restore(): Params {
  const d = cityPreset();
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? localStorage.getItem('kartenfliesen') ?? 'null') as Partial<Params> | null;
    if (s && typeof s.bridges === 'boolean') s.bridges = s.bridges ? 'wall' : 'flat'; // Stand vor der Auswahl des Unterbaus
    if (s) return { ...d, ...s, layers: Object.fromEntries(LAYERS.map((l) => [l.id, { ...d.layers[l.id], ...s.layers?.[l.id] }])) };
  } catch { /* unlesbarer Speicher: mit Vorlage starten */ }
  return d;
}
let p = restore();
let own: LocalSource[] | null = null; // Höhendaten des Layerland-Servers; null = läuft ohne Server
let view: 'map' | 'sources' | '3d' = 'map';
let drawing = false; // Umriss wird gerade gezeichnet
let shown = ''; // Geometrie-Schlüssel des zuletzt berechneten Modells

/** Alles, was die Geometrie bestimmt; Farben und Namen gehören nicht dazu und wirken sofort. */
const geometryKey = (q: Params) => JSON.stringify({ ...q, baseColor: 0, monoColor: 0, plinthColor: 0, plinthTextColor: 0, titlePlace: 0, plinthTitleOn: 0, plinthTitle: hasPlinth(q) && q.plinthTitleOn ? q.plinthTitle.trim() : 0, layers: Object.entries(q.layers).map(([k, l]) => [k, l.on, l.relief]), markers: q.markers.map((m) => ({ ...m, color: 0, name: 0 })), tours: q.tours.map((t) => [t.on, t.segments.length, t.segments[0]?.[0], t.segments.reduce((n, s) => n + s.length, 0)]) });

const map = new MapView($('#map'), (c) => set(c));
let preview: Preview | null = null;

function set(c: Partial<Params>, structure = false) {
  p = { ...p, ...c };
  // Ein Titel aus der Ortssuche gilt nur, solange der Ort im Ausschnitt liegt
  if (p.titlePlace) {
    const [x, y] = new Frame(p).toModel(p.titlePlace.lon, p.titlePlace.lat), L = layout(p);
    if (p.plinthTitle !== p.titlePlace.name) p = { ...p, titlePlace: undefined }; else if (Math.abs(x) > L.width / 2 || Math.abs(y) > L.height / 2) p = { ...p, plinthTitle: '', titlePlace: undefined };
  }
  sync(structure);
  try { localStorage.setItem(STORE, JSON.stringify(p)); } catch { try { localStorage.setItem(STORE, JSON.stringify({ ...p, tours: [] })); } catch { /* Speicher gesperrt */ } }
}

function sync(structure: boolean) {
  for (const el of $$<HTMLInputElement>('[data-key]')) {
    if (el === document.activeElement && el.type !== 'range') continue;
    const v = p[el.dataset.key as keyof Params];
    if (el.type === 'checkbox') el.checked = v as boolean;
    else el.value = typeof v === 'number' ? String(+(v / Number(el.dataset.scale ?? 1)).toFixed(3)) : String(v);
  }
  $$<HTMLInputElement>('[name=shape]').forEach((r) => { r.checked = r.value === p.shape; });
  const cut = cutOf(p);
  $$<HTMLInputElement>('[name=cut]').forEach((r) => { r.checked = r.value === (drawing ? 'free' : cut); if (r.value === 'oval') r.disabled = p.shape !== 'rect'; });
  $$('[data-cut]').forEach((e) => { e.hidden = e.dataset.cut !== cut || drawing; });
  $('#cutHint').textContent = drawing ? 'Auf der Karte mit gedrückter Maustaste um das Gebiet fahren oder Ecken einzeln anklicken. Doppelklick schließt den Umriss, Esc bricht ab.' : {
    none: 'Zuschnitt: das Modell füllt die Kacheln ganz aus.', oval: 'Oval in den Maßen aller Kacheln zusammen.', island: 'Das Meer entfällt, der Rand folgt der Küste. Geht auch für Inseln in Seen.', free: 'Der Umriss bleibt an seinem Ort, auch wenn du den Rahmen verschiebst.' }[cut] + (cut === 'none' || layout(p).tiles.length === 1 ? '' : ' Leere Kacheln entfallen.');
  $$('[data-hide]').forEach((e) => { e.hidden = e.dataset.hide === p.shape; });
  $$('[data-only]').forEach((e) => { e.hidden = e.dataset.only !== p.shape; });
  $$('[data-if]').forEach((e) => { e.hidden = !p[e.dataset.if as keyof Params]; });
  const trees = treeStyle(p);
  $('#treeOpts').hidden = !p.layers.forest.on; $('#treeMore').hidden = !trees; $('#treeDensityRow').hidden = trees !== 'blobs';
  const treeText = p.treeSource === 'forest' ? 'Zufällig verteilt auf den Waldflächen der Karte.' : own ? 'Standort und Höhe aus einer Satellitenkarte (Meta/WRI), auch in Parks und an Straßen.' : 'Gemessene Bäume brauchen den Layerland-Server. Ohne ihn stehen sie geschätzt auf den Waldflächen.';
  $('#treeHint').textContent = p.trees === 'auto' ? `Bei diesem Maßstab: ${trees === 'rough' ? 'Kronendach' : 'einzelne Bäume'}, Wechsel bei 1 : ${de(ROUGH_FROM)}. ${treeText}` : treeText;
  $('#lod2Row').hidden = $('#markRow').hidden = $('#roofRow').hidden = $('#roofHint').hidden = !p.layers.building.on;
  $<HTMLInputElement>('#lod2Row input').disabled = p.roofs === 'flat';
  $('#roofHint').textContent = p.roofs === 'data' ? 'Dachformen, soweit sie in den Kartendaten stehen, sonst flach.' : p.roofs === 'guess' ? 'Kleine, rechteckige Häuser ohne Dachangabe bekommen ein angenommenes Satteldach.' : 'Alle Gebäude bekommen ein ebenes Dach.';
  $('#bridgeRow').hidden = $('#bridgeHint').hidden = !p.terrain;
  $('#bridgeHint').textContent = {
    flat: 'Straßen und Gleise laufen durch das Tal statt darüber.',
    wall: 'Geschlossen bis zum Boden und so schmal wie die Fahrbahn. Lässt am meisten vom Tal frei.',
    wide: 'Geschlossen bis zum Boden, mit einem Absatz neben der Fahrbahn. Steht stabiler.',
    dam: 'Schräge Seiten wie bei einem Bahndamm. Steht am stabilsten, braucht im Tal aber Platz.',
    arch: 'Rundbögen auf Pfeilern, klein genug für den Druck ohne Stützen. Niedrige Brücken bleiben geschlossen.',
  }[p.bridges];
  $('#fineHint').textContent = `Druckbar sind Wände ab ${de(2 * p.nozzle, 2)} mm und Linien ab ${de(1.1 * p.nozzle, 2)} mm. ${p.fine === 'thicken' ? 'Schmalere Teile werden verbreitert, winzige Restflächen entfallen.' : 'Schmalere Teile werden nach dem Berechnen gemeldet.'}`;
  const single = layout(p).tiles.length === 1, title = p.plinthTitle.trim();
  $('#titleHint').textContent = `Downloads heißen „${fileStem(title)}_…“.${title && hasPlinth(p) && p.plinthTitleOn ? ' Der Titel steht auch auf dem Sockel.' : ''}`;
  $('#titleOnHint').textContent = title ? `„${title}“` : 'noch leer, das Feld steht ganz oben im Menü';
  $('#plinthOff').hidden = single; $('#plinthOpts').hidden = !single;
  $$('[data-plinth]').forEach((e) => { e.hidden = !e.dataset.plinth!.split(' ').includes(p.plinth); });
  $('#plinthSubRow').hidden = p.plinthSub !== 'text'; $('#plinthPlaceRow').hidden = p.plinthSub === 'none';
  $('#sizeLabel').textContent = p.shape === 'hex' ? 'Breite, Kante zu Kante' : p.shape === 'circle' ? 'Durchmesser' : 'Kachelgröße';
  $('#zOut').textContent = de(p.zMult, 1) + ' ×';
  $('#tourOpts').hidden = !p.tours.length; $('#tourHint').hidden = !!p.tours.length;
  $$<HTMLInputElement>('[name=mono]').forEach((r) => { r.checked = (r.value === '1') === p.mono; });
  $('#monoOpts').hidden = !p.mono; $('#fitRow').hidden = !p.tours.length && !p.markers.length;
  $('#layers').classList.toggle('mono', p.mono);
  $$('[data-format="3mf"], [data-format=parts]').forEach((b) => { b.hidden = p.mono; });
  $('[data-format=stl]').textContent = p.mono && (p.tours.some((t) => t.on) || p.markers.some((m) => m.on)) ? 'Karte und Einlegeteile herunterladen (STL)' : 'STL herunterladen';
  if (structure) { drawLayers(); drawTours(); drawMarkers(); }
  p.markers.forEach((m, i) => { const e = $<HTMLInputElement>(`#markPos${i}`), h = $(`#markOut${i}`); if (!e) return; if (e !== document.activeElement) e.value = where(m); const [x, y] = new Frame(p).toModel(m.lon, m.lat), l = layout(p); h.hidden = Math.abs(x) <= l.width / 2 && Math.abs(y) <= l.height / 2; });
  const L = layout(p), n = new Frame(p).n, [ow, oh] = outerSize(p);
  $('#facts').innerHTML = [
    ['Maßstab', `1 : ${de(Math.round(n / 10 ** Math.max(0, Math.floor(Math.log10(n)) - 2)) * 10 ** Math.max(0, Math.floor(Math.log10(n)) - 2))}`],
    ['Fläche', `${de((L.width * n) / 1e6, 1)} × ${de((L.height * n) / 1e6, 1)} km`],
    ['Gesamtmodell', `${de(ow / 10, 1)} × ${de(oh / 10, 1)} cm, ${hasPlinth(p) ? 'mit Sockel' : `${L.tiles.length === 1 ? '1 Kachel' : `${cutOf(p) === 'none' ? '' : 'bis zu '}${L.tiles.length} Kacheln`}`}`],
  ].map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('');
  map.update(p); demHint(); if (view === 'sources') drawStereo();
  const stale = !!shown && shown !== geometryKey(p);
  $('#stale').hidden = !stale;
  $$<HTMLButtonElement>('[data-format]').forEach((b) => { b.disabled = stale || !!worker?.busy; });
}

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: Node[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  Object.assign(e, props); (e as HTMLElement).append(...kids);
  return e;
};

function drawLayers() {
  const swatch = (name: string, color: string, on: (c: string) => void) => make('input', { type: 'color', value: color, title: `Farbe: ${name}`, ariaLabel: `Farbe: ${name}`, oninput: (e) => on((e.target as HTMLInputElement).value) });
  const base = make('div', { className: 'layer' }, make('span'), swatch('Gelände', p.baseColor, (c) => { set({ baseColor: c }); preview?.setColor('base', c); }), make('span', { className: 'name', textContent: 'Gelände' }));
  $('#layers').replaceChildren(base, ...GROUPS.flatMap(({ name, ids }) => [make('h3', { textContent: name }), ...ids.map((i) => {
    const l = LAYER[i];
    const s = p.layers[l.id], change = (c: object) => set({ layers: { ...p.layers, [l.id]: { ...p.layers[l.id], ...c } } });
    const row = make('div', { className: 'layer' + (s.on ? '' : ' off') });
    const id = `on-${l.id}`;
    row.append(
      make('input', { type: 'checkbox', id, checked: s.on, onchange: (e) => { const on = (e.target as HTMLInputElement).checked; row.classList.toggle('off', !on); change({ on }); } }),
      swatch(l.name, s.color, (color) => { change({ color }); preview?.setColor(l.id, color); }),
      make('label', { className: 'name', textContent: l.name, htmlFor: id }),
    );
    if (l.id !== 'building') row.append(make('span', { className: 'n' }, make('input', { type: 'number', min: '-3', max: '5', step: 'any', value: String(s.relief), ariaLabel: `Höhe ${l.name} in mm`, onchange: (e) => { const v = (e.target as HTMLInputElement); if (v.value && v.checkValidity()) change({ relief: v.valueAsNumber }); else v.value = String(p.layers[l.id].relief); } }), make('i', { textContent: 'mm' })));
    return row;
  })]));
}

function drawTours() {
  const change = (i: number, c: object) => set({ tours: p.tours.map((t, k) => (k === i ? { ...t, ...c } : t)) });
  $('#tours').replaceChildren(...p.tours.map((t, i) => make('div', { className: 'layer' },
    make('input', { type: 'checkbox', checked: t.on, ariaLabel: `${t.name} anzeigen`, onchange: (e) => change(i, { on: (e.target as HTMLInputElement).checked }) }),
    make('input', { type: 'color', value: t.color, ariaLabel: `Farbe: ${t.name}`, oninput: (e) => {
      const color = (e.target as HTMLInputElement).value; change(i, { color });
      if (p.tours[i].on) preview?.setColor(`tour${p.tours.slice(0, i + 1).filter((x) => x.on).length}`, color);
    } }),
    make('span', { className: 'name', textContent: t.name, title: t.name }),
    make('span', { className: 'n' }, make('button', { type: 'button', textContent: 'Zeigen', title: 'Ausschnitt auf die Strecke legen', onclick: () => frameTour(i) }), make('button', { type: 'button', textContent: 'Löschen', ariaLabel: `${t.name} löschen`, onclick: () => set({ tours: p.tours.filter((_, k) => k !== i) }, true) })),
  )));
}

// --- Markierungen ---------------------------------------------------------
const where = (m: { lat: number; lon: number }) => `${m.lat.toFixed(5)}, ${m.lon.toFixed(5)}`;
const COORDS = /^(-?\d+(?:\.\d+)?)\s*[,; ]\s*(-?\d+(?:\.\d+)?)$/;
const setMarker = (i: number, c: Partial<Marker>, structure = false) => set({ markers: p.markers.map((m, k) => (k === i ? { ...m, ...c } : m)) }, structure);
function drawMarkers() {
  const num = (i: number, key: 'size' | 'height', label: string, min: number, max: number) => make('label', { className: 'row' }, make('span', { textContent: label }), make('span', { className: 'num' }, make('input', { type: 'number', min: String(min), max: String(max), step: 'any', value: String(p.markers[i][key]), onchange: (e) => { const v = e.target as HTMLInputElement; if (v.value && v.checkValidity()) setMarker(i, { [key]: v.valueAsNumber }); else v.value = String(p.markers[i][key]); } }), make('i', { textContent: 'mm' })));
  const pick = <T extends string>(i: number, label: string, key: 'kind' | 'symbol', opts: [T, string][]) => { const s = make('select', { onchange: (e) => setMarker(i, { [key]: (e.target as HTMLSelectElement).value }, true) }); s.append(...opts.map(([v, t]) => new Option(t, v, false, p.markers[i][key] === v))); return make('label', { className: 'row' }, make('span', { textContent: label }), s); };
  $('#markers').replaceChildren(...p.markers.map((m, i) => make('div', { className: 'mark' },
    make('div', { className: 'layer' },
      make('input', { type: 'checkbox', checked: m.on, ariaLabel: `${m.name} anzeigen`, onchange: (e) => setMarker(i, { on: (e.target as HTMLInputElement).checked }) }),
      make('input', { type: 'color', value: m.color, ariaLabel: `Farbe: ${m.name}`, oninput: (e) => { const color = (e.target as HTMLInputElement).value; setMarker(i, { color }); if (m.on) preview?.setColor(`mark${p.markers.slice(0, i + 1).filter((x) => x.on).length}`, color); } }),
      make('input', { type: 'text', value: m.name, maxLength: 40, ariaLabel: 'Name der Markierung', onchange: (e) => setMarker(i, { name: (e.target as HTMLInputElement).value.trim() || 'Markierung' }) }),
      make('span', { className: 'n' }, make('button', { type: 'button', textContent: 'Löschen', ariaLabel: `${m.name} löschen`, onclick: () => set({ markers: p.markers.filter((_, k) => k !== i) }, true) }))),
    pick<MarkerKind>(i, 'Art', 'kind', [['house', 'Haus einfärben'], ['swap', 'Haus durch Symbol ersetzen'], ['symbol', 'Symbol aufstellen']]),
    ...(m.kind === 'house' ? [] : [pick<SymbolId>(i, 'Symbol', 'symbol', Object.entries(SYMBOLS) as [SymbolId, string][]), num(i, 'size', 'Größe', 2, 80), num(i, 'height', 'Höhe über dem Boden', 0.4, 60)]),
    make('label', { className: 'row' }, make('span', { textContent: 'Adresse oder Koordinaten' }), make('input', { type: 'text', id: `markPos${i}`, value: where(m), onchange: (e) => void moveMarker(i, e.target as HTMLInputElement) })),
    make('p', { className: 'hint', id: `markOut${i}`, hidden: true, textContent: 'Liegt außerhalb des Ausschnitts.' }),
  )));
}
async function moveMarker(i: number, el: HTMLInputElement) {
  const q = el.value.trim(), c = q.match(COORDS), m = p.markers[i];
  if (c && Math.abs(+c[1]) < 85 && Math.abs(+c[2]) <= 180) return setMarker(i, { lat: +c[1], lon: +c[2] });
  try {
    const hit = q ? (await geocode(q))[0] : undefined, k = p.markers.findIndex((x) => x.lat === m.lat && x.lon === m.lon && x.kind === m.kind); if (k < 0) return;
    if (hit) setMarker(k, { lat: +hit.lat, lon: +hit.lon }); else if (q) fail('Diese Adresse wurde nicht gefunden.');
  } catch { fail('Die Adresssuche ist nicht erreichbar. Koordinaten eingeben oder auf der Karte setzen.'); }
  el.blur(); sync(false);
}
function addMarker(kind: MarkerKind) {
  toMap(); const b = $<HTMLButtonElement>(kind === 'house' ? '#markHouse' : '#markSymbol'), text = b.textContent!; b.textContent = 'Jetzt auf die Karte klicken';
  map.pick((at) => {
    b.textContent = text; if (!at) return;
    const n = p.markers.filter((m) => (m.kind === 'house') === (kind === 'house')).length + 1;
    set({ markers: [...p.markers, { ...at, name: `${kind === 'house' ? 'Haus' : 'Symbol'} ${n}`, kind, symbol: 'heart', size: 10, height: 4, color: '#d81b3f', on: true }] }, true);
  });
}

/** Legt den Ausschnitt mit etwas Rand um die Tour, Kachelraster und Drehung bleiben. */
function frameTour(i: number) {
  const F = new Frame(p), L = layout(p), b = bboxOf(p.tours[i].segments.flat().map(([x, y]) => F.toModel(x, y)));
  const [lon, lat] = F.toLonLat((b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2);
  const f = Math.max((b.x1 - b.x0) / L.width, (b.y1 - b.y0) / L.height) * 1.15;
  set({ lat, lon, groundWidth: Math.max(200, Math.min(400000, p.groundWidth * f)) });
  toMap(); map.fit();
}

const TOUR_COLORS = ['#d81b3f', '#f08a00', '#7b2fbf', '#0a8f8a', '#e6c200', '#2446c8'];
async function addGpx(files: Iterable<File>) {
  const tours = [...p.tours], errors: string[] = [];
  for (const f of files) {
    try { tours.push({ ...parseTour(new Uint8Array(await f.arrayBuffer()), f.name), on: true, color: TOUR_COLORS[tours.length % TOUR_COLORS.length] }); }
    catch (e) { errors.push(`${f.name}: ${(e as Error).message}`); }
  }
  const first = p.tours.length;
  set({ tours }, true);
  if (tours.length > first) frameTour(first);
  if (errors.length) fail(errors.join(' '));
}

// --- Höhenquellen ----------------------------------------------------------
const DEM_FILE = /\.(tiff?|asc|hgt|img|zip|tgz|tar|gz)$/i;
const meters = (v = 0) => `${de(v, v < 3 ? 1 : 0)} m`;
function drawDem() {
  const sel = $<HTMLSelectElement>('#dem'), usable = (own ?? []).filter((s) => s.bbox);
  const opts = [new Option('beste verfügbare', 'auto'), new Option('älteres 30-m-Modell, weltweit', 'standard'), new Option('Mapterhorn, amtlich', 'mapterhorn'), ...usable.map((s) => new Option(`${s.name} (${meters(s.resolution)})`, `lokal:${s.id}`))];
  if (!opts.some((o) => o.value === p.dem)) opts.push(new Option('nicht erreichbare Datei', p.dem));
  sel.replaceChildren(...opts); sel.value = p.dem;
  $('#ownOff').hidden = !!own; $('#ownOn').hidden = !own;
  $('#ownList').replaceChildren(...(own ?? []).map((s) => {
    const usableOne = !!s.bbox, d = make('div', { className: 'own' }, make('span', { className: 'name', textContent: s.name, title: s.file }), make('span', { className: 'meta', textContent: usableOne ? `${meters(s.resolution)}, ${de(s.min!)} bis ${de(s.max!)} m Höhe${s.files > 1 ? `, ${s.files} Dateien` : ''}` : 'nicht nutzbar' }));
    if (usableOne) d.append(make('button', { type: 'button', textContent: 'Zeigen', ariaLabel: `${s.name} auf der Karte zeigen`, onclick: () => { tab('sources'); map.showLocal(s); } }));
    if (s.errors.length) d.append(make('p', { className: 'bad', textContent: s.errors.join(' ') }));
    return d;
  }));
  $('#legend').querySelectorAll('.unsure').forEach((e) => e.remove());
  if (usable.some((s) => s.uncertain)) $('#legend').append(...UNSURE.map(([, c, t]) => { const i = make('i'); i.style.background = c; return make('span', { className: 'unsure' }, i, new Text(t)); }));
  map.setLocal(usable, (s) => set({ dem: `lokal:${s.id}` }));
}
async function loadOwn() {
  own = await localSources();
  if (own) $('#ownFolder').textContent = own.length ? 'Dateien lassen sich auch direkt in den Datenordner des Servers kopieren.' : 'Noch keine Dateien. Du kannst sie auch direkt in den Datenordner des Servers kopieren.';
  drawDem(); sync(false);
}

let availKey = '', availTimer = 0;
/** Feine amtliche Quellen im Ausschnitt; null = noch unbekannt oder nicht erreichbar */
let avail: { s: MhSource; share: number }[] | null = null, availError = false;
/** Fragt die Quellen ab, sobald der Rahmen ruht. */
function demHint() {
  const key = [p.lat.toFixed(4), p.lon.toFixed(4), Math.round(p.groundWidth), p.shape, p.cols, p.rows, p.tileW, p.tileH, p.rotation].join();
  drawSources();
  if (key === availKey || !p.terrain) return;
  availKey = key; avail = null; availError = false; clearTimeout(availTimer); drawSources();
  availTimer = window.setTimeout(async () => {
    let r: typeof avail = null, bad = false;
    try { r = await mhInFrame(p); } catch { bad = true; }
    if (availKey !== key) return;
    avail = r; availError = bad; if (bad) availKey = '-';
    drawSources();
  }, 500);
}
const covers = (share: number) => (share < 0.99 ? `${Math.max(1, Math.round(share * 100))} % der Fläche` : 'ganzer Ausschnitt');
function drawSources() {
  const mine = (own ?? []).filter((s) => overlaps(p, s)), best = avail?.[0];
  // Kurzfassung in der Seitenleiste
  const names = [...mine.map((s) => `${s.name} (${meters(s.resolution)})`), ...(best ? [`amtliche Daten mit ${meters(best.s.resolution)}${best.share < 0.99 ? ` für ${covers(best.share)}` : ''}`] : [])];
  const picked = p.dem.startsWith('lokal:') ? (own ?? []).find((s) => `lokal:${s.id}` === p.dem) : undefined;
  $('#demHint').textContent = p.dem === 'standard' ? 'Weltweites Geländemodell, Details ab etwa 30 bis 60 m.'
    : p.dem.startsWith('lokal:') ? (picked && overlaps(p, picked) ? `Aus eigener Datei: ${picked.name} (${meters(picked.resolution)}). Außerhalb gilt das 30-m-Modell.` : 'Die gewählte Datei deckt diesen Ausschnitt nicht ab.')
    : names.length ? `Hier verfügbar: ${names.join(', ')}.` : avail ? 'Hier gibt es nur das weltweite 30-m-Modell Copernicus.' : availError ? 'Verfügbare Quellen ließen sich gerade nicht abfragen.' : '';
  if (view !== 'sources') return;
  if (!p.terrain) { $('#srcList').replaceChildren(make('p', { className: 'hint', textContent: 'Das Gelände ist ausgeschaltet. Schalte links „Höhenrelief“ ein, um eine Quelle zu wählen.' })); return; }
  const row = (value: string, name: string, detail: string, color = '') => {
    const dot = make('i'); if (color) dot.style.background = color;
    return make('label', { className: 'src' }, make('input', { type: 'radio', name: 'demPick', value, checked: p.dem === value, onchange: () => set({ dem: value }) }), dot, make('span', { className: 'name', textContent: name }), make('small', { textContent: detail }));
  };
  const color = (res: number) => CLASSES.find((c) => res <= c[0])?.[1] ?? '';
  const rows = [
    row('auto', 'Beste verfügbare', names.length ? 'nimmt automatisch die feinste Quelle' : 'hier das 30-m-Modell Copernicus'),
    ...mine.map((s) => row(`lokal:${s.id}`, s.name, `eigene Datei, ${meters(s.resolution)}${s.license ? `, ${s.license}` : ''}`, LOCAL)),
    ...(avail?.length ? [row('mapterhorn', 'Amtliche Daten', avail.slice(0, 3).map((q) => `${q.s.name.split(/, | \(| - /)[0]}, ${meters(q.s.resolution)}, ${covers(q.share)}`).join('; '), color(avail[0].s.resolution))] : []),
    row('standard', 'Älteres 30-m-Modell', 'weltweit, ohne Baumkronen und Dächer, im Hochgebirge ungenauer', '#fff'),
  ];
  if (!rows.some((r) => r.querySelector('input')!.checked)) rows.push(row(p.dem, picked?.name ?? (p.dem === 'mapterhorn' ? 'Amtliche Daten' : 'Eigene Datei'), !picked && p.dem === 'mapterhorn' && !avail ? 'wird geprüft' : 'gewählt, liegt aber nicht in diesem Ausschnitt'));
  const focus = document.activeElement instanceof HTMLInputElement && document.activeElement.name === 'demPick';
  $('#srcList').replaceChildren(...rows, ...(availError ? [make('p', { className: 'hint', textContent: 'Die Liste der amtlichen Quellen ist gerade nicht erreichbar.' })] : avail ? [] : [make('p', { className: 'hint', textContent: 'Amtliche Quellen werden gesucht' })]));
  if (focus) $<HTMLInputElement>('[name=demPick]:checked')?.focus();
}

async function addDem(files: File[]) {
  if (!own) { $<HTMLDetailsElement>('#own').open = true; return fail('Eigene Höhendaten brauchen den Layerland-Server. Die Anleitung steht in der README.'); }
  const label = $('#demDropText'), text = 'GeoTIFF, ASC, HGT oder ZIP hierher ziehen oder auswählen', errors: string[] = [];
  $<HTMLInputElement>('#demFile').disabled = true;
  for (const [i, f] of files.entries()) {
    try {
      await new Promise<void>((ok, no) => {
        const x = new XMLHttpRequest(); x.open('PUT', `${location.origin}/api/upload/${encodeURIComponent(f.name)}`);
        x.upload.onprogress = (e) => { label.textContent = `${f.name} (${i + 1}/${files.length}): ${Math.round((e.loaded / e.total) * 100)} %`; };
        x.onload = () => { let m = `HTTP ${x.status}`; try { m = JSON.parse(x.responseText).error ?? m; } catch { /* keine JSON-Antwort */ } if (x.status === 201) ok(); else no(new Error(m)); };
        x.onerror = () => no(new Error('Übertragung abgebrochen.')); x.send(f);
      });
    } catch (e) { errors.push(`${f.name}: ${(e as Error).message}`); }
  }
  label.textContent = text; $<HTMLInputElement>('#demFile').disabled = false;
  await loadOwn();
  if (errors.length) fail(errors.join(' '));
}

// --- Berechnung -----------------------------------------------------------
interface Job { w: Worker; busy: boolean }
type Job0 = Request extends infer R ? R extends { local: unknown } ? Omit<R, 'local'> : never : never;
let worker: Job | null = null;
function run(req: Job0, on: (m: Response) => void) {
  const w = (worker ??= { w: new ModelWorker(), busy: false });
  w.busy = true; $('#busy').hidden = false; $('#error').hidden = true; $('#busyText').textContent = 'Vorbereiten'; $<HTMLProgressElement>('#bar').value = 0;
  $<HTMLButtonElement>('#build').disabled = true; sync(false);
  w.w.onmessage = ({ data }: MessageEvent<Response>) => {
    if (data.type === 'progress') { $('#busyText').textContent = data.text; $<HTMLProgressElement>('#bar').value = data.fraction; return; }
    if (data.type === 'done' || data.type === 'error') idle();
    if (data.type === 'error') fail(data.message);
    on(data);
  };
  w.w.onerror = (e) => { stop(); fail(e.message || 'Die Berechnung ist abgestürzt. Vermutlich reicht der Speicher nicht aus.'); };
  w.w.postMessage({ ...req, local: { origin: location.origin, sources: own ?? [], server: !!own } });
}
function idle() { if (worker) worker.busy = false; $('#busy').hidden = true; $<HTMLButtonElement>('#build').disabled = false; sync(false); }
function stop() { worker?.w.terminate(); worker = null; idle(); }
function fail(m: string) { $('#error span').textContent = m; $('#error').hidden = false; }

function build() {
  if (!$<HTMLFormElement>('#settings').reportValidity()) return;
  const q = p;
  shown = ''; $('#export').hidden = true; $('#empty').hidden = true; tab('3d');
  try { preview ??= new Preview($('#view'), (name) => { $<HTMLSelectElement>('#tile').value = name; preview!.select(name); }); }
  catch { return fail('Die 3D-Vorschau braucht WebGL. Bitte Hardwarebeschleunigung im Browser aktivieren.'); }
  const names: string[] = []; // ohne leere Kacheln
  preview.reset(...outerSize(q), hasPlinth(q) && q.plinth === 'flush' ? q.plinthSide : undefined);
  run({ type: 'preview', p: q }, (m) => {
    if (m.type === 'preview-start') {
      const height = q.base + m.relief + plinthLift(q);
      $('#info').textContent = [q.terrain ? `Gelände ${de(Math.round(m.minElev) || 0)} bis ${de(m.maxElev)} m ü. M. ergibt ${de(m.relief, 1)} mm Relief, höchster Geländepunkt ${de(height, 1)} mm.` : `Ebene Grundplatte, ${de(q.base + plinthLift(q), 1)} mm.`, ...m.notes].join(' ');
    } else if (m.type === 'preview-tile') { names.push(m.tile.name); preview!.add(m.tile); }
    else if (m.type === 'done') {
      shown = geometryKey(q);
      if (m.notes?.length) $('#info').textContent += ' ' + m.notes.join(' ');
      $<HTMLSelectElement>('#tile').replaceChildren(...(names.length > 1 ? [new Option(`Alle ${names.length} Kacheln (ZIP)`, '')] : []), ...names.map((t) => new Option(`Kachel ${t}`, t)));
      $('#export').hidden = false; sync(false);
    }
  });
}
/** Sucht die Insel an der Kartenmitte und legt den Rahmen darum */
function fitIsland() {
  if (worker?.busy) return;
  run({ type: 'island', p }, (m) => {
    if (m.type !== 'island') return;
    if (!m.rings) return fail('Hier wurde keine Insel gefunden. Rahmen auf eine Insel schieben und noch einmal „Rahmen an Insel anpassen“ drücken, oder den Umriss selbst zeichnen.');
    map.showIsland(m.rings); set({ cut: 'island', ...fitTo(p, m.rings, 1.03 + (2 * p.cutMargin) / layout(p).width) }); toMap(); map.fit();
  });
}
function drawCut() {
  const start = () => { drawing = true; sync(false); toMap(); map.draw((ring) => { drawing = false; if (!ring) return sync(false); set({ cut: 'free', cutRing: ring, ...fitTo(p, [ring]) }); map.fit(); }); };
  if (drawing) return; start();
}
function chooseCut(cut: Cut) {
  if (drawing) map.stopDrawing();
  if (cut === 'free' && p.cutRing.length < 3) return drawCut();
  set({ cut }); if (cut === 'free') { set(fitTo(p, [p.cutRing])); map.fit(); }
  if (cut === 'island') fitIsland();
}
function download(format: Format) {
  run({ type: 'export', p, format, tile: $<HTMLSelectElement>('#tile').value || null }, (m) => {
    if (m.type !== 'done' || !m.blob) return;
    const a = make('a', { href: URL.createObjectURL(m.blob), download: m.name! });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  });
}
type View = 'map' | 'sources' | '3d';
function tab(v: View) {
  view = v;
  const three = v === '3d';
  $('#map').hidden = three; $('#view').hidden = !three; $('#srcPanel').hidden = v !== 'sources';
  $('#export').hidden = !three || !shown;
  for (const [id, w] of [['#tabMap', 'map'], ['#tabSrc', 'sources'], ['#tab3d', '3d']]) $(id).ariaSelected = String(v === w);
  if (three) return;
  map.map.invalidateSize(); map.showSources(v === 'sources'); drawSources(); if (v === 'sources') drawStereo();
}
/** Zurück zur Karte, die Quellenansicht bleibt dabei offen */
const toMap = () => tab(view === 'sources' ? 'sources' : 'map');

interface Hit { display_name: string; lat: string | number; lon: string | number }
async function geocode(q: string): Promise<Hit[]> {
  const get = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(String(r.status)); return r.json(); };
  // Nominatim lehnt Seiten ohne Referer ab, also auch per Doppelklick geöffnete Dateien. Dafür springt Photon ein.
  if (location.protocol !== 'file:') {
    try { return await get(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=de&q=${encodeURIComponent(q)}`); } catch { /* weiter mit Photon */ }
  }
  const j = await get(`https://photon.komoot.io/api/?limit=5&lang=de&q=${encodeURIComponent(q)}`) as { features: { geometry: { coordinates: [number, number] }; properties: Record<string, string> }[] };
  return j.features.map(({ geometry: { coordinates: [lon, lat] }, properties: o }) => ({ lat, lon, display_name: [...new Set([o.name, o.city, o.county, o.state, o.country].filter(Boolean))].join(', ') }));
}

async function search() {
  const q = $<HTMLInputElement>('#q').value.trim(), box = $('#results');
  if (!q) return;
  const jump = (lat: number, lon: number, name = '') => {
    box.hidden = true;
    // Gefundener Ort wird Projekttitel, solange dort nichts Eigenes steht
    set({ lat, lon, ...((!p.plinthTitle || p.titlePlace) && name && { plinthTitle: name, titlePlace: { name, lat, lon } }) });
    toMap(); map.fit(); if (cutOf(p) === 'island') fitIsland(); };
  const c = q.match(COORDS);
  if (c && Math.abs(+c[1]) < 85 && Math.abs(+c[2]) <= 180) return jump(+c[1], +c[2]);
  box.hidden = false; box.replaceChildren(make('p', { textContent: 'Suche läuft' }));
  try {
    const hits = await geocode(q);
    box.replaceChildren(...(hits.length ? hits.map((h) => make('li', {}, make('button', { type: 'button', textContent: h.display_name, onclick: () => jump(+h.lat, +h.lon, h.display_name.split(',')[0].trim()) }))) : [make('p', { textContent: 'Nichts gefunden. Andere Schreibweise oder Koordinaten versuchen.' })]));
  } catch { box.replaceChildren(make('p', { textContent: 'Ortssuche nicht erreichbar. Karte verschieben oder Koordinaten eingeben.' })); }
}

// --- Ereignisse -----------------------------------------------------------
$('#settings').addEventListener('submit', (e) => e.preventDefault());
for (const el of $$<HTMLInputElement>('[data-key]')) {
  const key = el.dataset.key!;
  el.addEventListener(el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input', () => {
    if (el.type === 'checkbox') return set({ [key]: el.checked });
    if (key === 'monoColor') { set({ monoColor: el.value }); return preview?.setColor('model', el.value); }
    if (el.type === 'color') { set({ [key]: el.value }); return preview?.setColor(key === 'plinthColor' ? 'plinth' : key, el.value); }
    // Rand und Seitenwand brauchen verschiedene Grundwerte
    if (key === 'plinth') return set(el.value === 'rim' ? { plinth: 'rim', plinthHeight: 5, plinthStyle: 'raised', plinthColor: PLINTH.plinthColor } : el.value === 'flush' ? { plinth: 'flush', plinthHeight: 14, plinthStyle: 'engraved', plinthColor: p.baseColor } : { plinth: 'none' });
    if ((el.tagName === 'SELECT' || el.type === 'text') && typeof p[key as keyof Params] === 'string') return set({ [key]: el.value });
    const v = parseFloat(el.value);
    if (Number.isFinite(v) && el.checkValidity()) set({ [key]: v * Number(el.dataset.scale ?? 1) });
  });
  el.addEventListener('blur', () => sync(false));
}
$$<HTMLInputElement>('[name=shape]').forEach((r) => r.addEventListener('change', () => set({ shape: r.value as Shape })));
// Eingesetzte Touren stehen als dünne Wand auf dem Druckbett und brauchen mehr Breite
$$<HTMLInputElement>('[name=mono]').forEach((r) => r.addEventListener('change', () => set(r.value === '1' ? { mono: true, tourWidth: Math.max(1.6, p.tourWidth) } : { mono: false })));
$$<HTMLInputElement>('[name=cut]').forEach((r) => r.addEventListener('change', () => chooseCut(r.value as Cut)));
$('#cutFit').onclick = fitIsland; $('#cutDraw').onclick = drawCut;
$('#demo').onclick = () => void addGpx([new File([demoGpx], 'Mirador Base Torres.gpx')]);
$$('[data-preset]').forEach((b) => b.addEventListener('click', () => { 
  // Der gewählte Ort bleibt; nur Stil und Größe wechseln.
  const make = { city: cityPreset, overview: overviewPreset, mountain: mountainPreset }[b.dataset.preset as 'city']!;
  set({ ...make(), lat: p.lat, lon: p.lon, source: p.source, tours: p.tours, markers: p.markers, tourWidth: p.tourWidth, tourRelief: p.tourRelief, tourFit: p.tourFit, mono: p.mono, monoColor: p.monoColor, dem: p.dem, nozzle: p.nozzle, fine: p.fine, roofs: p.roofs, lod2: p.lod2, landmarks: p.landmarks, bridges: p.bridges, treeSource: p.treeSource, cut: p.cut, cutRing: p.cutRing, cutOne: p.cutOne, cutMargin: p.cutMargin,
    // Ein Umriss hat seinen Platz im Rahmen; den behält er auch in einem anderen Stil
    ...((p.cut === 'island' || p.cut === 'free') && { groundWidth: p.groundWidth, shape: p.shape, cols: p.cols, rows: p.rows, tileW: p.tileW, tileH: p.tileH }), ...Object.fromEntries(Object.entries(p).filter(([k]) => k.startsWith('plinth'))) }, true); toMap(); map.fit(); }));
$$('[data-format]').forEach((b) => b.addEventListener('click', () => download(b.dataset.format as Format)));
$('#markHouse').onclick = () => addMarker('house'); $('#markSymbol').onclick = () => addMarker('symbol');
$('#here').onclick = () => { const c = map.map.getCenter(); toMap(); set({ lat: c.lat, lon: c.lng }); };
$('#go').onclick = search;
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); void search(); } });
$('#build').onclick = build;
$('#cancel').onclick = stop;
$('#error button').onclick = () => { $('#error').hidden = true; };
$('#tabMap').onclick = () => tab('map');
$('#tabSrc').onclick = () => tab('sources');
$('#tab3d').onclick = () => tab('3d');
$('#tile').onchange = () => preview?.select($<HTMLSelectElement>('#tile').value);
$<HTMLInputElement>('#gpx').onchange = (e) => { const i = e.target as HTMLInputElement; void addGpx([...i.files!]); i.value = ''; };
addEventListener('dragover', (e) => { e.preventDefault(); $('#drop').classList.add('over'); });
addEventListener('dragleave', () => $('#drop').classList.remove('over'));
addEventListener('drop', (e) => { e.preventDefault(); $('#drop').classList.remove('over'); const f = [...(e.dataTransfer?.files ?? [])], dem = f.filter((q) => DEM_FILE.test(q.name)), rest = f.filter((q) => TOUR_FILE.test(q.name)); if (rest.length) void addGpx(rest); if (f.length > dem.length + rest.length) fail('Diesen Dateityp kennt das Tool nicht. Touren: GPX, KML, TCX, GeoJSON. Höhendaten: GeoTIFF, ASC, HGT, ZIP.'); if (dem.length) void addDem(dem); });

$('#sources').onclick = () => tab('sources');
$('#legend').replaceChildren(...[...CLASSES.map(([, c, t]) => [c, t]), [LOCAL, 'eigene Datei']].map(([c, t]) => { const i = make('i'); i.style.background = c; return make('span', {}, i, new Text(t)); }));
$('#ownScan').onclick = () => void loadOwn();
$<HTMLInputElement>('#demFile').onchange = (e) => { const i = e.target as HTMLInputElement, f = [...i.files!]; i.value = ''; if (f.length) void addDem(f); };
// --- Stereomessung ----------------------------------------------------------
let stereo: StereoState | null = null, stereoNote = '', stereoFor = '', stereoTimer = 0;
const stereoKey = () => [p.lat.toFixed(3), p.lon.toFixed(3), stereoKm(p)].join();
const STEREO_INTRO = 'Für steile Berge ohne feine Daten. Die Messung läuft auf dem Layerland-Server, das Ergebnis erscheint oben als eigene Quelle.';
function drawStereo() {
  const job = stereo?.job, on = job?.state === 'running', here = stereoFor === stereoKey();
  $('#stereoText').textContent = on ? `${job!.name}: ${job!.text}` : here && stereoNote ? stereoNote : STEREO_INTRO;
  $('#stereoBar').hidden = !on; if (on) $<HTMLProgressElement>('#stereoBar').value = job!.progress;
  $('#stereo').hidden = on || (here && !!stereoNote); $('#stereoStop').hidden = !on;
  $('#stereoGo').hidden = $('#stereoNameRow').hidden = on || !here || !stereoOk || !stereo?.ready;
}
let stereoOk = false;
/** Vorschlag für den Namen einer Messung: Ort in der Mitte des Ausschnitts samt Koordinaten, unabhängig vom Sockeltitel */
async function placeName(lat: number, lon: number): Promise<string> {
  const at = `${de(lat, 3)} ${de(lon, 3)}`;
  try {
    const nominatim = location.protocol !== 'file:', r = await fetch(nominatim ? `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=13&accept-language=de&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}` : `https://photon.komoot.io/reverse?lang=de&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`), j = await r.json();
    const name = nominatim ? j.name || j.display_name?.split(',')[0] : j.features?.[0]?.properties?.name; return name ? `${name} ${at}` : `Messung ${at}`;
  } catch { return `Messung ${at}`; }
}
function note(text: string, ok = false) { stereoFor = stereoKey(); stereoNote = text; stereoOk = ok; drawStereo(); }
/** Fragt den Server, solange eine Messung läuft; auch nach dem Neuladen der Seite. */
async function pollStereo() {
  clearTimeout(stereoTimer);
  const before = stereo?.job?.state;
  try { stereo = await stereoState(); } catch { if (before === 'running') stereoTimer = window.setTimeout(pollStereo, 4000); return; }
  const job = stereo?.job;
  if (job?.state === 'running') stereoTimer = window.setTimeout(pollStereo, 1500);
  else if (stereo && stereo.ready === null) stereoTimer = window.setTimeout(pollStereo, 3000);
  if (job && before === 'running' && job.state !== 'running') {
    if (job.state === 'done') {
      await loadOwn();
      const s = own?.find((q) => q.name === `${job.name} (Stereo)`);
      if (s) set({ dem: `lokal:${s.id}` });
      note(`„${job.name}“ ist fertig gemessen${s ? ' und als Quelle ausgewählt' : ''}. An senkrechten Wänden und dünnen Nadeln bleibt die Messung ungenau.`);
    } else note(job.text);
  }
  drawStereo();
}
$('#stereo').onclick = async () => {
  const b = $<HTMLButtonElement>('#stereo'), key = stereoKey(), km = stereoKm(p);
  if (km > 14) return note('Der Ausschnitt ist zu groß. Messen geht bis 14 km Breite.');
  b.disabled = true; $('#stereoText').textContent = 'Satellitenbilder werden gesucht';
  try {
    const [r, name] = await Promise.all([stereoCheck(p), placeName(p.lat, p.lon)]); if (key !== stereoKey()) return;
    $<HTMLInputElement>('#stereoName').value = name;
    if (r.ok !== 'nein') void pollStereo();
    note(`${r.text} ${r.ok === 'nein' ? '' : !stereo ? 'Zum Messen muss das Tool über den Layerland-Server laufen.' : stereo.ready === false ? 'Auf dem Server fehlt noch die Messsoftware: das Installationsskript dort einmal ausführen.' : 'Die Messung dauert einige Minuten, auf dem Raspberry Pi deutlich länger. Du kannst solange weiterarbeiten.'}`.trim(), r.ok !== 'nein');
  } catch { note('Das Verzeichnis der Satellitenbilder ist gerade nicht erreichbar.'); stereoNote = $('#stereoText').textContent!; $('#stereo').hidden = false; } finally { b.disabled = false; }
};
$('#stereoGo').onclick = async () => {
  $<HTMLButtonElement>('#stereoGo').disabled = true;
  try { stereo = await stereoState('PUT', { name: $<HTMLInputElement>('#stereoName').value.trim() || `Messung ${de(p.lat, 3)} ${de(p.lon, 3)}`, lat: p.lat, lon: p.lon, km: stereoKm(p) }); drawStereo(); stereoTimer = window.setTimeout(pollStereo, 800); }
  catch (e) { note((e as Error).message); } finally { $<HTMLButtonElement>('#stereoGo').disabled = false; }
};
$('#stereoStop').onclick = async () => { try { await stereoState('DELETE'); } catch { /* der nächste Abruf zeigt den Stand */ } void pollStereo(); };

drawDem();
sync(true);
map.fit();
void loadOwn().then(() => { if (own) void pollStereo(); });
