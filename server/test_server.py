"""Prüft den Server mit künstlichen Höhendaten:  python test_server.py"""
import functools, gzip, io, json, re, tempfile, threading, time, unittest, urllib.error, urllib.request, zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import transform

import server

# Schiefe Ebene in EPSG:3857: Höhe = 1000 + X-Anteil/10 + Y-Anteil/20, damit jede Projektion prüfbar ist
X0, Y0 = 830000., 6680000.
f = lambda X, Y: 1000 + (X - X0) / 10 + (Y - Y0) / 20


def tif(path, epsg, res, n=300, shift=(0, 0), crs=True, nodata=-9999, hole=False, dtype='float32'):
    (x,), (y,) = transform('EPSG:3857', f'EPSG:{epsg}', [X0 + shift[0]], [Y0 + shift[1]])
    T = from_origin(x, y + n * res, res, res)
    c, r = np.meshgrid(np.arange(n) + .5, np.arange(n) + .5); E, N = server.mul(T, (c, r))
    X, Y = transform(f'EPSG:{epsg}', 'EPSG:3857', E.ravel(), N.ravel())
    a = f(np.array(X), np.array(Y)).reshape(n, n).astype(dtype)
    if hole: a[:n // 2, :n // 2] = nodata
    with rasterio.open(path, 'w', driver='GTiff', width=n, height=n, count=1, dtype=dtype, transform=T, nodata=nodata, crs=f'EPSG:{epsg}' if crs else None) as d: d.write(a, 1)


class T(unittest.TestCase):
    @classmethod
    def setUpClass(c):
        c.tmp = tempfile.TemporaryDirectory(); r = Path(c.tmp.name); c.root = r / 'daten'; c.root.mkdir()
        tif(c.root / 'utm.tif', 25832, 5); tif(c.root / 'geo.tif', 4326, 5e-5); tif(c.root / 'loch.tif', 32632, 5, hole=True)
        tif(c.root / 'ohne.tif', 25832, 5, crs=False); tif(c.root / 'mit.tif', 25832, 5, crs=False)
        (c.root / 'mit.json').write_text('{"crs":"EPSG:25832","name":"Mit Beiblatt","lizenz":"CC-BY"}')
        (c.root / 'kaputt.tif').write_bytes(b'II*\0murks'); (c.root / 'liesmich.txt').write_text('x')
        (c.root / 'kacheln').mkdir(); tif(c.root / 'kacheln/a.tif', 25832, 5, 100); tif(c.root / 'kacheln/b.tif', 25832, 5, 100, (800, 0))
        (r / 'seite.html').write_text('<p>Tool</p>'); (r / 'geheim.tif').write_bytes(b'geheim')
        # Attrappe statt echter Messung: der Name bestimmt den Ausgang
        (r / 'attrappe.py').write_text('''import sys, time
name = sys.argv[-3]
print("@0.500 Höhen messen", flush=True)
if "lang" in name: time.sleep(30)
if "eine Bahn" in name: print("Nur eine Umlaufbahn."); sys.exit(1)
if "Absturz" in name: raise ValueError("kaputt")
print("fertig " + name)
''', 'utf-8')
        c.m = server.Messung(c.root, r / 'attrappe.py'); c.m.bereit = True
        c.b = server.Bestand(c.root); c.s = ThreadingHTTPServer(('127.0.0.1', 0), server.handler(c.b, r / 'seite.html', c.m))
        threading.Thread(target=c.s.serve_forever, daemon=True).start(); c.url = f'http://127.0.0.1:{c.s.server_port}'

    @classmethod
    def tearDownClass(c): c.s.shutdown(); c.s.server_close(); c.tmp.cleanup()

    def get(self, p):
        try:
            with urllib.request.urlopen(self.url + p) as r: return r.status, r.read()
        except urllib.error.HTTPError as e: return e.code, e.read()

    def put(self, name, data, **h):
        q = urllib.request.Request(self.url + '/api/upload/' + name, data=data, method='PUT', headers=h)
        try:
            with urllib.request.urlopen(q) as r: return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read())

    def sources(self): return {s['file']: s for s in json.loads(self.get('/api/sources')[1])['sources']}

    def cut(self, ident, x0, y0, x1, y1, n=50):
        c, b = self.get(f'/api/dem/{ident}?x0={x0}&y0={y0}&x1={x1}&y1={y1}&w={n}&h={n}'); self.assertEqual(c, 200, b)
        a = np.frombuffer(b, '<f4').reshape(n, n); s = (x1 - x0) / n, (y1 - y0) / n
        X, Y = np.meshgrid(x0 + (np.arange(n) + .5) * s[0], y1 - (np.arange(n) + .5) * s[1]); return a, f(X, Y)

    def test_liste(self):
        s = self.sources()
        self.assertNotIn('liesmich.txt', s); self.assertNotIn('bbox', s['kaputt.tif']); self.assertIn('nicht lesbar', s['kaputt.tif']['errors'][0])
        self.assertIn('Koordinatensystem', s['ohne.tif']['errors'][0]); self.assertEqual((s['mit.tif']['name'], s['mit.tif']['license']), ('Mit Beiblatt', 'CC-BY'))
        self.assertEqual(s['kacheln']['files'], 2); self.assertAlmostEqual(s['utm.tif']['resolution'], 5, 2); self.assertAlmostEqual(s['geo.tif']['resolution'], 5.57, 1)

    def test_hoehen(self):
        for n in ('utm.tif', 'geo.tif', 'mit.tif'):
            a, w = self.cut(self.sources()[n]['id'], X0 + 300, Y0 + 300, X0 + 900, Y0 + 900)
            self.assertTrue(np.isfinite(a).all(), n); self.assertLess(np.abs(a - w).max(), .6, n)

    def test_unsichere_stellen(self):
        i = self.sources()['utm.tif']['id']; q = f'?x0={X0 + 300}&y0={Y0 + 300}&x1={X0 + 900}&y1={Y0 + 900}&w=20&h=20'
        self.assertNotIn('uncertain', self.sources()['utm.tif']); self.assertGreaterEqual(self.get(f'/api/unsicher/{i}{q}')[0], 400)
        ziel = self.root / 'utm.unsicher'; ziel.write_bytes((self.root / 'utm.tif').read_bytes())
        try:
            s = self.sources(); self.assertTrue(s['utm.tif']['uncertain']); self.assertNotIn('utm.unsicher', s)
            c, b = self.get(f'/api/unsicher/{i}{q}'); self.assertEqual((c, len(b)), (200, 1600)); self.assertTrue(np.isfinite(np.frombuffer(b, '<f4')).all())
        finally: ziel.unlink()

    def test_verkleinert(self):
        a, w = self.cut(self.sources()['utm.tif']['id'], X0 - 2000, Y0 - 2000, X0 + 5000, Y0 + 5000, 40); ok = np.isfinite(a)
        self.assertTrue(.05 < ok.mean() < .3, ok.mean()); self.assertLess(np.median(np.abs(a - w)[ok]), 3)

    def test_loch(self):
        a, w = self.cut(self.sources()['loch.tif']['id'], X0 + 100, Y0 + 100, X0 + 2200, Y0 + 2200); ok = np.isfinite(a)
        self.assertTrue(.6 < ok.mean() < .85, ok.mean()); d = np.abs(a - w)[ok]
        self.assertLess(np.percentile(d, 95), .6); self.assertLess(d.max(), 5)  # am Lochrand zählt ein halber Bildpunkt

    def test_kacheln(self):
        a, w = self.cut(self.sources()['kacheln']['id'], X0 + 100, Y0 + 100, X0 + 1500, Y0 + 700); ok = np.isfinite(a)
        self.assertGreater(ok.mean(), .97); self.assertLess(np.abs(a - w)[ok].max(), 1)

    def test_schutz(self):
        for p in ('/../geheim.tif', '/daten/utm.tif', '/api/dem/../../geheim.tif', '/%2e%2e/geheim.tif', '/api/x'):
            c, b = self.get(p); self.assertEqual(c, 404, p); self.assertNotIn(b'geheim', b)
        i = self.sources()['utm.tif']['id']
        for q in ('', '?x0=0&y0=0&x1=1&y1=1&w=99999&h=9', '?x0=nan&y0=0&x1=1&y1=1&w=9&h=9', '?x0=2&y0=0&x1=1&y1=1&w=9&h=9'): self.assertEqual(self.get(f'/api/dem/{i}{q}')[0], 400, q)
        self.assertEqual(self.get('/api/dem/0123456789?x0=0&y0=0&x1=1&y1=1&w=9&h=9')[0], 400); self.assertEqual(self.get('/')[0], 200)

    def stereo(self, method='GET', body=None, **h):
        q = urllib.request.Request(self.url + '/api/stereo', data=None if body is None else json.dumps(body).encode(), method=method, headers=h)
        try:
            with urllib.request.urlopen(q) as r: return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read())

    def warte(self, state):
        for _ in range(100):
            j = self.stereo()[1]['job']
            if j['state'] != 'running' or state == 'running' and j['progress'] > 0: break
            time.sleep(.05)
        self.assertEqual(j['state'], state, j); return j

    def test_messung(self):
        self.m.bereit = True; ort = dict(lat=-50.9, lon=-73., km=5)
        self.assertEqual(self.stereo('PUT', dict(ort, name='Fitz & Co; rm'))[0], 201); self.assertEqual(self.warte('done')['text'], 'fertig Fitz Co rm')
        self.stereo('PUT', dict(ort, name='../../x, -49.2')); self.assertEqual(self.warte('done')['text'], 'fertig .. .. x, -49.2')
        self.stereo('PUT', dict(ort, name='eine Bahn')); self.assertEqual(self.warte('failed')['text'], 'Nur eine Umlaufbahn.')
        self.stereo('PUT', dict(ort, name='Absturz')); self.assertIn('Protokoll', self.warte('failed')['text'])
        self.stereo('PUT', dict(ort, name='--daten=x')); self.assertEqual(self.warte('done')['text'], 'fertig daten x')
        (self.root / 'Berg_stereo.tif').write_bytes(b''); self.stereo('PUT', dict(ort, name='Berg')); self.assertEqual(self.warte('done')['text'], 'fertig Berg 2'); (self.root / 'Berg_stereo.tif').unlink()
        self.stereo('PUT', dict(ort, name='lang')); self.assertEqual(self.warte('running')['progress'], .5)
        self.assertEqual(self.stereo('PUT', dict(ort, name='zweite'))[0], 400); self.assertEqual(self.stereo('DELETE')[1]['job']['state'], 'cancelled'); self.m.proc.wait(5)
        for q in (dict(ort, km=50, name='x'), dict(ort, lat='x', name='x'), dict(name='x'), []): self.assertEqual(self.stereo('PUT', q)[0], 400, q)
        self.assertEqual(self.stereo('PUT', dict(ort, name='x'), Origin='http://boese.example')[0], 400); self.assertEqual(self.stereo('DELETE', Origin='http://boese.example')[0], 400)
        self.m.bereit = False; self.assertIn('nicht installiert', self.stereo('PUT', dict(ort, name='x'))[1]['error'])

    def test_hochladen(self):
        data = (self.root / 'utm.tif').read_bytes()
        self.assertEqual(self.put('neu.tif', data)[0], 201); self.assertIn('neu.tif', self.sources())
        self.assertEqual(self.put('neu.tif', data)[0], 400)
        self.assertEqual(self.put('b%C3%B6se.exe', b'x')[0], 400); self.assertEqual(self.put('fremd.tif', data, Origin='http://boese.example')[0], 400); self.assertFalse((self.root / 'fremd.tif').exists())
        self.assertEqual(self.put('..%2F..%2Fraus.tif', data)[0], 201); self.assertTrue((self.root / 'raus.tif').exists()); self.assertFalse((self.root.parent / 'raus.tif').exists())
        z = io.BytesIO()
        with zipfile.ZipFile(z, 'w') as q: q.writestr('../../a/hang.tif', data); q.writestr('info.txt', 'x')
        self.assertEqual(self.put('paket.zip', z.getvalue())[0], 201); self.assertEqual([p.name for p in (self.root / 'paket').iterdir()], ['hang.tif'])
        self.assertEqual(self.put('murks.zip', b'kein zip')[0], 400); self.assertFalse([p for p in self.root.iterdir() if p.name.startswith('.upload')])


class Vorrang(unittest.TestCase):
    def test_feinste_datei_zuerst(self):
        with tempfile.TemporaryDirectory() as t:
            r = Path(t); d = r / 'PGO'; d.mkdir()
            for name, res, h in (('x_20m_SGM.tif', 20, 2000), ('x_2m_BM.tif', 2, 1500), ('x_2m_SGM.tif', 2, 1000)):
                n = 2000 // res; a = np.full((n, n), h, 'f4')
                if res == 2: a[:, :n // 4] = -9999  # Lücke, die nur das grobe Modell füllt
                with rasterio.open(d / name, 'w', driver='GTiff', width=n, height=n, count=1, dtype='float32', crs='EPSG:3857', nodata=-9999, transform=from_origin(0, 2000, res, res)) as q: q.write(a, 1)
            b = server.Bestand(r); s = b.scan()[0]; z = b.cut(s['id'], (0, 0, 2000, 2000), 100, 100)
            self.assertEqual(s['resolution'], 2); self.assertTrue((z[:, 30:] == 1000).all()); self.assertTrue((z[5:-5, 2:20] == 2000).all())


class Gebaeude(unittest.TestCase):
    GML = b"""<core:CityModel>
<bldg:Building gml:id="a">
<bldg:lod2Solid>
<gml:surfaceMember xlink:href="#x"/>
</bldg:lod2Solid>
<bldg:WallSurface gml:id="w">
<gml:Polygon gml:id="p">
<gml:posList srsDimension="3">9 9 9</gml:posList>
</bldg:WallSurface>
<bldg:RoofSurface gml:id="r">
<gml:Polygon gml:id="q">
<gml:posList srsDimension="3">1 2 3</gml:posList>
</bldg:RoofSurface>
</bldg:Building>
"""

    GANZ = GML + b'</core:CityModel>\n'

    def setUp(self):
        class Quelle(SimpleHTTPRequestHandler):
            """Dateien mit Teilabruf, wie ihn die Landesserver können"""
            def log_message(self, *a): pass
            def do_GET(self):
                p = Path(self.translate_path(self.path))
                if not p.is_file(): return self.send_error(404)
                b = p.read_bytes(); m = re.match(r'bytes=(\d+)-(\d+)', self.headers.get('Range', '')); teil = b[int(m[1]):int(m[2]) + 1] if m else b
                self.send_response(206 if m else 200); self.send_header('Content-Type', 'text/html' if p.suffix == '.html' else 'application/octet-stream'); self.send_header('Content-Length', str(len(teil)))
                if m: self.send_header('Content-Range', f'bytes {m[1]}-{m[2]}/{len(b)}')
                self.end_headers(); self.wfile.write(teil)
        self.tmp = tempfile.TemporaryDirectory(); self.r = r = Path(self.tmp.name); (r / 'daten').mkdir()
        self.quelle = ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quelle, directory=r)); u = f'http://127.0.0.1:{self.quelle.server_port}/'
        g = server.Gebaeude(r / 'daten/.gebaeude', {
            'NW': ('gml', u + '{e}_{n}.gml', 1, (280, 5577), (531, 5820)), 'BW': ('zip', u + '{e}_{n}.zip', 2, (387, 5260), (613, 5520)), 'TH': ('gml', u + 'stoerung.html', 1, (280, 5577), (531, 5820)),
            'HB': ('land', [u + 'a.zip', u + 'b.zip'], 2, (464, 5872), (502, 5942)), 'HE': ('hessen', u + '{datei}', 1, (410, 5470), (590, 5725))})
        self.s = ThreadingHTTPServer(('127.0.0.1', 0), server.handler(server.Bestand(r / 'daten'), r / 'x.html', None, gebaeude=g))
        for x in (self.quelle, self.s): threading.Thread(target=x.serve_forever, daemon=True).start()

    def tearDown(self):
        for x in (self.quelle, self.s): x.shutdown(); x.server_close()
        self.tmp.cleanup()

    def hole(self, k): return gzip.decompress(urllib.request.urlopen(f'http://127.0.0.1:{self.s.server_port}/api/gebaeude/{k}').read())
    def fehler(self, k):
        with self.assertRaises(urllib.error.HTTPError) as f: self.hole(k)
        self.assertEqual(f.exception.code, 400)

    def test_kuerzt_und_merkt_sich(self):
        q = self.r / '393_5690.gml'; q.write_bytes(self.GANZ); (self.r / '394_5690.gml').write_bytes(self.GML); (self.r / '395_5690.gml').write_bytes(self.GML + b'</CityModel>'); (self.r / 'stoerung.html').write_text('Baustelle')
        a = self.hole('NW_393_5690'); self.assertIn(b'1 2 3', a); self.assertNotIn(b'9 9 9', a); self.assertNotIn(b'gml:id', a); self.assertTrue(a.strip().endswith(b'</bldg:Building>'))
        q.unlink(); self.assertEqual(self.hole('NW_393_5690'), a)  # liegt schon bereit
        self.assertEqual(self.hole('NW_395_5690'), a)  # Bayern: Wurzel ohne Vorsatz
        self.assertEqual(self.hole('NW_300_5700'), b'')  # keine Kachel
        for k in ('NW_394_5690', 'NW_100_5690', 'XX_393_5690', 'BW_514_5402', 'TH_393_5690'): self.fehler(k)  # abgebrochen, außerhalb, kein Land, neben dem Raster, Störungsseite
        self.assertEqual(sorted(f.name for f in (self.r / 'daten/.gebaeude').iterdir()), ['NW_300_5700.gml.gz', 'NW_393_5690.gml.gz', 'NW_395_5690.gml.gz'])

    def test_stuecke_ueber_blockgrenzen(self):
        haus = self.GML.split(b'\n', 1)[1]; viele = b'<core:CityModel>\n' + haus * 9000 + b'</core:CityModel>'; self.assertGreater(len(viele), 3 << 20)
        (self.r / '393_5690.gml').write_bytes(viele); a = self.hole('NW_393_5690')
        self.assertEqual((a.count(b'1 2 3'), a.count(b'9 9 9'), a.count(b'</bldg:Building>')), (9000, 0, 9000))

    def test_archive(self):
        with zipfile.ZipFile(self.r / '513_5402.zip', 'w', zipfile.ZIP_DEFLATED) as z:
            for k in ('x_1_BW.gml', 'y_1_BW.gml', 'liesmich.pdf'): z.writestr('o/' + k, self.GANZ)
        self.assertEqual(self.hole('BW_513_5402').count(b'</bldg:Building>'), 2)
        innen = io.BytesIO()  # Bremen: Archiv im Archiv
        with zipfile.ZipFile(innen, 'w', zipfile.ZIP_DEFLATED) as z: z.writestr('o/LoD2_32_486_5880_2_HB.gml', self.GANZ); z.writestr('o/LoD2_32_488_5880_2_HB.gml', self.GANZ)
        with zipfile.ZipFile(self.r / 'a.zip', 'w') as z: z.writestr('innen.zip', innen.getvalue())
        with zipfile.ZipFile(self.r / 'b.zip', 'w') as z: z.writestr('LoD2_32_486_5880_2_HB.gml', self.GANZ); z.writestr('LoD2_32_468_5930_2_HB.gml', self.GANZ)
        self.assertEqual([self.hole(k).count(b'</bldg:Building>') for k in ('HB_486_5880', 'HB_488_5880', 'HB_490_5880')], [2, 1, 0])  # in beiden, in einem, in keinem

    def test_hessen_schneidet_gemeinden_zu(self):
        kreis, name, box = next((k.split('/')[0], k, b) for k, b in json.loads((server.HERE / 'hessen_lod2.json').read_text()).items() if b[2] - b[0] > 3000)
        e, n = box[0] // 1000 + 1, box[1] // 1000 + 1; haus = lambda x: f'<bldg:Building gml:id="a">\n<bldg:RoofSurface>\n<gml:Polygon>\n<gml:posList>{x} {n * 1000 + 5}.5 9</gml:posList>\n</bldg:RoofSurface>\n</bldg:Building>\n'
        for k, b in json.loads((server.HERE / 'hessen_lod2.json').read_text()).items():
            if b[0] < e * 1000 + 1000 and b[2] > e * 1000 and b[1] < n * 1000 + 1000 and b[3] > n * 1000:
                (self.r / k).parent.mkdir(exist_ok=True)
                with zipfile.ZipFile(self.r / k, 'w') as z: z.writestr('g.gml', '<core:CityModel>\n' + ((haus(e * 1000 + 1) + haus(e * 1000 + 1001)) if k == name else '') + '</core:CityModel>')
        a = self.hole(f'HE_{e}_{n}'); self.assertEqual(a.count(b'</bldg:Building>'), 1); self.assertIn(b'%d ' % (e * 1000 + 1), a)


class Baeume(unittest.TestCase):
    def test_ausschnitt_ueber_dateigrenze(self):
        welt = 40075016.68557849; s = welt / 512; n = 2048; px = s / n; x, y = 266, 171
        with tempfile.TemporaryDirectory() as t:
            for i, wert in ((0, 12), (1, 20)):  # östlich davon fehlt die Datei: Meer
                a = np.full((n, n), wert, 'u1'); a[:n // 2] = 0
                with rasterio.open(f'{t}/{server.Baumhoehen.quadkey(x + i, y, 9)}.tif', 'w', driver='GTiff', width=n, height=n, count=1, dtype='uint8', crs='EPSG:3857', transform=from_origin((x + i) * s - welt / 2, welt / 2 - y * s, px, px)) as d: d.write(a, 1)
            b = server.Baumhoehen(t + '/'); mx, my = (x + 1) * s - welt / 2, welt / 2 - (y + .5) * s
            z = b.cut((mx - 5000, my - 5000, mx + 5000, my + 5000), 100, 100); self.assertEqual(z.dtype, np.uint8)
            self.assertTrue((z[:49] == 0).all()); self.assertTrue((z[52:, :49] == 48).all()); self.assertTrue((z[52:, 52:] == 80).all())
            e = b.cut((mx + s - 4000, my - 4000, mx + s + 4000, my), 40, 20); self.assertTrue((e[2:, :19] == 80).all() and (e[:, 21:] == 0).all())
            with self.assertRaises(server.Fehler): b.cut((mx - 20000, my, mx + 20000, my + 100), 100, 100)
        self.assertEqual(server.Baumhoehen.quadkey(266, 170, 9), '120203030')


if __name__ == '__main__': unittest.main()
