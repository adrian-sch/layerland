import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { PreviewTile } from './worker';

export class Preview {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(35, 1, 1, 20000);
  private controls: OrbitControls;
  private group = new THREE.Group();
  private hits: THREE.Mesh[] = [];
  private mats = new Map<string, THREE.MeshStandardMaterial>();
  private marker: THREE.Box3Helper | null = null;
  private queued = false;

  constructor(private el: HTMLElement, onPick: (name: string) => void) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    el.append(this.renderer.domElement);
    this.scene.background = new THREE.Color('#dfe5e6');
    this.camera.up.set(0, 0, 1);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.addEventListener('change', () => this.draw());
    const sun = new THREE.DirectionalLight('#fff6e8', 2.6); sun.position.set(-1, 1, 0.9); // Licht aus Nordwest wie in der Kartografie
    this.scene.add(sun, new THREE.HemisphereLight('#eef4f8', '#b5b2aa', 2), this.group);
    new ResizeObserver(() => this.resize()).observe(el);
    let down: [number, number] = [0, 0];
    const c = this.renderer.domElement;
    c.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
    c.addEventListener('pointerup', (e) => {
      if (Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4) return;
      const r = c.getBoundingClientRect(), ray = new THREE.Raycaster();
      ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.camera);
      onPick(ray.intersectObjects(this.hits)[0]?.object.name ?? '');
    });
  }
  private resize() {
    const { clientWidth: w, clientHeight: h } = this.el;
    if (!w || !h) return;
    this.renderer.setSize(w, h); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.draw();
  }
  draw() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.renderer.render(this.scene, this.camera); });
  }
  /** face: Seite mit Schrift, dann blickt die Kamera flacher und von dort */
  reset(width: number, height: number, face?: 's' | 'e' | 'n' | 'w') {
    this.group.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    this.group.clear(); this.hits = []; this.select('');
    const d = Math.max(width, height * 1.1);
    const [fx, fy] = { s: [0, -1], e: [1, 0], n: [0, 1], w: [-1, 0] }[face ?? 's'];
    this.camera.position.set(fx * d * (face ? 1.7 : 1.35), fy * d * (face ? 1.7 : 1.35), d * (face ? 0.75 : 1.25));
    this.camera.near = d / 200; this.camera.far = d * 12; this.camera.updateProjectionMatrix();
    this.controls.target.set(0, 0, 0); this.controls.update(); this.draw();
  }
  add(t: PreviewTile) {
    let top = 1;
    for (const b of t.bodies) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.pos, 3)); g.setIndex(new THREE.BufferAttribute(b.tri, 1));
      g.computeBoundingBox(); top = Math.max(top, g.boundingBox!.max.z);
      const m = new THREE.Mesh(g, this.material(b.id, b.color)); m.position.set(t.cx, t.cy, 0);
      this.group.add(m);
    }
    const box = new THREE.Mesh(new THREE.BoxGeometry(t.width, t.height, top), new THREE.MeshBasicMaterial({ visible: false }));
    box.position.set(t.cx, t.cy, top / 2); box.name = t.name;
    this.hits.push(box); this.group.add(box); this.draw();
  }
  private material(id: string, color: string) {
    let m = this.mats.get(id);
    if (!m) this.mats.set(id, (m = new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true })));
    m.color.set(color);
    return m;
  }
  setColor(id: string, color: string) { this.material(id, color); this.draw(); }
  select(name: string) {
    if (this.marker) { this.scene.remove(this.marker); this.marker.dispose(); this.marker = null; }
    const h = this.hits.find((x) => x.name === name);
    if (h) { h.updateWorldMatrix(true, false); this.marker = new THREE.Box3Helper(new THREE.Box3().setFromObject(h), new THREE.Color('#b8225c')); this.scene.add(this.marker); }
    this.draw();
  }
}
