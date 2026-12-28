"""Satellitenbilder und 30-m-Grundmodell für einen Ort laden (frei, ohne Anmeldung)."""
import collections, concurrent.futures as cf, json, os, time, urllib.request
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR', GDAL_CACHEMAX='64', GDAL_HTTP_TIMEOUT='240', GDAL_HTTP_CONNECTTIMEOUT='15', GDAL_HTTP_LOW_SPEED_TIME='25', GDAL_HTTP_LOW_SPEED_LIMIT='2000', GDAL_HTTP_MAX_RETRY='3', GDAL_HTTP_RETRY_DELAY='1', CPL_VSIL_CURL_NON_CACHED='/vsicurl/https://sentinel-cogs.s3', AWS_NO_SIGN_REQUEST='YES')
import numpy as np, rasterio
from pyproj import Transformer
from rasterio.transform import from_origin
from rasterio.warp import Resampling, reproject, transform_bounds
from scipy import ndimage as nd
from rasterio.windows import Window, from_bounds

RAND = 130  # Bildpunkte außen herum, damit Blickwinkel und Filter Platz haben
STAC = 'https://earth-search.aws.element84.com/v1/search'


class Abbruch(Exception):
    """verständliche Meldung statt Fehlerliste"""


def suche(lat, lon, von='2021-04-01', wolken=45):
    b = {'collections': ['sentinel-2-l2a'], 'intersects': {'type': 'Point', 'coordinates': [lon, lat]}, 'datetime': von + 'T00:00:00Z/..', 'query': {'eo:cloud_cover': {'lt': wolken}}, 'limit': 250}
    out = []
    while True:
        r = json.load(urllib.request.urlopen(urllib.request.Request(STAC, json.dumps(b).encode(), {'Content-Type': 'application/json'}), timeout=60)); out += r['features']
        n = [l for l in r['links'] if l['rel'] == 'next']
        if not n or not r['features'] or len(out) > 1500: return out
        b = n[0].get('body', b)


def blick(vaz, vin):
    """Versatz in Bildpunkten (Zeile, Spalte) je Meter Höhe"""
    return -np.tan(np.radians(vin)) * np.array([-np.cos(np.radians(vaz)), np.sin(np.radians(vaz))]) / 10


def grundmodell(lat, lon, epsg, X0, Y1, N):
    """Copernicus GLO-30 auf das Arbeitsraster. Jede Kachel einzeln, damit kein Versatz durch gerundete Ausschnitte entsteht."""
    g = (N / 200 + 1) / 111; k = g / np.cos(np.radians(lat)); dem = np.full((N, N), np.nan, 'f4')
    for la in range(int(np.floor(lat - g)), int(np.floor(lat + g)) + 1):
        for lo in range(int(np.floor(lon - k)), int(np.floor(lon + k)) + 1):
            n = f"Copernicus_DSM_COG_10_{'S' if la < 0 else 'N'}{abs(la):02d}_00_{'W' if lo < 0 else 'E'}{abs(lo):03d}_00_DEM"
            try:
                with rasterio.open(f'/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif') as d:
                    w = from_bounds(*transform_bounds(f'EPSG:{epsg}', 'EPSG:4326', X0, Y1 - N * 10, X0 + N * 10, Y1), d.transform)
                    r0, c0 = max(0, int(w.row_off) - 6), max(0, int(w.col_off) - 6); r1, c1 = min(d.height, int(w.row_off + w.height) + 7), min(d.width, int(w.col_off + w.width) + 7)
                    if r1 <= r0 or c1 <= c0: continue
                    win = Window(c0, r0, c1 - c0, r1 - r0); teil = np.full((N, N), np.nan, 'f4')
                    reproject(d.read(1, window=win), teil, src_transform=d.window_transform(win), src_crs='EPSG:4326', dst_transform=from_origin(X0, Y1, 10, 10), dst_crs=f'EPSG:{epsg}', dst_nodata=np.nan, resampling=Resampling.cubic)
                    dem = np.where(np.isnan(dem), teil, dem)
            except rasterio.errors.RasterioIOError: continue  # reine Meereskacheln gibt es nicht
    if np.isnan(dem).any(): i = nd.distance_transform_edt(np.isnan(dem), return_distances=False, return_indices=True); dem = dem[tuple(i)]
    return dem


def fenster(h, B, n, versuche=3, pause=4):
    """Ausschnitt eines Bildes laden. Der Bilderserver stockt manchmal minutenlang, deshalb mehrere Versuche"""
    for i in range(versuche):
        try:
            with rasterio.open(h) as d: return d.read(1, window=from_bounds(*B, d.transform), out_shape=(n, n), boundless=True, fill_value=0)
        except rasterio.errors.RasterioIOError:
            if i == versuche - 1: raise
            time.sleep(pause * (i + 1))


def auslagern(a, ordner, name):
    """Bild als Datei ablegen und nur einblenden: der Rechner lädt gerade gebrauchte Teile und kann sie jederzeit verwerfen"""
    if ordner is None: return a
    p = os.path.join(ordner, name + '.npy'); np.save(p, a); return np.load(p, mmap_mode='r')


def kanal(d, bilder, name, ordner=None):
    """Aufnahmen in einem Farbkanal (nir, red, green) laden, als {id: Aufnahme}; nicht lesbare fehlen"""
    def eins(g):
        try: return g['id'], dict(g, n=auslagern(fenster(g['kanal'][name], d['B'], len(d['dem'])), ordner, f"{name}_{g['id']}"))
        except Exception as e: fehler.append(f'{type(e).__name__}: {e.__cause__ or e}'[:160]); return None
    fehler = []
    with cf.ThreadPoolExecutor(4) as ex: out = dict(r for r in ex.map(eins, {g['id']: g for g in bilder}.values()) if r)
    if fehler: print(f'{len(fehler)} Bilder ({name}) nicht lesbar, zum Beispiel: {fehler[0]}', flush=True)
    return out


def laden(lat, lon, km, je_bahn=130, log=print):
    """Klare Aufnahmen und Grundmodell; die Bilder selbst lädt erst die Paarauswahl"""
    F = suche(lat, lon)
    if not F: raise Abbruch('Für diesen Ort gibt es keine Satellitenbilder.')
    code = lambda f: int(str(f['properties'].get('proj:epsg') or f['properties']['proj:code']).split(':')[-1]); bahn = lambda f: f['properties']['s2:product_uri'][33:37]
    epsg = collections.Counter(map(code, F)).most_common(1)[0][0]; F = [f for f in F if code(f) == epsg]
    winkel, by = {}, {}
    for f in F:
        p = f['properties']; k = (bahn(f), p['s2:product_uri'][11:19])
        if p.get('view:azimuth') is not None: winkel.setdefault((p['s2:product_uri'][38:44], k[0]), (p['view:azimuth'], p['view:incidence_angle']))
        if k not in by or p['eo:cloud_cover'] < by[k]['properties']['eo:cloud_cover']: by[k] = f
    tage = collections.Counter(k[0] for k in by); bahnen = [b for b in tage if tage[b] >= 6]
    if len(bahnen) < 2: raise Abbruch('Der Satellit sieht diesen Ort nur aus einer Umlaufbahn. Eine Stereomessung ist hier nicht möglich.')
    w = {b: next((v for (t, q), v in winkel.items() if q == b), None) for b in bahnen}
    paare = [(float(np.hypot(*(blick(*w[a]) - blick(*w[b])))) * 10, a, b) for i, a in enumerate(bahnen) for b in bahnen[i + 1:] if w[a] and w[b]]
    if not paare: raise Abbruch('Zu den Bildern fehlen die Blickwinkel.')
    basis, a, b = max(paare, key=lambda q: q[0] * min(1, min(tage[q[1]], tage[q[2]]) / 25))
    if basis < .1: raise Abbruch(f'Die Blickwinkel liegen zu nah beieinander (Basis/Höhe {basis:.2f}, nötig ist mindestens 0,10).')
    log(f'Umlaufbahnen {a} und {b}, Basis/Höhe {basis:.2f}, Tage {tage[a]} und {tage[b]}')
    M = int(km * 50) * 2; N = M + 2 * RAND; tr = Transformer.from_crs(4326, epsg, always_xy=True); cx, cy = tr.transform(lon, lat)
    X0, Y1 = round(cx / 10) * 10 - N * 5, round(cy / 10) * 10 + N * 5; B = (X0, Y1 - N * 10, X0 + N * 10, Y1)
    L = [(k, f) for o in (a, b) for k, f in sorted((q for q in by.items() if q[0][0] == o), key=lambda q: q[1]['properties']['eo:cloud_cover'])[:je_bahn]]

    def eins(q):
        (o, tag), f = q
        try:
            s = fenster(f['assets']['scl']['href'], B, N // 2); r = RAND // 2; schlecht = np.isin(s, [0, 1, 3, 8, 9, 10])[r:-r, r:-r].mean()
            if schlecht > .12: return None
            p = f['properties']; v = winkel.get((p['s2:product_uri'][38:44], o), w[o])
            return dict(id=f['id'], tag=tag, bahn=o, saz=p['view:sun_azimuth'], sel=p['view:sun_elevation'], vaz=p.get('view:azimuth', v[0]), vin=p.get('view:incidence_angle', v[1]), kanal={c: f['assets'][c]['href'] for c in ('nir', 'red', 'green') if c in f['assets']})
        except Exception as e: return f'{type(e).__name__}: {e}'[:120]
    with cf.ThreadPoolExecutor(16) as ex: R = list(ex.map(eins, L))
    G = [r for r in R if isinstance(r, dict)]; E = [r for r in R if isinstance(r, str)]; z = collections.Counter(g['bahn'] for g in G)
    log(f'{len(L)} Bilder geprüft, klar: {dict(z)}' + (f', {len(E)} Lesefehler ({E[0]})' if E else ''))
    if min(z[a], z[b]) < 5: raise Abbruch('Es gibt zu wenige wolkenfreie Bilder.')
    dem = grundmodell(lat, lon, epsg, X0, Y1, N)
    return dict(bilder=G, dem=dem, epsg=epsg, X0=X0, Y1=Y1, B=B, bahnen=(a, b), basis=basis)
