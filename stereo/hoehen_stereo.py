#!/usr/bin/env python3
"""Höhenmodell aus frei verfügbaren Sentinel-2-Bildern messen und für Layerland ablegen.

    python hoehen_stereo.py "Fitz Roy" -49.2715 -73.0435 --km 8

Schreibt <name>.tif und <name>.json in den Datenordner. Geeignet für steile Berge ohne amtliche Daten.
"""
import argparse, json, os, re, shutil, signal, sys, tempfile, time
from pathlib import Path

import cv2, numpy as np, rasterio
from rasterio.transform import from_origin
from scipy import ndimage as nd

sys.path.insert(0, str(Path(__file__).resolve().parent))
import daten, messen
from daten import RAND, Abbruch

KERN, SAUM = 500, 50  # Kachelgröße in Bildpunkten, begrenzt den Speicherbedarf; auf kleinen Rechnern halbiert
VORWISSEN = .08       # so viel Ähnlichkeit muss für eine Abweichung vom Grundmodell mehr da sein


def kachel(d, use, r0, c0, h, w):
    """Drei Durchgänge: erst grob über dem Grundmodell, dann zweimal über dem eigenen Ergebnis mit kleinerem Fenster"""
    D0 = d['dem'][r0:r0 + h, c0:c0 + w]
    def lauf(b, H, sig, teile):
        V = messen.volumen(d, use, b, H, sig=sig, teile=teile, ecke=(r0, c0)); u = np.abs((b - D0)[..., None] + H.astype('f4')); bonus = VORWISSEN * np.exp(-(u / 20) ** 2); del u
        z, c = messen.waehlen(V.mean(0) + bonus, H); return z + b, c, V, bonus
    z = lauf(D0, np.arange(-400, 901, 12.5), 1.5, 1)[0]
    H = np.arange(-300, 301, 10.)
    b = nd.gaussian_filter(cv2.medianBlur(z.astype('f4'), 5), 1.5).astype('f4'); z = lauf(b, H, 1., 1)[0]
    b = nd.gaussian_filter(cv2.medianBlur(z.astype('f4'), 3), 1.).astype('f4'); z, c, V, bonus = lauf(b, H, .8, 2)
    za, zb = (messen.waehlen(v + bonus, H)[0] for v in V); return z, c, np.abs(za - zb)


def messung(d, log=lambda s, f=0: print(s), use=None):
    N = len(d['dem']); M = N - 2 * RAND; use = messen.paare(d) if use is None else use
    if len(use) < 8: raise Abbruch(f'Nur {len(use)} passende Bildpaare, nötig sind mindestens 8.')
    Z = np.zeros((M, M), 'f4'); C = Z.copy(); U = Z.copy(); n = max(1, round(M / KERN)); g = np.linspace(0, M, n + 1).astype(int)
    for i in range(n):
        for j in range(n):
            r0, r1, c0, c1 = max(0, g[i] - SAUM), min(M, g[i + 1] + SAUM), max(0, g[j] - SAUM), min(M, g[j + 1] + SAUM)
            t = kachel(d, use, RAND + r0, RAND + c0, r1 - r0, c1 - c0); s = np.s_[g[i]:g[i + 1], g[j]:g[j + 1]]; k = np.s_[g[i] - r0:g[i + 1] - r0, g[j] - c0:g[j + 1] - c0]
            for A, a in zip((Z, C, U), t): A[s] = a[k]
            log(f'Teil {i * n + j + 1} von {n * n} gemessen', (i * n + j + 1) / (n * n))
    return Z, C, U, len(use)


def putzen(Z, U, D0):
    """Unsichere schmale Spitzen und Löcher entfernen, ruhiges Gelände beruhigen. Rückgabe: Höhe, Zahl entfernter Stellen"""
    K = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)); z = cv2.medianBlur(Z.astype('f4'), 3); weg = 0; loch = np.zeros(z.shape, bool)
    for zeichen in (1, -1):
        q = zeichen * z; basis = cv2.morphologyEx(q, cv2.MORPH_OPEN, K); lab, n = nd.label(q - basis > 40)
        if not n: continue
        ix = np.arange(1, n + 1); groesse = nd.sum(lab > 0, lab, ix); streit = nd.median(U, lab, ix); hoch = nd.maximum(q - basis, lab, ix)
        # Echte Nadeln sehen beide Bildhälften gleich; sehr schlanke, hohe Gebilde sind mit 10-m-Bildern nicht messbar
        raus = (streit > 12) | (groesse < 5) | ((zeichen < 0) & (streit > 6)) | (hoch > 45 * np.sqrt(groesse)); weg += int(raus.sum()); loch |= np.isin(lab, ix[raus])
    # Entferntes aus dem Rand glatt füllen, sonst bleiben Stufen in den Wänden
    if loch.any():
        loch = nd.binary_dilation(loch); i = nd.distance_transform_edt(loch, return_distances=False, return_indices=True); z = z[tuple(i)]
        for _ in range(300): z = np.where(loch, nd.uniform_filter(z, 3), z)
    e = z - D0; ruhig = nd.gaussian_filter((np.abs(e) > 25).astype('f4'), 3); ruhig = np.clip(1 - ruhig / .25, 0, 1) * np.exp(-(e / 25) ** 2)  # beide Modelle einig: mitteln
    glatt = nd.gaussian_filter(e, 1.5); return (z * (1 - ruhig) + (D0 + .4 * glatt) * ruhig).astype('f4'), weg


KANAELE = {'nir': 'Infrarot', 'red': 'Rot', 'green': 'Grün'}


def gruendlich(d, log=lambda s, f=0: print(s), ordner=None):
    """In drei Farbkanälen nacheinander messen und verbinden. Rückgabe wie eine Messung, die Höhe schon geputzt"""
    D0 = d['dem'][RAND:-RAND, RAND:-RAND]; erste = messen.paare(d, ordner=ordner); F, U, weg = [], [], 0
    for i, (k, name) in enumerate(KANAELE.items()):
        use = erste if k == 'nir' else messen.paare_in(d, erste, k, ordner)
        if k != 'nir' and len(use) < 8: log(f'{name}: zu wenige Bildpaare, Kanal entfällt', (i + 1) / 3); continue
        z, _, u, _ = messung(d, lambda s, f: log(f'{name}: {s}', (i + f) / 3), use); f, w = putzen(z, u, D0); F.append(f); U.append(u); weg += w
    f, u = verbinden(F, U); return f, u, len(erste), weg, len(F)


def verbinden(F, U):
    """Median der Kanäle. Unsicher ist, wo die Bildhälften oder die Kanäle sich widersprechen; dort wird geglättet"""
    F, U = np.stack(F), np.stack(U); schlecht = (U > 40) & (U <= 40).any(0); V = np.where(schlecht, np.nan, F)
    z = np.nanmedian(V, 0); streit = np.nanmedian(np.abs(V - z), 0); u = np.maximum(np.median(U, 0), streit)
    return kappen(beruhigen(z, streit)), u.astype('f4')


def beruhigen(z, streit):
    """Unruhige Stellen aus der verlässlicheren Umgebung glätten"""
    w = np.exp(-(nd.gaussian_filter(streit, 2.5) / 12) ** 2) + .02; g = nd.gaussian_filter(z * w, 3.3) / nd.gaussian_filter(w, 3.3)
    a = nd.gaussian_filter(np.clip(1 - w, 0, 1), 1.9); return (z * (1 - a) + g * a).astype('f4')


def kappen(z):
    """Spitzen und Löcher schmaler als rund 110 m auf höchstens 150 m begrenzen"""
    K = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (11, 11))
    for s in (1, -1): o = cv2.morphologyEx(s * z, cv2.MORPH_OPEN, K); t = s * z - o; z = (s * (o + np.where(t > 90, 90 + 60 * np.tanh((t - 90) / 120), t))).astype('f4')
    return z


def main():
    a = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); a.add_argument('name'); a.add_argument('lat', type=float); a.add_argument('lon', type=float)
    a.add_argument('--km', type=float, default=8, help='Kantenlänge, 3 bis 14 km'); a.add_argument('--daten', type=Path, default=Path(__file__).resolve().parent.parent / 'server' / 'daten'); a.add_argument('--kerne', type=int, default=3); a.add_argument('--gruendlich', action='store_true', help='Versuch: in drei Farbkanälen messen und den Median nehmen. Dauert etwa dreimal so lange und ist nicht überall genauer, siehe PLAN-hoehenquellen.md'); a.add_argument('--fortschritt', action='store_true', help='Zeilen „@Anteil Text“ für den Server ausgeben')
    o = a.parse_args()
    if not (3 <= o.km <= 14 and abs(o.lat) < 80 and abs(o.lon) <= 180): a.error('Koordinaten oder --km außerhalb des erlaubten Bereichs')
    messen.KERNE = o.kerne; cv2.setNumThreads(1); import numba; numba.set_num_threads(min(o.kerne, numba.config.NUMBA_NUM_THREADS)); t = time.time()
    ziel = o.daten / (re.sub(r'[^\w-]+', '_', o.name).strip('_') + '_stereo.tif')
    if ziel.exists(): print(f'{ziel.name} gibt es schon, bitte umbenennen oder löschen.'); return 1
    melden = lambda s, f=0.: print(f'@{f:.3f} {s}' if o.fortschritt else s, flush=True)
    if hasattr(os, 'nice'): os.nice(10)  # andere Programme gehen vor
    if hasattr(os, 'sysconf') and os.sysconf('SC_PHYS_PAGES') * os.sysconf('SC_PAGE_SIZE') < 6e9: global KERN; KERN = 250
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(143))  # beim Abbrechen noch aufräumen
    o.daten.mkdir(parents=True, exist_ok=True)
    for alt in o.daten.glob('.bilder_*'):
        if time.time() - alt.stat().st_mtime > 86400: shutil.rmtree(alt, ignore_errors=True)  # Rest eines abgestürzten Laufs
    try:
        # Bilder auf der Platte statt im Arbeitsspeicher, nicht in /tmp: das liegt auf manchen Systemen im Speicher
        with tempfile.TemporaryDirectory(dir=o.daten, prefix='.bilder_', ignore_cleanup_errors=True) as ort:
            melden('Satellitenbilder laden', .02); d = daten.laden(o.lat, o.lon, o.km, log=lambda s: melden(s, .1)); melden('Bilder zum Messen laden', .12); stand = lambda s, f: melden(s, .2 + .75 * f); D0 = d['dem'][RAND:-RAND, RAND:-RAND]
            if o.gruendlich: f, U, n, weg, kanaele = gruendlich(d, stand, ort)
            else: use = messen.paare(d, ordner=ort); Z, _, U, n = messung(d, stand, use); f, weg = putzen(Z, U, D0); kanaele = 1; del use
            d.pop('bilder')
    except Abbruch as e: print(e, flush=True); return 1
    T = from_origin(d['X0'] + RAND * 10, d['Y1'] - RAND * 10, 10, 10); P = dict(driver='GTiff', width=len(f), height=len(f), count=1, dtype='float32', crs=f"EPSG:{d['epsg']}", transform=T, compress='deflate', predictor=3, tiled=True)
    # Unter verstecktem Namen schreiben, damit niemand eine halbe Datei liest
    roh = ziel.with_name('.' + ziel.name)
    with rasterio.open(roh, 'w', **P) as q: q.write(f, 1)
    # Unsicherheit daneben, aber nicht als Höhenquelle (Endung .unsicher)
    with rasterio.io.MemoryFile() as m:
        with m.open(**P) as q: q.write(U, 1)
        ziel.with_suffix('.unsicher').write_bytes(m.read())
    ziel.with_suffix('.json').write_text(json.dumps({'name': f'{o.name} (Stereo)', 'art': 'stereo', 'lizenz': 'enthält veränderte Copernicus-Sentinel-Daten und Copernicus DEM GLO-30', 'aufloesung': 10, 'bildpaare': n, 'kanaele': kanaele, 'basis': round(d['basis'], 3), 'unsicher_prozent': round(100 * float((U > 15).mean()), 1)}, ensure_ascii=False, indent=1), 'utf-8')
    roh.replace(ziel)
    print(f'{ziel.name}: {n} Bildpaare{f', {kanaele} Farbkanäle' if kanaele > 1 else ''}, Höhen {f.min():.0f} bis {f.max():.0f} m, {weg} unglaubwürdige Spitzen oder Löcher entfernt, {100 * (U > 15).mean():.1f} % unsicher, {time.time() - t:.0f} s'); return 0


if __name__ == '__main__': sys.exit(main())
