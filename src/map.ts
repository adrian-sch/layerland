import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Frame, layout, type Pt } from './geo';
import type { Params } from './params';
import { coverageTile, FINE, mhSources, type LocalSource } from './dem';

/** Farben der Höhenquellen nach Auflösung in Metern */
export const CLASSES: [number, string, string][] = [[2, '#0b6e4f', 'bis 2 m'], [5, '#4fa36c', 'bis 5 m'], [FINE, '#b5cf6b', 'bis 15 m']];
export const LOCAL = '#e07b00';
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

export class MapView {
  readonly map: L.Map;
  private frame = L.featureGroup();
  private tours = L.featureGroup();
  private center: L.Marker;
  private corner: L.Marker;
  private p!: Params;
  private coverage = L.layerGroup();
  private outlines = L.featureGroup();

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
    this.tours.addTo(this.map); this.frame.addTo(this.map);
    this.center = L.marker([0, 0], { draggable: true, icon: icon('move', 'Ausschnitt verschieben'), zIndexOffset: 1000, alt: 'Ausschnitt verschieben' }).addTo(this.map);
    this.corner = L.marker([0, 0], { draggable: true, icon: icon('size', 'Größe ändern'), zIndexOffset: 1000, alt: 'Größe des Ausschnitts ändern' }).addTo(this.map);
    this.center.on('drag', () => { const c = this.center.getLatLng(); this.onChange({ lat: c.lat, lon: c.lng }); });
    this.corner.on('drag', () => {
      const c = this.corner.getLatLng(), lay = layout(this.p), [x, y] = new Frame(this.p).toModel(c.lng, c.lat);
      const f = Math.hypot(x, y) / Math.hypot(lay.width / 2, lay.height / 2);
      this.onChange({ groundWidth: Math.max(200, Math.min(400000, this.p.groundWidth * f)) });
    });
    this.corner.on('dragend', () => this.update(this.p));
    this.frame.on('mousedown', (e) => {
      L.DomEvent.stop((e as L.LeafletMouseEvent).originalEvent);
      const start = (e as L.LeafletMouseEvent).latlng, from = { lat: this.p.lat, lon: this.p.lon };
      const move = (m: L.LeafletMouseEvent) => this.onChange({ lat: from.lat + m.latlng.lat - start.lat, lon: from.lon + m.latlng.lng - start.lng });
      this.map.dragging.disable(); this.map.on('mousemove', move);
      const up = () => { this.map.off('mousemove', move); this.map.dragging.enable(); };
      document.addEventListener('mouseup', up, { once: true });
    });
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
    for (const s of list) for (const r of s.rings ?? []) L.polygon(r.map(([x, y]) => [y, x] as [number, number]), { color: LOCAL, weight: 2, fillOpacity: 0.12 }).bindTooltip(() => { const d = document.createElement('span'); d.textContent = `${s.name}, ${(s.resolution ?? 0).toLocaleString('de-DE', { maximumFractionDigits: 1 })} m`; return d; }).on('click', () => use(s)).addTo(this.outlines);
  }
  showLocal(s: LocalSource) { this.halt(); if (s.bbox) this.map.fitBounds([[s.bbox[1], s.bbox[0]], [s.bbox[3], s.bbox[2]]], { padding: [40, 40], animate: false }); }
  update(p: Params) {
    this.p = p;
    const F = new Frame(p), lay = layout(p), ll = ([x, y]: Pt): [number, number] => { const [lon, lat] = F.toLonLat(x, y); return [lat, lon]; };
    this.frame.clearLayers();
    for (const t of lay.tiles) {
      const g = L.polygon(t.poly.map(ll), { color: ACCENT, weight: 2, fillColor: ACCENT, fillOpacity: 0.08, className: 'frame' }).addTo(this.frame);
      if (lay.tiles.length > 1) g.bindTooltip(t.name, { permanent: lay.tiles.length <= 30, direction: 'center', className: 'tile-label' });
    }
    this.center.setLatLng([p.lat, p.lon]);
    this.corner.setLatLng(ll([lay.width / 2, -lay.height / 2]));
    this.tours.clearLayers();
    for (const t of p.tours) if (t.on) for (const s of t.segments) L.polyline(s.map(([x, y]) => [y, x] as [number, number]), { color: t.color, weight: 4, interactive: false }).addTo(this.tours);
  }
  /** Bricht eine laufende Zoom-Animation ab; sonst springt Leaflet an ihrem Ende zurück an den alten Ort. */
  private halt() { (this.map as unknown as { _animatingZoom: boolean })._animatingZoom = false; this.map.getPane('mapPane')!.classList.remove('leaflet-zoom-anim'); }
  fit() {
    const lay = layout(this.p), b = new Frame(this.p).geoBounds(lay.width, lay.height);
    this.halt(); this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: [40, 40], animate: false });
  }
}
