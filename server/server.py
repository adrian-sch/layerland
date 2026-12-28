#!/usr/bin/env python3
"""Lokaler Server für Layerland: liefert das Tool aus und stellt eigene Höhendaten aus dem Ordner daten/ bereit.

Start:  python server.py            nur auf diesem Rechner
        python server.py --lan      im Heimnetz (z. B. Raspberry Pi)
Einzige Abhängigkeit: rasterio.
"""
import argparse, gzip, hashlib, http.client, io, json, math, operator, os, re, shutil, subprocess, sys, tarfile, tempfile, threading, time, traceback, urllib.error, urllib.request, zipfile, zlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlparse

import numpy as np
import rasterio
import rasterio.windows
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
                    if e.is_file() and e.with_suffix('.unsicher').is_file(): src['uncertain'] = True
                out.append(src)
            if seen != self.known:
                self.known = seen
                tmp = self.index.with_suffix('.tmp'); tmp.write_text(json.dumps({'v': VERSION, 'files': seen}), 'utf-8'); tmp.replace(self.index)
            return out

    def cut(self, ident: str, box: tuple, w: int, h: int, unsicher: bool = False) -> np.ndarray:
        """Ausschnitt in Web-Mercator, NaN wo nichts liegt; `unsicher` liest statt der Höhen die Unsicherheit einer Stereomessung"""
        src = next((s for s in self.scan() if s['id'] == ident and '_files' in s), None)
        if not src or unsicher and not src.get('uncertain'):
            raise Fehler('Diese Höhenquelle gibt es nicht mehr.')
        out = np.full((h, w), np.nan, 'f4'); T = from_bounds(*box, w, h); ll = transform_bounds(MERC, 'EPSG:4326', *box)
        for key, i in src['_files']:
            b = i['bbox']
            if b[2] < ll[0] or b[0] > ll[2] or b[3] < ll[1] or b[1] > ll[3]:
                continue
            with rasterio.open((self.root / key).with_suffix('.unsicher') if unsicher else self.root / key) as ds:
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


class Baumhoehen:
    """Baumhöhen aus der weltweiten Karte von Meta und WRI (rund 1 m, CC BY 4.0). Es wird nur der nötige Ausschnitt geladen."""

    QUELLE = 'https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/'
    Z = 9; GROB = 14000  # Dateien im Kachelraster dieser Stufe; so viele Bildpunkte je Seite werden höchstens gelesen

    def __init__(self, quelle: str = ''):
        self.quelle, self.lock, self.merk = quelle or self.QUELLE, threading.Lock(), {}

    @staticmethod
    def quadkey(x: int, y: int, z: int) -> str:
        return ''.join(str(((x >> i) & 1) + 2 * ((y >> i) & 1)) for i in range(z - 1, -1, -1))

    def fehlt(self, url: str) -> bool:
        """Über dem Meer gibt es keine Datei. Ein Netzfehler darf nicht wie „keine Bäume“ aussehen."""
        if not url.startswith('http'): return not Path(url).exists()
        try:
            urllib.request.urlopen(urllib.request.Request(url, method='HEAD', headers={'User-Agent': 'layerland'}), timeout=20).close(); return False
        except urllib.error.HTTPError as e:
            if e.code in (403, 404): return True
            raise Fehler('Der Server mit den Baumhöhen antwortet gerade nicht richtig.')
        except OSError: raise Fehler('Der Server mit den Baumhöhen ist nicht erreichbar.')

    def cut(self, box: tuple, w: int, h: int) -> np.ndarray:
        """Ausschnitt in Web-Mercator, uint8 in Viertelmetern, Zeile 0 im Norden"""
        x0, y0, x1, y1 = box; welt = 40075016.68557849; s = welt / 2 ** self.Z
        if max(x1 - x0, y1 - y0) / 1.194 > self.GROB: raise Fehler('Der Ausschnitt ist dafür zu groß (höchstens etwa 10 km).')
        with self.lock:
            key = (*box, w, h)
            if key in self.merk: return self.merk[key]
            out = np.zeros((h, w), 'u1'); rx, ry = (x1 - x0) / w, (y1 - y0) / h
            for tx in range(math.floor((x0 + welt / 2) / s), math.floor((x1 + welt / 2) / s) + 1):
                for ty in range(max(0, math.floor((welt / 2 - y1) / s)), min(2 ** self.Z - 1, math.floor((welt / 2 - y0) / s)) + 1):
                    url = f'{self.quelle}{self.quadkey(tx % 2 ** self.Z, ty, self.Z)}.tif'
                    # Bildpunkte, deren Mitte in dieser Datei liegt
                    kx, ky = tx * s - welt / 2, welt / 2 - ty * s
                    c0, c1 = max(0, math.ceil((kx - x0) / rx - .5)), min(w, math.ceil((kx + s - x0) / rx - .5)); r0, r1 = max(0, math.ceil((y1 - ky) / ry - .5)), min(h, math.ceil((y1 - ky + s) / ry - .5))
                    if c1 <= c0 or r1 <= r0 or self.fehlt(url): continue
                    try:
                        with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_HTTP_TIMEOUT=60, GDAL_HTTP_MAX_RETRY=2, GDAL_CACHEMAX=64), rasterio.open(url if not url.startswith('http') else '/vsicurl/' + url) as ds:
                            p = ds.width / s; grob = rx * p
                            for a in range(r0, r1, 256):  # streifenweise, das schont den Speicher
                                b = min(r1, a + 256); win = rasterio.windows.Window((x0 + c0 * rx - kx) * p, (ky - y1 + a * ry) * p, (c1 - c0) * rx * p, (b - a) * ry * p).intersection(rasterio.windows.Window(0, 0, ds.width, ds.height))
                                t = ds.read(1, window=win, out_shape=(b - a, c1 - c0), out_dtype='f4', resampling=Resampling.average if grob > 1.3 else Resampling.bilinear)
                                out[a:b, c0:c1] = np.where((t > 0) & (t < 100), np.clip(t, 0, 63) * 4, 0)
                    except rasterio.errors.RasterioError: raise Fehler('Die Baumhöhen ließen sich nicht lesen. Bitte später noch einmal versuchen.')
            if len(self.merk) >= 4: self.merk.pop(next(iter(self.merk)))
            self.merk[key] = out; return out


class Teilabruf(io.RawIOBase):
    """Datei im Netz, von der nur die gebrauchten Stücke geladen werden (für Archive ganzer Länder)"""

    def __init__(self, url: str):
        self.url, self.pos = url, 0
        with self.hole(0, 0) as r:
            if r.status != 206: raise OSError('Teilabruf nicht möglich')
            self.size = int(r.headers['Content-Range'].split('/')[1])

    def hole(self, a: int, b: int): return urllib.request.urlopen(urllib.request.Request(self.url, headers={'User-Agent': 'layerland', 'Range': f'bytes={a}-{b}'}), timeout=60)
    def seekable(self): return True
    def readable(self): return True
    def tell(self): return self.pos
    def seek(self, o, w=0): self.pos = (0, self.pos, self.size)[w] + o; return self.pos

    def readinto(self, b):
        if self.pos >= self.size or not len(b): return 0
        with self.hole(self.pos, min(self.size, self.pos + len(b)) - 1) as r: d = r.read(len(b))
        b[:len(d)] = d; self.pos += len(d); return len(d)


LOD2_ST = 'https://www.geodatenportal.sachsen-anhalt.de/gfds_webshare/download/LVermGeo/Geodatenportal/Online-Bereitstellung-LVermGeo/3D/LoD2-%d.zip'
LOD2_HB = 'https://gdi2.geo.bremen.de/inspire/download/LoD/data/LOD2_CITYGML_%s.zip'
LOD2_SL = 'https://www.shop.lvgl.saarland.de/cloud/public.php/dav/files/NK8ndP55qAqGEZD/OD_Geb%%C3%%A4udemodelle_LoD2_gml_LK/%s_LOD2BWK_gml.zip'


class Gebaeude:
    """Amtliche Gebäude (LoD2) der Bundesländer in Kacheln. Behalten werden nur Grundrisse und Dachflächen, das ist etwa ein Hundertstel."""

    # Land: Art, Adresse(n), Kachelgröße in km, erste Kachel (West, Süd), letzte (Ost, Nord). Dieselben Werte stehen in src/lod2.ts.
    # gml = Datei je Kachel, zip = Archiv je Kachel, land = Archiv für das ganze Land oder einen Kreis, hessen = Archiv je Gemeinde
    LAENDER = {
        'NW': ('gml', 'https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/LoD2_32_{e}_{n}_1_NW.gml', 1, (280, 5577), (531, 5820)),
        'NI': ('gml', 'https://lod2.s3.eu-de.cloud-object-storage.appdomain.cloud/LoD2_32_{e}_{n}_1_ni.gml', 1, (340, 5683), (675, 5990)),
        'SH': ('gml', 'https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload/massen.php?file=LoD2_32_{e}_{n}_1_SH.xml&id=4&live=2024&km=32{e10}_{n10}', 1, (420, 5910), (655, 6105)),
        'RP': ('gml', 'https://geobasis-rlp.de/data/geb3dlo/current/gml/LoD2_32_{e}_{n}_2_RP.gml', 2, (290, 5420), (470, 5650)),
        'BY': ('gml', 'https://download1.bayernwolke.de/a/lod2/citygml/{e}_{n}.gml', 2, (494, 5230), (880, 5610)),
        'BW': ('zip', 'https://opengeodata.lgl-bw.de/data/lod2/LoD2_32_{e}_{n}_2_bw.zip', 2, (387, 5260), (613, 5520)),
        'SN': ('zip', 'https://geocloud.landesvermessung.sachsen.de/public.php/dav/files/AyJqXpJAZJXomCb/lod2_33{e}_{n}_2_sn_citygml.zip', 2, (276, 5554), (504, 5730)),
        'TH': ('zip', 'https://geoportal.geoportal-th.de/3dgebaeude/LoD2/LoD2_32_{e}_{n}_2_TH.zip', 2, (560, 5560), (760, 5726)),
        'BB': ('zip', 'https://data.geobasis-bb.de/geobasis/daten/3d_gebaeude/lod2_gml/lod2_33{e}-{n}.zip', 1, (245, 5660), (485, 5940)),
        'BE': ('zip', 'https://gdi.berlin.de/data/a_lod2/atom/LoD2_{e}_{n}.zip', 1, (368, 5798), (418, 5840)),
        'MV': ('zip', 'https://www.geodaten-mv.de/dienste/gebaeude_download?index=0&dataset=8397b554-5cb9-4274-8be8-c20490d9a6e8&file=lod2_33_{e}_{n}_2_gml.zip', 2, (200, 5880), (470, 6070)),
        'HH': ('land', ['https://daten-hamburg.de/opendata/3d_stadtmodell_lod2/LoD2-DE_HH_2026-04-28.zip'], 1, (460, 5915), (592, 5982)),
        'HB': ('land', [LOD2_HB % 'HB', LOD2_HB % 'BHV'], 2, (464, 5872), (502, 5942)),
        'ST': ('land', [LOD2_ST % i for i in (1, 2, 3, 4)], 2, (600, 5640), (790, 5890)),
        'SL': ('land', [LOD2_SL % k for k in ('MZG', 'SB', 'NK', 'SLS', 'SPK', 'WND')], 1, (304, 5440), (388, 5502)),
        'HE': ('hessen', 'https://gds.hessen.de/downloadcenter/{tag}/3D-Daten/3D-Geb%C3%A4udemodelle/3D-Geb%C3%A4udemodelle%20LoD2/{datei}', 1, (410, 5470), (590, 5725)),
    }
    WEG = re.compile(rb'<bldg:(WallSurface|ClosureSurface|OuterFloorSurface|OuterCeilingSurface|lod2TerrainIntersection|lod2Solid)\b')
    BLEIBT = re.compile(rb'<gml:posList\b[^<]*</gml:posList>|<gml:Polygon\b[^>]*>|</?bldg:(?:Building|BuildingPart|GroundSurface|RoofSurface)\b[^>]*>')
    KENNUNG = re.compile(rb' (?:gml:id|srsDimension)="[^"]*"'); PUNKT = re.compile(rb'<gml:posList>\s*([\d.]+) ([\d.]+)')
    ENDE = re.compile(rb'</(?:core:)?CityModel>')  # Bayern lässt den Vorsatz weg
    ALT = 180 * 86400; MAX = 3000  # nach einem halben Jahr neu laden; so viele Kacheln bleiben höchstens liegen

    def __init__(self, ordner: Path, laender: dict | None = None):
        self.ordner, self.laender, self.laden, self.schutz, self.inhalt, self.sperren = ordner, laender or self.LAENDER, threading.Semaphore(3), threading.Lock(), {}, {}

    def kuerzen(self, quelle, ziel):
        """Liest CityGML in großen Stücken; wegfallende Abschnitte werden übersprungen, ohne sie Zeile für Zeile anzusehen."""
        rest, weg, ganz = b'', b'', False
        while True:
            neu = quelle.read(1 << 20); b = rest + neu; pos = 0
            schluss = len(b) if not neu else b.rfind(b'\n') + 1  # nur ganze Zeilen
            while pos < schluss:
                if weg:
                    i = b.find(weg, pos, schluss)
                    if i < 0: pos = schluss; break
                    pos = i + len(weg); weg = b''
                m = self.WEG.search(b, pos, schluss); bis = m.start() if m else schluss
                for t in self.BLEIBT.finditer(b, pos, bis): ziel.write(self.KENNUNG.sub(b'', t[0]) + b'\n')
                if not m: ganz = ganz or self.ENDE.search(b, pos, schluss) is not None
                pos = bis
                if m: weg = b'</bldg:' + m[1] + b'>'
            rest = b[schluss:]
            if not neu: break
        if not ganz: raise Fehler('Die amtlichen Gebäude kamen unvollständig an.')

    @staticmethod
    def oeffne(url: str):
        """Antwort oder None, wenn es die Kachel nicht gibt"""
        try: r = urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'layerland'}), timeout=60)
        except urllib.error.HTTPError as f:
            if f.code == 404: return None
            raise
        if r.headers.get_content_type() == 'text/html':  # Schleswig-Holstein meldet Fehlendes so, andere eine Störung
            with r: text = r.read(3000)
            if b'konnte nicht heruntergeladen werden' in text: return None
            raise OSError('Webseite statt Daten')
        return r

    def aus_zip(self, url: str, ziel):
        r = self.oeffne(url)
        if r is None: return
        with r, tempfile.TemporaryFile() as t:
            shutil.copyfileobj(r, t, 1 << 20)
            with zipfile.ZipFile(t) as z:
                for i in z.infolist():
                    if i.filename.lower().endswith(('.gml', '.xml')):
                        with z.open(i) as f: self.kuerzen(f, ziel)

    def verzeichnis(self, url: str):
        """Archiv im Netz mit seinen Kacheln {(Ost, Nord): Dateiname}. Gelesen wird nur das Inhaltsverzeichnis."""
        with self.schutz:
            alt = self.inhalt.get(url)
            if alt and time.time() - alt[0] < 86400: return alt[1:]
            z = zipfile.ZipFile(io.BufferedReader(Teilabruf(url), 1 << 18)); l = z.infolist()
            if len(l) == 1 and l[0].filename.endswith('.zip') and l[0].compress_type == zipfile.ZIP_STORED: z = zipfile.ZipFile(io.BufferedReader(z.open(l[0]), 1 << 18))  # Bremen: Archiv im Archiv
            k = {(int(m[1]), int(m[2])): i.filename for i in z.infolist() if (m := re.search(r'_(\d{3})_(\d{4})_\d_\w+\.(?:gml|xml)$', i.filename))}
            if not k: raise OSError('Archiv ohne Kacheln')
            self.inhalt[url] = (time.time(), k, z, threading.Lock()); return self.inhalt[url][1:]

    def aus_land(self, urls: list, e: int, n: int, ziel):
        for url in urls:  # an Kreisgrenzen steht eine Kachel in mehreren Archiven
            k, z, lock = self.verzeichnis(url)
            if (e, n) in k:
                with lock, tempfile.TemporaryFile() as t:
                    try:
                        with z.open(k[e, n]) as f: shutil.copyfileobj(f, t, 1 << 20)
                    except Exception: self.inhalt.pop(url, None); raise  # Datei wurde ausgetauscht: nächstes Mal neu lesen
                    t.seek(0); self.kuerzen(t, ziel)

    def aus_hessen(self, vorlage: str, e: int, n: int, ziel):
        liste = json.loads((HERE / 'hessen_lod2.json').read_text(encoding='utf-8')); x, y = e * 1000, n * 1000
        for name, (x0, y0, x1, y1) in liste.items():
            if x0 >= x + 1000 or x1 <= x or y0 >= y + 1000 or y1 <= y: continue
            ganz = self.ablage('HEg_' + hashlib.sha1(name.encode()).hexdigest()[:16], lambda t: self.aus_zip(vorlage.format(tag=time.strftime('%Y%m%d'), datei=quote(name)), t))
            with gzip.open(ganz) as f:  # aus der Gemeinde nur die Gebäude, die in dieser Kachel beginnen
                haus, hier = [], None
                for z in f:
                    if z.startswith(b'<bldg:Building>'): haus, hier = [], None
                    haus.append(z)
                    if hier is None and (m := self.PUNKT.match(z)): hier = x <= float(m[1]) < x + 1000 and y <= float(m[2]) < y + 1000
                    if z.startswith(b'</bldg:Building>'):
                        if hier: ziel.writelines(haus)
                        haus = []

    def ablage(self, name: str, fuelle) -> Path:
        """Gepackte Datei aus der Ablage; `fuelle` schreibt sie, wenn sie fehlt oder alt ist"""
        datei = self.ordner / f'{name}.gml.gz'
        with self.schutz: sperre = self.sperren.setdefault(name, threading.Lock())
        with sperre:
            alt = datei.exists()
            if alt and time.time() - datei.stat().st_mtime < self.ALT: return datei
            self.ordner.mkdir(exist_ok=True); fd, tmp = tempfile.mkstemp(dir=self.ordner, suffix='.teil')
            try:
                with os.fdopen(fd, 'wb') as roh, gzip.GzipFile(fileobj=roh, mode='wb', compresslevel=6) as ziel: fuelle(ziel)
                os.replace(tmp, datei)
            except (OSError, http.client.HTTPException, zipfile.BadZipFile, zlib.error, Fehler) as f:
                print(f'Amtliche Gebäude {name}: {type(f).__name__} {f}', file=sys.stderr, flush=True)
                if alt: return datei
                raise f if isinstance(f, Fehler) else Fehler('Der Server mit den amtlichen Gebäuden ist nicht erreichbar.')
            finally: Path(tmp).unlink(missing_ok=True)
            return datei

    def kachel(self, land: str, e: int, n: int) -> bytes:
        """gzip-gepackt; leer, wo es keine Kachel gibt"""
        art, url, km, von, bis = self.laender.get(land) or (None,) * 5
        if not art or not (von[0] <= e <= bis[0] and von[1] <= n <= bis[1]) or (e - von[0]) % km or (n - von[1]) % km: raise Fehler('Ungültige Anfrage.')
        def fuelle(ziel):
            if art == 'land': return self.aus_land(url, e, n, ziel)
            if art == 'hessen': return self.aus_hessen(url, e, n, ziel)
            u = url.format(e=e, n=n, e10=e // 10 * 10, n10=n // 10 * 10)
            if art == 'zip': return self.aus_zip(u, ziel)
            r = self.oeffne(u)
            if r is not None:
                with r: self.kuerzen(r, ziel)
        with self.laden:
            b = self.ablage(f'{land}_{e}_{n}', fuelle).read_bytes()
            for d in sorted(self.ordner.glob('*.gml.gz'), key=lambda d: d.stat().st_mtime)[:-self.MAX]: d.unlink(missing_ok=True)
            return b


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


def handler(bestand: Bestand, page: Path, messung: Messung, baeume: Baumhoehen | None = None, gebaeude: Gebaeude | None = None):
    baeume = baeume or Baumhoehen(); gebaeude = gebaeude or Gebaeude(bestand.root / '.gebaeude')

    class H(BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def log_message(self, fmt, *a):
            if len(a) > 1 and str(a[1]).startswith(('4', '5')): super().log_message(fmt, *a)

        def send(self, code: int, body: bytes, kind: str, packed: bool = False):
            self.send_response(code); self.send_header('Content-Type', kind); self.send_header('Content-Length', str(len(body)))
            if packed: self.send_header('Content-Encoding', 'gzip')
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
            m = re.fullmatch(r'/api/gebaeude/([A-Z]{2})_(\d{3})_(\d{4})', u.path)
            if m: return self.send(200, gebaeude.kachel(m[1], int(m[2]), int(m[3])), 'application/gml+xml', True)
            m = re.fullmatch(r'/api/(?:(?:dem|unsicher)/([0-9a-f]{10})|baeume)', u.path)
            if m:
                q = parse_qs(u.query)
                try: box = tuple(float(q[k][0]) for k in ('x0', 'y0', 'x1', 'y1')); w, h = int(q['w'][0]), int(q['h'][0])
                except (KeyError, ValueError): raise Fehler('Ungültige Anfrage.')
                if not (all(map(math.isfinite, box)) and box[0] < box[2] and box[1] < box[3] and 1 <= w <= 6000 and 1 <= h <= 6000): raise Fehler('Ungültiger Ausschnitt.')
                if not m[1]:
                    if w > 3000 or h > 3000: raise Fehler('Ungültiger Ausschnitt.')
                    return self.send(200, baeume.cut(box, w, h).tobytes(), 'application/octet-stream')
                return self.send(200, bestand.cut(m[1], box, w, h, u.path.startswith('/api/unsicher/')).astype('<f4').tobytes(), 'application/octet-stream')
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
