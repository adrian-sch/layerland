"""Höhen aus zwei Blickrichtungen: Ebenen durchprobieren, Ähnlichkeit vieler Bildpaare mitteln, glatte Fläche suchen."""
import concurrent.futures as cf, datetime as dt
import cv2, numpy as np
from scipy import ndimage as nd
from skimage.registration import phase_cross_correlation

from daten import RAND, blick
from sgm import sgm

KERNE = 3


def log_bild(g): return np.log(np.maximum(g['n'].astype('f4'), 150))


def paare(d, n=36, je=2, dt_max=18, dsel=5, dsaz=9):
    """Bildpaare mit ähnlicher Sonne und Schneelage; Restversatz zwischen den Bildern wird bestimmt."""
    a, b = d['bahnen']; tag = lambda g: dt.date(int(g['tag'][:4]), int(g['tag'][4:6]), int(g['tag'][6:8])); hp = lambda x: x - nd.gaussian_filter(x, 12)
    A, B = ([g for g in d['bilder'] if g['bahn'] == o] for o in (a, b))
    c = sorted(((abs((tag(p) - tag(q)).days), i, j) for i, p in enumerate(A) for j, q in enumerate(B) if abs(p['sel'] - q['sel']) < dsel and abs(p['saz'] - q['saz']) < dsaz), key=lambda q: q[0])
    ca, cb, use, im = {}, {}, [], {}
    for t, i, j in c:
        if t > dt_max or len(use) >= n: break
        if ca.get(i, 0) >= je or cb.get(j, 0) >= je: continue
        P, Q = (im.setdefault((o, k), log_bild(G[k])) for o, G, k in ((a, A, i), (b, B, j)))
        s = phase_cross_correlation(hp(P), hp(Q), upsample_factor=20)[0]
        if abs(s).max() < 1.5: use.append((A[i], B[j], P, Q, s)); ca[i] = ca.get(i, 0) + 1; cb[j] = cb.get(j, 0) + 1
    return use


def volumen(d, use, basis, H, sig=1.5, ecke=(RAND, RAND), eps=.002, teile=2):
    """Ähnlichkeit (NCC) je Punkt und Höhe über `basis`; getrennt für `teile` unabhängige Bildgruppen"""
    h, w = basis.shape; h90 = nd.gaussian_filter(d['dem'], 3.5); yy, xx = np.mgrid[ecke[0]:ecke[0] + h, ecke[1]:ecke[1] + w].astype('f4')
    rm = lambda A, y, x: cv2.remap(A, x.astype('f4'), y.astype('f4'), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE); gf = lambda x: cv2.GaussianBlur(x, (0, 0), sig)

    def eins(h):
        acc = np.zeros((teile, *basis.shape), 'f4'); ort = {}; bild = {}
        for i, (a, b, A, B, s) in enumerate(use):
            for g in (a, b):
                if g['bahn'] not in ort:
                    k = blick(g['vaz'], g['vin']); y, x = yy, xx
                    # Die Bilder sind mit dem groben Modell entzerrt: dessen Höhe am Bildort abziehen
                    for _ in range(4): e = basis + h - rm(h90, y, x); y, x = yy + k[0] * e, xx + k[1] * e
                    ort[g['bahn']] = y, x
            def hol(g, I, s):
                if (g['id'], s) not in bild:
                    y, x = ort[g['bahn']]; P = rm(I, y - s[0], x - s[1]); m = gf(P); bild[g['id'], s] = P, m, gf(P * P) - m * m + eps
                return bild[g['id'], s]
            P, mp, vp = hol(a, A, (0, 0)); Q, mq, vq = hol(b, B, tuple(s)); acc[i % teile] += (gf(P * Q) - mp * mq) / np.sqrt(vp * vq)
        return acc / np.array([max(1, len(use[i::teile])) for i in range(teile)])[:, None, None]
    with cf.ThreadPoolExecutor(KERNE) as ex: return np.stack(list(ex.map(eins, H)), -1)


def waehlen(V, H, a=.10, b=1.3):
    S = sgm((1 - V).astype('f4'), a, b); k = np.clip(S.argmin(-1), 1, len(H) - 2); g = lambda q: np.take_along_axis(S, (k + q)[..., None], -1)[..., 0]; l, m, r = g(-1), g(0), g(1)
    return (H[k] + (H[1] - H[0]) * np.clip((l - r) / (2 * (l + r - 2 * m) + 1e-6), -.5, .5)).astype('f4'), np.take_along_axis(V, k[..., None], -1)[..., 0]
