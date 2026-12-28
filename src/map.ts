import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Frame, bboxOf, grow, latOf, layout, lonOf, mercX, mercY, simplify, stretch, type Pt, type Side } from './geo';
import { cutOf, ovalRing } from './cut';
import { symbolRings, type Marker } from './markers';
import type { Params } from './params';
import { coverageTile, FINE, mhSources, type LocalSource } from './dem';

/** Farben der Höhenquellen nach Auflösung in Metern */
export const CLASSES: [number, string, string][] = [[2, '#0b6e4f', 'bis 2 m'], [5, '#4fa36c', 'bis 5 m'], [FINE, '#b5cf6b', 'bis 15 m']];
export const LOCAL = '#e07b00';
/** Unterschied zweier Teilmessungen ab so vielen Metern */
export const UNSURE: [number, string, string][] = [[15, '#c4001d', 'Messung unsicher (über 15 m)'], [5, '#f2a100', 'Messung ungenau (5 bis 15 m)']];
const Coverage = L.GridLayer.extend({
  createTile(this: L.GridLayer, c: L.Coords, done: L.DoneCallback) {
    const size = 256, dpr = Math.min(2, window.devicePixelRatio || 1), e = document.createElement('canvas'), g = e.getContext('2d')!;
    e.width = e.height = size * dpr; g.scale(dpr, dpr);
    const n = 2 ** c.z, up = Math.max(0, c.z - 14), k = 2 ** up, x = ((c.x % n) + n) % n;
    if (c.y < 0 || c.y >= n) { setTimeout(() => done(undefined, e)); return e; }
    Promise.all([mhSources(), coverageTile(c.z - up, x >> up, c.y >> up)]).then(([meta, t]) => {
      const layer = t?.layers.coverage;
      if (layer) {
        const s = (size * k) / layer.extent, ox = (x % k) * size, oy = (c.y % k) * size, by = new Map<number, Path2D>();
        for (let i = 0; i < layer.length; i++) {
          const f = layer.feature(i), res = meta.get(String(f.properties.source))?.resolution ?? 99, cls = CLASSES.findIndex((q) => res <= q[0]);
          if (cls < 0) continue;
          const path = by.get(cls) ?? by.set(cls, new Path2D()).get(cls)!, one = new Path2D();
          for (const r of f.loadGeometry()) { r.forEach((q, j) => one[j ? 'lineTo' : 'moveTo'](q.x * s - ox, q.y * s - oy)); one.closePath(); }
          path.addPath(one);
        }
        // Feinere Klassen ersetzen gröbere, statt sich mit ihnen zu mischen
        for (let cls = CLASSES.length - 1; cls >= 0; cls--) { const q = by.get(cls); if (q) { g.globalCompositeOperation = 'destination-out'; g.fillStyle = '#000'; g.fill(q); g.globalCompositeOperation = 'source-over'; g.fillStyle = CLASSES[cls][1]; g.fill(q); } }
      }
      done(undefined, e);
    }, (x) => done(x as Error, e));
    return e;
  },
}) as unknown as new (o: L.GridLayerOptions) => L.GridLayer;

const ACCENT = '#b8225c';
const icon = (cls: string, title: string) => L.divIcon({ className: '', html: `<div class="handle ${cls}" title="${title}"></div>`, iconSize: [28, 28], iconAnchor: [14, 14] });

const SIDES: Record<Side, [string, string]> = { n: ['Reihe oben', '0 -1'], s: ['Reihe unten', '0 1'], w: ['Spalte links', '-1 0'], e: ['Spalte rechts', '1 0'] };

const flag = (m: Marker) => {
  const r = m.kind === 'house' ? symbolRings('home', 20) : symbolRings(m.symbol, 24), b = bboxOf(r.flat()), w = b.x1 - b.x0 + 4, h = b.y1 - b.y0 + 4, color = /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : ACCENT;
  const d = r.map((q) => `M${q.map(([x, y]) => `${(x - b.x0 + 2).toFixed(1)} ${(b.y1 - y + 2).toFixed(1)}`).join('L')}Z`).join('');
  return L.divIcon({ className: 'mark-icon', html: `<svg width="${w}" height="${h}"><path d="${d}" fill="${color}" fill-rule="evenodd" stroke="#fff" stroke-width="2" paint-order="stroke"/></svg>`, iconSize: [w, h], iconAnchor: [2 - b.x0, b.y1 + 2] });
};

export class MapView {
  readonly map: L.Map;
  private frame = L.featureGroup();
  private tours = L.featureGroup();
  /** Umriss des Zuschnitts */
  private cut = L.featureGroup();
  /** gefundene Insel, nur zur Ansicht */
  private island: Pt[][] = [];
  private center: L.Marker;
  private corner: L.Marker;
  private turn: L.Marker;
  private stem = L.polyline([], { color: ACCENT, weight: 2, interactive: false });
  private sides = new Map<Side, { m: L.Marker; plus: HTMLButtonElement; minus: HTMLButtonElement }>();
  private edges = new Map<Side, L.Marker>();
  private p!: Params;
  private coverage = L.layerGroup();
  private outlines = L.featureGroup();
  private marks: { m: L.Marker; look: string }[] = [];
  private picking: ((at?: { lat: number; lon: number }) => void) | null = null;

  constructor(el: HTMLElement, private onChange: (c: Partial<Params>) => void) {
    this.map = L.map(el, { zoomControl: false, worldCopyJump: false });
    L.control.zoom({ position: 'topright', zoomInTitle: 'Vergrößern', zoomOutTitle: 'Verkleinern' }).addTo(this.map);
    const attr = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende, <a href="https://overturemaps.org">Overture</a>';
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: attr });
    const topo = L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, attribution: `${attr}, SRTM | &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)` });
    // Als lokale Datei geöffnet sendet der Browser keinen Referer; die OSM-Kachelserver lehnen das ab.
    (location.protocol === 'file:' ? topo : osm).addTo(this.map);
    L.control.layers({ Straßenkarte: osm, 'Topografische Karte': topo }, undefined, { position: 'topright' }).addTo(this.map);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(this.map);
    // Muss vor den Gruppen dran sein: Die erste Linie meldet Leaflets Zeichenebene an, und die Gruppen brauchen sie beim Laden.
    this.stem.addTo(this.map);
    this.tours.addTo(this.map); this.frame.addTo(this.map); this.cut.addTo(this.map);
    this.center = L.marker([0, 0], { draggable: true, icon: icon('move', 'Ausschnitt verschieben'), zIndexOffset: 1000, alt: 'Ausschnitt verschieben' }).addTo(this.map);
    this.corner = L.marker([0, 0], { draggable: true, icon: icon('size', 'Größe ändern'), zIndexOffset: 1000, alt: 'Größe des Ausschnitts ändern' }).addTo(this.map);
    this.center.on('drag', () => { const c = this.center.getLatLng(); this.onChange({ lat: c.lat, lon: c.lng }); });
    this.corner.on('drag', () => {
      const c = this.corner.getLatLng(), lay = layout(this.p), [x, y] = new Frame(this.p).toModel(c.lng, c.lat);
      const f = Math.hypot(x, y) / Math.hypot(lay.width / 2, lay.height / 2);
      this.onChange({ groundWidth: Math.max(200, Math.min(400000, this.p.groundWidth * f)) });
    });
    this.corner.on('dragend', () => this.update(this.p));
    this.turn = L.marker([0, 0], { draggable: true, icon: icon('turn', 'Ausschnitt drehen (mit Umschalttaste in 15°-Schritten)'), zIndexOffset: 1100, alt: 'Ausschnitt drehen' }).addTo(this.map);
    this.turn.bindTooltip('', { direction: 'top', offset: [0, -14], className: 'turn-label' });
    this.turn.on('drag', (e) => {
      const o = this.map.latLngToLayerPoint([this.p.lat, this.p.lon]), q = this.map.latLngToLayerPoint(this.turn.getLatLng()), a = (Math.atan2(q.x - o.x, o.y - q.y) * 180) / Math.PI;
      const step = ((e as unknown as { originalEvent?: MouseEvent }).originalEvent)?.shiftKey ? 15 : 1, s = Math.round(a / step) * step, right = Math.round(a / 90) * 90;
      // rastet an den Himmelsrichtungen leicht ein
      const rotation = Math.abs(a - right) < 2.5 ? right : s;
      this.onChange({ rotation: rotation === -180 ? 180 : rotation });
      this.turn.setTooltipContent(`${rotation === -180 ? 180 : rotation}°`).openTooltip();
    });
    // Leaflet beginnt mit gedrückter Umschalttaste kein Ziehen, sondern einen Zoomrahmen; hier soll sie nur die Schrittweite ändern
    const shiftDown = (e: MouseEvent) => {
      if (!e.shiftKey) return;
      e.stopImmediatePropagation(); e.preventDefault();
      e.target!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: e.button, clientX: e.clientX, clientY: e.clientY, view: window }));
    };
    this.map.whenReady(() => this.turn.getElement()?.addEventListener('mousedown', shiftDown, true));
    this.turn.on('dragend', () => { this.turn.closeTooltip(); this.update(this.p); });
    for (const side of Object.keys(SIDES) as Side[]) {
      const box = document.createElement('div'), button = (by: 1 | -1) => {
        const b = document.createElement('button'), [what] = SIDES[side]; b.type = 'button'; b.textContent = by > 0 ? '+' : '−';
        b.title = by > 0 ? `${what} hinzufügen, der Ausschnitt wächst` : `${what} entfernen`; b.setAttribute('aria-label', b.title);
        b.onclick = () => { const c = grow(this.p, side, by); if (c) { this.onChange(c); this.reveal(); } }; box.append(b); return b;
      };
      box.className = `grow ${side}`; const minus = button(-1), plus = button(1);
      L.DomEvent.disableClickPropagation(box); L.DomEvent.disableScrollPropagation(box);
      const m = L.marker([0, 0], { icon: L.divIcon({ className: 'grow-icon', html: box, iconSize: [52, 26], iconAnchor: [26, 13] }), keyboard: false, interactive: false, zIndexOffset: 900 }).addTo(this.map);
      this.sides.set(side, { m, plus, minus });
    }
    for (const side of Object.keys(SIDES) as Side[]) {
      const across = side === 'e' || side === 'w', name = across ? 'Breite der Kacheln ändern' : 'Länge der Kacheln ändern';
      const m = L.marker([0, 0], { draggable: true, icon: icon(`edge ${across ? 'v' : 'h'}`, name), zIndexOffset: 950, alt: name }).addTo(this.map);
      m.bindTooltip('', { direction: 'top', offset: [0, -14], className: 'turn-label' });
      m.on('drag', () => {
        const c = m.getLatLng(), lay = layout(this.p), [x, y] = new Frame(this.p).toModel(c.lng, c.lat), far = across ? (side === 'e' ? x : -x) + lay.width / 2 : (side === 'n' ? y : -y) + lay.height / 2;
        const n = stretch(this.p, side, far / (across ? this.p.cols : this.p.rows)); if (n) this.onChange(n);
        const cm = (v: number) => (v / 10).toLocaleString('de-DE', { maximumFractionDigits: 1 });
        m.setTooltipContent(`Kachel ${cm(this.p.tileW)} × ${cm(this.p.tileH)} cm`).openTooltip();
      });
      m.on('dragend', () => { m.closeTooltip(); this.update(this.p); this.reveal(); });
      this.edges.set(side, m);
    }
    // Abstände der Griffe gelten in Bildpunkten, also nach jedem Zoomen neu setzen
    this.map.on('zoomend viewreset resize', () => this.handles());
    this.frame.on('mousedown', (e) => {
      L.DomEvent.stop((e as L.LeafletMouseEvent).originalEvent);
      const start = (e as L.LeafletMouseEvent).latlng, from = { lat: this.p.lat, lon: this.p.lon };
      const move = (m: L.LeafletMouseEvent) => this.onChange({ lat: from.lat + m.latlng.lat - start.lat, lon: from.lon + m.latlng.lng - start.lng });
      this.map.dragging.disable(); this.map.on('mousemove', move);
      const up = () => { this.map.off('mousemove', move); this.map.dragging.enable(); };
      document.addEventListener('mouseup', up, { once: true });
    });
  }
  /** Der nächste Klick auf die Karte liefert die Stelle, Esc oder ein zweiter Aufruf bricht ab */
  pick(done: (at?: { lat: number; lon: number }) => void) {
    this.picking?.();
    const box = this.map.getContainer();
    const end = (at?: { lat: number; lon: number }) => { this.picking = null; box.classList.remove('picking'); for (const t of ['mousedown', 'pointerdown', 'touchstart'] as const) box.removeEventListener(t, hold, true); box.removeEventListener('click', click, true); removeEventListener('keydown', key); done(at); };
    const hold = (e: Event) => { if (!(e.target as Element).closest('.leaflet-control')) e.stopPropagation(); }; // Rahmen und Griffe sollen den Klick nicht abfangen
    const click = (e: MouseEvent) => { if ((e.target as Element).closest('.leaflet-control')) return; e.stopPropagation(); e.preventDefault(); const c = this.map.mouseEventToLatLng(e); end({ lat: c.lat, lon: c.lng }); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(); };
    this.picking = end; box.classList.add('picking'); for (const t of ['mousedown', 'pointerdown', 'touchstart'] as const) box.addEventListener(t, hold, true); box.addEventListener('click', click, true); addEventListener('keydown', key);
  }
  stopDrawing() { this.picking?.(); }
  showIsland(rings: Pt[][]) { this.island = rings; this.update(this.p); }
  /**
   * Umriss zeichnen: mit gedrückter Taste (oder dem Finger) umfahren oder Ecken einzeln anklicken.
   * Doppelklick, Eingabetaste oder ein Klick auf den Anfang schließt, Esc bricht ab.
   */
  draw(done: (ring?: [number, number][]) => void) {
    this.picking?.();
    const box = this.map.getContainer(), pts: L.LatLng[] = [], line = L.polyline([], { color: ACCENT, weight: 3, interactive: false }).addTo(this.map), start = L.circleMarker([0, 0], { radius: 6, color: '#fff', weight: 2, fillColor: ACCENT, fillOpacity: 1, interactive: false });
    let held = false, dragged = false, from = L.point(0, 0), last = L.point(0, 0), lastDown = 0;
    const px = (e: MouseEvent) => this.map.mouseEventToContainerPoint(e), control = (e: Event) => !!(e.target as Element).closest('.leaflet-control');
    const zoom = this.map.doubleClickZoom.enabled(); this.map.doubleClickZoom.disable(); this.map.dragging.disable();
    const touch = box.style.touchAction; box.style.touchAction = 'none';
    const on = { pointerdown: (e: PointerEvent) => {
      if (control(e) || e.button) return; e.stopPropagation(); e.preventDefault(); held = true; dragged = false; from = last = px(e);
      if (pts.length > 2 && (px(e).distanceTo(this.map.latLngToContainerPoint(pts[0])) < 12 || e.timeStamp - lastDown < 350)) return end(true);
      lastDown = e.timeStamp; pts.push(this.map.containerPointToLatLng(from)); if (pts.length === 1) start.setLatLng(pts[0]).addTo(this.map); line.setLatLngs(pts);
    }, pointermove: (e: PointerEvent) => {
      if (control(e)) return; const q = px(e);
      if (!held) { if (pts.length) line.setLatLngs([...pts, this.map.containerPointToLatLng(q)]); return; }
      e.stopPropagation(); if (!dragged && q.distanceTo(from) < 6) return; dragged = true;
      if (q.distanceTo(last) >= 3) { last = q; pts.push(this.map.containerPointToLatLng(q)); line.setLatLngs(pts); }
    }, pointerup: (e: PointerEvent) => { if (!held) return; e.stopPropagation(); held = false; if (dragged && pts.length > 12) end(true); } };
    const swallow = (e: Event) => { if (!control(e)) { e.stopPropagation(); e.preventDefault(); } };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') end(false); else if (e.key === 'Enter' && pts.length > 2) { e.preventDefault(); end(true); } };
    const end = (ok: boolean) => {
      this.picking = null; box.classList.remove('picking'); box.style.touchAction = touch; line.remove(); start.remove(); if (zoom) this.map.doubleClickZoom.enable(); this.map.dragging.enable();
      for (const [t, f] of Object.entries(on)) removeEventListener.call(t === 'pointerdown' ? box : window, t, f as EventListener, true);
      removeEventListener('keydown', key, true); setTimeout(() => { for (const t of ['mousedown', 'click', 'dblclick', 'touchstart']) box.removeEventListener(t, swallow, true); }, 400);
      const flat = pts.map((q): Pt => [q.lng, q.lat]), tol = flat.length > 2 ? (this.map.containerPointToLatLng([1.5, 0]).lng - this.map.containerPointToLatLng([0, 0]).lng) : 0, ring = simplify([...flat, ...flat.slice(0, 1)], tol).slice(0, -1);
      done(ok && ring.length > 2 ? ring.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)]) : undefined);
    };
    this.picking = () => end(false); box.classList.add('picking');
    for (const [t, f] of Object.entries(on)) addEventListener.call(t === 'pointerdown' ? box : window, t, f as EventListener, true);
    for (const t of ['mousedown', 'click', 'dblclick', 'touchstart']) box.addEventListener(t, swallow, true);
    addEventListener('keydown', key, true);
  }
  private drawMarks(p: Params) {
    while (this.marks.length > p.markers.length) this.marks.pop()!.m.remove();
    p.markers.forEach((k, i) => {
      const look = [k.kind, k.symbol, k.color, k.name, k.on].join(); let e = this.marks[i];
      if (!e) {
        const m = L.marker([k.lat, k.lon], { draggable: true, zIndexOffset: 1050 }).addTo(this.map);
        m.on('drag', () => { const c = m.getLatLng(); this.onChange({ markers: this.p.markers.map((q, j) => (j === i ? { ...q, lat: c.lat, lon: c.lng } : q)) }); });
        e = this.marks[i] = { m, look: '' };
      }
      if (e.look !== look) { e.m.setIcon(flag(k)).setOpacity(k.on ? 1 : 0.4).unbindTooltip(); const t = document.createElement('span'); t.textContent = k.name; e.m.bindTooltip(t, { direction: 'top', offset: [0, -14] }); e.look = look; }
      e.m.setLatLng([k.lat, k.lon]);
    });
  }
  /** Unsichere Stellen einer Stereomessung als Farbflächen */
  private async unsure(s: LocalSource) {
    const [w, so, e, n] = s.bbox!, x0 = mercX(w), x1 = mercX(e), y0 = mercY(so), y1 = mercY(n), f = 900 / Math.max(x1 - x0, y1 - y0), W = Math.max(1, Math.round((x1 - x0) * f)), H = Math.max(1, Math.round((y1 - y0) * f));
    const r = await fetch(`${location.origin}/api/unsicher/${s.id}?x0=${x0}&y0=${y0}&x1=${x1}&y1=${y1}&w=${W}&h=${H}`); if (!r.ok) return;
    const v = new Float32Array(await r.arrayBuffer()), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d')!, img = g.createImageData(W, H);
    v.forEach((q, i) => { const u = UNSURE.find((k) => q >= k[0]); if (u) { const n = parseInt(u[1].slice(1), 16); img.data.set([n >> 16, (n >> 8) & 255, n & 255, 215], i * 4); } });
    g.putImageData(img, 0, 0); L.imageOverlay(c.toDataURL(), [[latOf(y0), lonOf(x0)], [latOf(y1), lonOf(x1)]], { interactive: false }).addTo(this.outlines);
  }
  get sourcesShown() { return this.map.hasLayer(this.coverage); }
  /** Höhenquellen als farbige Flächen ein- oder ausblenden */
  showSources(on: boolean) {
    if (!this.coverage.getLayers().length) {
      this.coverage.addLayer(new Coverage({ opacity: 0.55, attribution: 'Höhen: <a href="https://mapterhorn.com/attribution">Mapterhorn</a>' })).addLayer(this.outlines);
    }
    if (on === this.sourcesShown) return;
    if (on) {
      // Beim Öffnen weit genug herauszoomen, dass man die Umgebung sieht; beim Schließen zurück
      this.coverage.addTo(this.map); this.halt();
      this.map.setView([this.p.lat, this.p.lon], Math.min(this.map.getZoom(), 8), { animate: false });
    } else { this.coverage.remove(); this.fit(); }
  }
  setLocal(list: LocalSource[], use: (s: LocalSource) => void) {
    this.outlines.clearLayers();
    for (const s of list) if (s.uncertain && s.bbox) void this.unsure(s).catch((e) => console.warn('Unsichere Stellen', e));
    for (const s of list) for (const r of s.rings ?? []) L.polygon(r.map(([x, y]) => [y, x] as [number, number]), { color: LOCAL, weight: 2, fillOpacity: 0.12 }).bindTooltip(() => { const d = document.createElement('span'); d.textContent = `${s.name}, ${(s.resolution ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 1 })} m`; return d; }).on('click', () => use(s)).addTo(this.outlines);
  }
  showLocal(s: LocalSource) { this.halt(); if (s.bbox) this.map.fitBounds([[s.bbox[1], s.bbox[0]], [s.bbox[3], s.bbox[2]]], { padding: [40, 40], animate: false }); }
  update(p: Params) {
    this.p = p;
    const F = new Frame(p), lay = layout(p), ll = ([x, y]: Pt): [number, number] => { const [lon, lat] = F.toLonLat(x, y); return [lat, lon]; };
    const cut = cutOf(p); this.frame.clearLayers(); this.cut.clearLayers();
    const shape = cut === 'oval' ? [ovalRing(lay.width / 2, lay.height / 2, 120).map(ll)] : (cut === 'free' ? [p.cutRing as Pt[]] : cut === 'island' ? this.island : []).map((r) => r.map(([x, y]): [number, number] => [y, x]));
    if (shape.length) L.polygon(shape, { color: ACCENT, weight: 3, fillColor: ACCENT, fillOpacity: 0.16, interactive: false }).addTo(this.cut);
    for (const t of lay.tiles) {
      const g = L.polygon(t.poly.map(ll), { color: ACCENT, weight: 2, fillColor: ACCENT, fillOpacity: cut === 'none' ? 0.08 : 0.02, ...(cut !== 'none' && { dashArray: '5 5', opacity: 0.6 }), className: 'frame' }).addTo(this.frame);
      if (lay.tiles.length > 1) g.bindTooltip(t.name, { permanent: lay.tiles.length <= 30, direction: 'center', className: 'tile-label' });
    }
    this.center.setLatLng([p.lat, p.lon]);
    this.corner.setLatLng(ll([lay.width / 2, -lay.height / 2]));
    this.handles(); this.drawMarks(p);
    this.tours.clearLayers();
    for (const t of p.tours) if (t.on) for (const s of t.segments) L.polyline(s.map(([x, y]) => [y, x] as [number, number]), { color: t.color, weight: 4, interactive: false }).addTo(this.tours);
  }
  /** Setzt Drehgriff und Seitenknöpfe mit festem Abstand neben den Rahmen */
  private handles() {
    if (!this.p || !(this.map as unknown as { _loaded?: boolean })._loaded) return;
    const F = new Frame(this.p), lay = layout(this.p), px = (x: number, y: number) => { const [lon, lat] = F.toLonLat(x, y); return this.map.latLngToLayerPoint([lat, lon]); };
    const o = px(0, 0), out = (x: number, y: number, by: number) => { const q = px(x, y), d = q.distanceTo(o) || 1; return this.map.layerPointToLatLng(L.point(q.x + ((q.x - o.x) / d) * by, q.y + ((q.y - o.y) / d) * by)); };
    const w = lay.width / 2, h = lay.height / 2, round = this.p.shape === 'circle', grip = out(0, h, round ? 34 : 72);
    this.turn.setLatLng(grip); this.stem.setLatLngs([out(0, h, 0), grip]);
    // Bei sehr kleinem Rahmen lägen die Knöpfe übereinander
    const small = Math.min(px(w, 0).distanceTo(o), px(0, h).distanceTo(o)) < 26;
    for (const [side, m] of this.edges) {
      const [dx, dy] = SIDES[side][1].split(' ').map(Number); m.setLatLng(out(dx * w, -dy * h, 0));
      const e = m.getElement(); if (e) { e.hidden = this.p.shape !== 'rect' || small; (e.firstElementChild as HTMLElement).style.rotate = `${this.p.rotation}deg`; }
    }
    for (const [side, { m, plus, minus }] of this.sides) {
      const [dx, dy] = SIDES[side][1].split(' ').map(Number); m.setLatLng(out(dx * w, -dy * h, 30));
      const e = m.getElement(); if (e) e.hidden = round || small;
      plus.disabled = !grow(this.p, side, 1); minus.disabled = !grow(this.p, side, -1);
    }
  }
  /** Bricht eine laufende Zoom-Animation ab; sonst springt Leaflet an ihrem Ende zurück an den alten Ort. */
  private halt() { (this.map as unknown as { _animatingZoom: boolean })._animatingZoom = false; this.map.getPane('mapPane')!.classList.remove('leaflet-zoom-anim'); }
  /** Zoomt nur dann neu, wenn Rahmen oder Griffe aus dem Bild geraten sind */
  private reveal() {
    const size = this.map.getSize(), all = [this.turn, this.corner, ...[...this.sides.values()].map((s) => s.m)].map((m) => this.map.latLngToContainerPoint(m.getLatLng()));
    if (all.some((q) => q.x < 26 || q.y < 26 || q.x > size.x - 26 || q.y > size.y - 26)) this.fit();
  }
  fit() {
    const lay = layout(this.p), b = new Frame(this.p).geoBounds(lay.width, lay.height);
    this.halt(); this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: [90, 90], animate: false }); this.handles();
  }
}
