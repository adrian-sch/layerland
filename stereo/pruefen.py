"""Vergleich mit amtlichen Höhen (Mapterhorn). Nur zum Entwickeln."""
import concurrent.futures as cf, io, json, math, urllib.request
import numpy as np
from PIL import Image
from pmtiles.reader import Reader
from pyproj import Transformer
from scipy import ndimage as nd


def referenz(url, epsg, X0, Y1, M, z=14):
    def get(o, n): return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'pmtiles-client/1.0', 'Range': f'bytes={o}-{o + n - 1}'}), timeout=60).read()
    r = Reader(get); r.header(); xs, ys = np.meshgrid(X0 + (np.arange(M * 2) + .5) * 5, Y1 - (np.arange(M * 2) + .5) * 5); lo, la = Transformer.from_crs(epsg, 4326, always_xy=True).transform(xs, ys)
    S = 512 * 2 ** z; px = (lo + 180) / 360 * S; py = (1 - np.arcsinh(np.tan(np.radians(la))) / np.pi) / 2 * S; x0, x1, y0, y1 = int(px.min() - 2) // 512, int(px.max() + 2) // 512, int(py.min() - 2) // 512, int(py.max() + 2) // 512
    out = np.full(((y1 - y0 + 1) * 512, (x1 - x0 + 1) * 512), np.nan, 'f4')
    def t(q):
        b = r.get(z, *q)
        if b: a = np.asarray(Image.open(io.BytesIO(b)).convert('RGB')).astype('f8'); out[(q[1] - y0) * 512:(q[1] - y0 + 1) * 512, (q[0] - x0) * 512:(q[0] - x0 + 1) * 512] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    with cf.ThreadPoolExecutor(6) as ex: list(ex.map(t, [(x, y) for x in range(x0, x1 + 1) for y in range(y0, y1 + 1)]))
    R = nd.map_coordinates(out, [py - y0 * 512 - .5, px - x0 * 512 - .5], order=1); return R.reshape(M, 2, M, 2).mean((1, 3))


def guete(q, R, sl):
    """Kennzahlen je Hangklasse und für falsche Nadeln"""
    e = q - R; e = e - np.median(e[sl < 30]); o = {}
    for t, m in (('alles', sl >= 0), ('steil', sl > 55)): o[t] = (float(np.sqrt((e[m] ** 2).mean())), float(np.median(abs(e[m]))), 100 * float((abs(e[m]) > 50).mean()))
    top = lambda z: z - nd.grey_opening(z, footprint=np.hypot(*np.mgrid[-7:8, -7:8]) < 7.5)  # Spitzen schmaler als 150 m
    a, b = top(q), top(R); o['nadel_falsch'] = float(1e3 * ((a > 60) & (nd.maximum_filter(b, 9) < 40)).mean()); o['nadel_fehlt'] = float(1e3 * ((b > 60) & (nd.maximum_filter(a, 9) < 40)).mean()); return o


def zeile(n, o): return f"{n:26s} alles RMSE {o['alles'][0]:5.1f} med {o['alles'][1]:4.1f} >50m {o['alles'][2]:4.1f}% | steil RMSE {o['steil'][0]:5.1f} med {o['steil'][1]:4.1f} >50m {o['steil'][2]:4.1f}% | Nadeln falsch {o['nadel_falsch']:.2f} fehlen {o['nadel_fehlt']:.2f} ‰"
