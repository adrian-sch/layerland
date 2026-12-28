#!/usr/bin/env python3
"""Lokaler Server für Layerland: liefert das Tool aus und stellt eigene Höhendaten aus dem Ordner daten/ bereit.

Start:  python server.py            nur auf diesem Rechner
        python server.py --lan      im Heimnetz (z. B. Raspberry Pi)
Einzige Abhängigkeit: rasterio.
"""
import argparse, hashlib, json, math, operator, os, re, shutil, subprocess, sys, tarfile, tempfile, threading, traceback, zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

import numpy as np
import rasterio
from rasterio.crs import CRS
from rasterio.features import shapes
from rasterio.transform import Affine, from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds, transform_geom

HERE = Path(__file__).resolve().parent
RASTER = {'.tif', '.tiff', '.asc', '.hgt', '.vrt', '.img'}
ARCHIVE = ('.zip', '.tar.gz', '.tgz', '.tar')
MERC = CRS.from_epsg(3857)
VERSION = 3  # Aufbau des Index
mul = operator.matmul if hasattr(Affine, '__matmul__') else operator.mul  # je nach Version von affine


class Fehler(Exception):
    """Meldung für die Oberfläche"""


def sidecar(path: Path) -> dict:
    f = path / 'quelle.json' if path.is_dir() else path.with_suffix('.json')
    try:
        d = json.loads(f.read_text('utf-8'))
        return d if isinstance(d, dict) else {}
    except FileNotFoundError:
        return {}
    except (OSError, ValueError) as e:
        return {'_fehler': f'{f.name} ist nicht lesbar: {e}'}


def crs_of(ds, meta: dict):
    if ds.crs:
        # Zusammengesetzte Systeme (Lage + Höhe): für die Lage reicht der erste Teil
        return ds.crs
    if meta.get('crs'):
        return CRS.from_user_input(meta['crs'])
    raise Fehler('Koordinatensystem fehlt. Eine gleichnamige .json-Datei mit z. B. {"crs": "EPSG:25832"} daneben legen.')


def nodata_of(ds):
    return ds.nodata if ds.nodata is not None else (-32768 if ds.dtypes[0] == 'int16' else -9999)


def valid(a: np.ndarray, nd) -> np.ndarray:
    return np.isfinite(a) & (a != nd) & (a > -1000) & (a < 9000)


def inspect(path: Path, meta: dict) -> dict:
    """Umriss, Auflösung und Plausibilität einer Datei"""
    with rasterio.open(path) as ds:
        if ds.count >= 3 and ds.dtypes[0] == 'uint8':
            raise Fehler('Das ist ein Farbbild, kein Höhenmodell.')
        crs = crs_of(ds, meta)
        k = max(1, max(ds.width, ds.height) / 256)
        h, w = max(1, round(ds.height / k)), max(1, round(ds.width / k))
        a = ds.read(1, out_shape=(h, w), resampling=Resampling.nearest).astype('f4')
        ok = valid(a, nodata_of(ds))
        if not ok.any():
            raise Fehler('Keine gültigen Höhenwerte gefunden.')
        t = mul(ds.transform, Affine.scale(ds.width / w, ds.height / h))
        geo = []
        if ok.mean() > .995:
            b = ds.bounds
            geo.append({'type': 'Polygon', 'coordinates': [[(b.left, b.bottom), (b.right, b.bottom), (b.right, b.top), (b.left, b.top), (b.left, b.bottom)]]})
        else:
            geo = sorted((g for g, v in shapes(ok.astype('u1'), mask=ok, transform=t) if v), key=lambda g: -len(g['coordinates'][0]))[:40]
            geo = [{'type': 'Polygon', 'coordinates': g['coordinates'][:1]} for g in geo]
        rings = [[[round(x, 6), round(y, 6)] for x, y in transform_geom(crs, 'EPSG:4326', g)['coordinates'][0]] for g in geo]
        x = [p[0] for r in rings for p in r]; y = [p[1] for r in rings for p in r]
        px = abs(ds.transform.a) or abs(ds.transform.b)
        if crs.is_geographic:
            res = abs(ds.transform.e) * 111320
        else:
            res = px * (crs.linear_units_factor[1] if crs.is_projected else 1)
        return {'bbox': [min(x), min(y), max(x), max(y)], 'rings': rings, 'res': round(float(res), 3), 'min': round(float(a[ok].min()), 1), 'max': round(float(a[ok].max()), 1)}


class Bestand:
    """Alle Höhenquellen im Datenordner. Eine Datei oder ein Unterordner voller Kacheln ist je eine Quelle."""

    def __init__(self, root: Path):
        self.root, self.lock, self.index = root, threading.Lock(), root / '.index.json'
        root.mkdir(parents=True, exist_ok=True)
        try:
            d = json.loads(self.index.read_text('utf-8'))
            self.known = d['files'] if d.get('v') == VERSION else {}
        except (OSError, ValueError, KeyError):
            self.known = {}

    def scan(self) -> list:
        with self.lock:
            seen, out = {}, []
            for e in sorted(self.root.iterdir(), key=lambda p: p.name.lower()):
                if e.name.startswith('.') or e.is_symlink():
                    continue
                files = [e] if e.is_file() and e.suffix.lower() in RASTER else sorted(f for f in e.rglob('*') if f.suffix.lower() in RASTER and f.is_file() and not f.name.startswith('.')) if e.is_dir() else []
                if not files:
                    continue
                meta, good, errors = sidecar(e), [], []
                if '_fehler' in meta:
                    errors.append(meta['_fehler'])
                for f in files:
                    st = f.stat(); key = str(f.relative_to(self.root)); sig = f"{st.st_size}:{st.st_mtime_ns}:{meta.get('crs', '')}"
                    rec = self.known.get(key)
                    if not rec or rec['sig'] != sig:
                        rec = {'sig': sig}
                        try:
                            rec['info'] = inspect(f, meta)
                        except Fehler as x:
                            rec['error'] = str(x)
                        except Exception as x:  # beschädigte Dateien dürfen den Server nicht stoppen
                            rec['error'] = f'Datei ist nicht lesbar ({type(x).__name__}).'
                    seen[key] = rec
                    if 'info' in rec: good.append((key, rec['info']))
                    else: errors.append(f"{f.name}: {rec['error']}")
                src = {'id': hashlib.sha1(e.name.encode()).hexdigest()[:10], 'name': str(meta.get('name') or e.stem.replace('_', ' ')), 'license': str(meta.get('lizenz') or ''), 'kind': str(meta.get('art') or 'datei'),
                       'files': len(files), 'errors': errors[:5], 'file': e.name}
                if good:
                    # Die erste Datei gewinnt, spätere füllen nur Lücken: feinste zuerst, bei Pléiades-Archiven (2 und 20 m, SGM und BM) SGM vor BM
                    good.sort(key=lambda g: (g[1]['res'], 'SGM' not in Path(g[0]).name.upper()))
                    b = [i['bbox'] for _, i in good]
                    src |= {'bbox': [min(q[0] for q in b), min(q[1] for q in b), max(q[2] for q in b), max(q[3] for q in b)], 'resolution': float(meta.get('aufloesung') or min(i['res'] for _, i in good)),
                            'min': min(i['min'] for _, i in good), 'max': max(i['max'] for _, i in good), 'rings': [r for _, i in good for r in i['rings']], '_files': good, '_meta': meta}
                out.append(src)
            if seen != self.known:
                self.known = seen
                tmp = self.index.with_suffix('.tmp'); tmp.write_text(json.dumps({'v': VERSION, 'files': seen}), 'utf-8'); tmp.replace(self.index)
            return out

    def cut(self, ident: str, box: tuple, w: int, h: int) -> np.ndarray:
        """Ausschnitt in Web-Mercator, NaN wo nichts liegt"""
        src = next((s for s in self.scan() if s['id'] == ident and '_files' in s), None)
        if not src:
            raise Fehler('Diese Höhenquelle gibt es nicht mehr.')
        out = np.full((h, w), np.nan, 'f4'); T = from_bounds(*box, w, h); ll = transform_bounds(MERC, 'EPSG:4326', *box)
        for key, i in src['_files']:
            b = i['bbox']
            if b[2] < ll[0] or b[0] > ll[2] or b[3] < ll[1] or b[1] > ll[3]:
                continue
            with rasterio.open(self.root / key) as ds:
                crs, nd = crs_of(ds, src['_meta']), nodata_of(ds)
                # nur den nötigen Teil lesen, bei Bedarf schon verkleinert
                q = transform_bounds(MERC, crs, *box, densify_pts=21)
                inv = ~ds.transform; pts = [mul(inv, (x, y)) for x in (q[0], q[2]) for y in (q[1], q[3])]
                c0, c1 = max(0, math.floor(min(p[0] for p in pts)) - 4), min(ds.width, math.ceil(max(p[0] for p in pts)) + 4)
                r0, r1 = max(0, math.floor(min(p[1] for p in pts)) - 4), min(ds.height, math.ceil(max(p[1] for p in pts)) + 4)
                if c1 <= c0 or r1 <= r0:
                    continue
                k = max(1, min((c1 - c0) / (w * 1.5), (r1 - r0) / (h * 1.5))); sw, sh = max(1, round((c1 - c0) / k)), max(1, round((r1 - r0) / k))
                a = ds.read(1, window=((r0, r1), (c0, c1)), out_shape=(sh, sw), resampling=Resampling.average if k > 1.2 else Resampling.nearest, masked=True)
                a = np.where(np.ma.getmaskarray(a), np.nan, a.filled(0)).astype('f4'); a[~valid(np.nan_to_num(a, nan=-9999), nd)] = np.nan
                t = mul(mul(ds.transform, Affine.translation(c0, r0)), Affine.scale((c1 - c0) / sw, (r1 - r0) / sh))
                part = np.full((h, w), np.nan, 'f4')
                reproject(a, part, src_transform=t, src_crs=crs, dst_transform=T, dst_crs=MERC, src_nodata=np.nan, dst_nodata=np.nan, resampling=Resampling.average if (c1 - c0) / k > w * 1.3 else Resampling.bilinear)
                out = np.where(np.isnan(out), part, out)
        return out

    def store(self, name: str, stream, size: int) -> str:
        """Hochgeladene Datei ablegen; aus Archiven werden nur Höhendateien geholt. Überschreibt nie etwas."""
        name = re.sub(r'[^\w .()+-]', '_', Path(name.replace('\\', '/')).name).lstrip('. ')[:120]
        low = name.lower(); arch = next((s for s in ARCHIVE if low.endswith(s)), None)
        if not arch and Path(low).suffix not in RASTER - {'.vrt'}:
            raise Fehler('Erlaubt sind GeoTIFF, ASC, HGT und IMG, auch als ZIP oder TAR.GZ.')
        if size > shutil.disk_usage(self.root).free - 500_000_000:
            raise Fehler('Auf dem Server ist nicht genug Speicher frei.')
        target = self.root / (name[:-len(arch)] if arch else name)
        if target.exists():
            raise Fehler(f'„{target.name}“ gibt es schon.')
        with tempfile.TemporaryDirectory(prefix='.upload-', dir=self.root) as tmp:
            raw = Path(tmp) / 'datei'
            with raw.open('wb') as f:
                left = size
                while left:
                    chunk = stream.read(min(left, 1 << 20))
                    if not chunk:
                        raise Fehler('Die Übertragung wurde abgebrochen.')
                    f.write(chunk); left -= len(chunk)
            if not arch:
                raw.rename(target); return target.name
            box = Path(tmp) / 'inhalt'; box.mkdir(); used = set()
            def take(inner: str, src, n: int):
                p = Path(inner.replace('\\', '/')).name
                if Path(p).suffix.lower() not in RASTER - {'.vrt'} or p.startswith('.'):
                    return
                if n > shutil.disk_usage(self.root).free - 500_000_000:
                    raise Fehler('Auf dem Server ist nicht genug Speicher frei.')
                p = re.sub(r'[^\w .()+-]', '_', p)
                while p in used: p = '_' + p
                used.add(p)
                with (box / p).open('wb') as f: shutil.copyfileobj(src, f, 1 << 20)
            try:
                if arch == '.zip':
                    with zipfile.ZipFile(raw) as z:
                        for i in z.infolist():
                            if not i.is_dir():
                                with z.open(i) as s: take(i.filename, s, i.file_size)
                else:
                    with tarfile.open(raw) as z:
                        for i in z:
                            if i.isfile(): take(i.name, z.extractfile(i), i.size)
            except (zipfile.BadZipFile, tarfile.TarError, EOFError, OSError) as e:
                raise Fehler(f'Das Archiv ist nicht lesbar ({type(e).__name__}).')
            if not used:
                raise Fehler('Im Archiv sind keine Höhendateien.')
            box.rename(target); return target.name


class Messung:
    """Startet die Stereomessung als eigenen Prozess, höchstens eine gleichzeitig."""

    def __init__(self, ziel: Path, skript: Path = HERE.parent / 'stereo' / 'hoehen_stereo.py'):
        self.ziel, self.skript, self.lock = ziel, skript, threading.Lock()
        self.proc = None; self.job = None; self.bereit = None  # None = wird noch geprüft
        eigen = [skript.parent / '.venv' / p for p in ('bin/python', 'Scripts/python.exe')]
        self.python = str(next((p for p in eigen if p.exists()), sys.executable))
        threading.Thread(target=self.pruefen, daemon=True).start()

    def pruefen(self):
        try: self.bereit = self.skript.exists() and subprocess.run([self.python, '-c', 'import cv2, numba, scipy, skimage, pyproj, rasterio'], capture_output=True, timeout=180).returncode == 0
        except (OSError, subprocess.SubprocessError): self.bereit = False

    def stand(self) -> dict: return {'ready': self.bereit, 'job': dict(self.job) if self.job else None}

    def start(self, q: dict):
        try: name, lat, lon, km = str(q['name']).strip()[:60], float(q['lat']), float(q['lon']), float(q['km'])
        except (KeyError, TypeError, ValueError): raise Fehler('Ungültige Anfrage.')
        if not (abs(lat) < 80 and abs(lon) <= 180 and 3 <= km <= 14): raise Fehler('Messen geht für Gebiete von 3 bis 14 km.')
        if not self.bereit: raise Fehler('Die Stereomessung ist auf dem Server nicht installiert.' if self.bereit is False else 'Der Server prüft noch, ob die Stereomessung installiert ist. Bitte gleich noch einmal versuchen.')
        name = ' '.join(re.sub(r'[^\w().,-]+', ' ', name).split()).strip(' -') or f'Messung {lat:.3f} {lon:.3f}'
        with self.lock:
            if self.proc and self.proc.poll() is None: raise Fehler('Es läuft schon eine Messung.')
            datei = lambda n: self.ziel / (re.sub(r'[^\w-]+', '_', n).strip('_') + '_stereo.tif')
            frei, i = name, 2
            while datei(frei).exists(): frei, i = f'{name} {i}', i + 1
            kerne = max(1, min(3, (os.cpu_count() or 2) - 1))
            self.proc = subprocess.Popen([self.python, '-u', str(self.skript), '--fortschritt', f'--km={km}', f'--kerne={kerne}', f'--daten={self.ziel}', '--', frei, str(lat), str(lon)], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace', env=dict(os.environ, PYTHONIOENCODING='utf-8'))
            self.job = {'name': frei, 'lat': lat, 'lon': lon, 'km': km, 'state': 'running', 'text': 'Messung startet', 'progress': 0.}
            threading.Thread(target=self.folgen, args=(self.proc, self.job), daemon=True).start()

    def folgen(self, proc, job):
        letzte = ''
        for z in proc.stdout:
            z = z.strip(); m = re.match(r'@([\d.]+) (.*)', z)
            if m: job['progress'], job['text'] = float(m[1]), m[2]
            elif z: letzte = z; print('Messung:', z, flush=True)
        code = proc.wait()
        if job['state'] == 'cancelled': return
        if code == 0: job.update(state='done', progress=1., text=letzte)
        elif code == 1 and not re.match(r'\w+(Error|Exception)\b|[\w.]+Error:', letzte): job.update(state='failed', text=letzte or 'Die Messung ist fehlgeschlagen.')
        else: job.update(state='failed', text='Der Arbeitsspeicher reicht nicht. Einen kleineren Ausschnitt oder den Laptop nehmen.' if code in (-9, 137) or 'MemoryError' in letzte or 'llocate' in letzte else 'Die Messung ist fehlgeschlagen, Details stehen im Protokoll des Servers.')

    def stopp(self):
        if self.proc and self.proc.poll() is None: self.job.update(state='cancelled', text='Messung abgebrochen.'); self.proc.terminate()


def handler(bestand: Bestand, page: Path, messung: Messung):
    class H(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, fmt, *a):
            if len(a) > 1 and str(a[1]).startswith(('4', '5')): super().log_message(fmt, *a)

        def send(self, code: int, body: bytes, kind: str):
            self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store' if kind != 'text/html; charset=utf-8' else 'no-cache'); self.send_header('X-Content-Type-Options', 'nosniff'); self.end_headers()
            if self.command != 'HEAD': self.wfile.write(body)

        def json(self, d, code=200): self.send(code, json.dumps(d, ensure_ascii=False).encode(), 'application/json; charset=utf-8')

        def guard(self, fn):
            try: fn()
            except Fehler as e: self.json({'error': str(e)}, 400)
            except (BrokenPipeError, ConnectionResetError): pass
            except Exception:
                traceback.print_exc(); self.json({'error': 'Interner Fehler, Details stehen im Protokoll des Servers.'}, 500)

        def do_GET(self): self.guard(self.get)
        do_HEAD = do_GET

        def get(self):
            u = urlparse(self.path)
            if u.path in ('/', '/index.html', '/layerland.html'):
                if not page.exists(): raise Fehler(f'{page.name} fehlt neben dem Server.')
                return self.send(200, page.read_bytes(), 'text/html; charset=utf-8')
            if u.path == '/api/sources':
                return self.json({'server': 'layerland', 'folder': str(bestand.root), 'sources': [{k: v for k, v in s.items() if k[0] != '_'} for s in bestand.scan()]})
            if u.path == '/api/stereo': return self.json(messung.stand())
            m = re.fullmatch(r'/api/dem/([0-9a-f]{10})', u.path)
            if m:
                q = parse_qs(u.query)
                try: box = tuple(float(q[k][0]) for k in ('x0', 'y0', 'x1', 'y1')); w, h = int(q['w'][0]), int(q['h'][0])
                except (KeyError, ValueError): raise Fehler('Ungültige Anfrage.')
                if not (all(map(math.isfinite, box)) and box[0] < box[2] and box[1] < box[3] and 1 <= w <= 6000 and 1 <= h <= 6000): raise Fehler('Ungültiger Ausschnitt.')
                return self.send(200, bestand.cut(m[1], box, w, h).astype('<f4').tobytes(), 'application/octet-stream')
            self.json({'error': 'Nicht gefunden.'}, 404)

        def eigen(self):
            # PUT und DELETE lösen bei fremden Webseiten eine Vorabfrage aus, die dieser Server nie erlaubt. Doppelt hält besser:
            origin = self.headers.get('Origin')
            if origin and urlparse(origin).netloc != self.headers.get('Host'): raise Fehler('Das ist nur aus dem Tool erlaubt.')

        def do_DELETE(self):
            def stopp():
                self.eigen()
                if self.path != '/api/stereo': raise Fehler('Ungültige Anfrage.')
                messung.stopp(); self.json(messung.stand())
            self.guard(stopp)

        def do_PUT(self):
            def put():
                self.close_connection = True
                u = urlparse(self.path); size = int(self.headers.get('Content-Length') or 0)
                self.eigen()
                if u.path == '/api/stereo':
                    if not 0 < size < 5000: raise Fehler('Ungültige Anfrage.')
                    try: q = json.loads(self.rfile.read(size))
                    except ValueError: raise Fehler('Ungültige Anfrage.')
                    messung.start(q if isinstance(q, dict) else {}); return self.json(messung.stand(), 201)
                if not u.path.startswith('/api/upload/') or size <= 0: raise Fehler('Ungültige Anfrage.')
                self.json({'file': bestand.store(unquote(u.path[len('/api/upload/'):]), self.rfile, size)}, 201)
            self.guard(put)
    return H


def main():
    a = argparse.ArgumentParser(description='Lokaler Server für Layerland')
    a.add_argument('--daten', type=Path, default=HERE / 'daten', help='Ordner mit Höhendaten'); a.add_argument('--port', type=int, default=8080)
    a.add_argument('--lan', action='store_true', help='auch für andere Geräte im Heimnetz erreichbar'); a.add_argument('--seite', type=Path, default=HERE / 'layerland.html')
    o = a.parse_args(); b = Bestand(o.daten.resolve()); n = len(b.scan()); m = Messung(b.root)
    s = ThreadingHTTPServer(('0.0.0.0' if o.lan else '127.0.0.1', o.port), handler(b, o.seite.resolve(), m)); s.daemon_threads = True
    print(f'Layerland läuft: http://{"<Name oder IP dieses Geräts>" if o.lan else "localhost"}:{o.port}  |  {n} Quellen in {b.root}', flush=True)
    try: s.serve_forever()
    except KeyboardInterrupt: print('Beendet.')
    finally: m.stopp()


if __name__ == '__main__':
    main()
