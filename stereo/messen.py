"""Höhen aus zwei Blickrichtungen: Ebenen durchprobieren, Ähnlichkeit vieler Bildpaare mitteln, glatte Fläche suchen."""
import concurrent.futures as cf, datetime as dt
import cv2, numpy as np
from scipy import ndimage as nd
from skimage.registration import phase_cross_correlation

from daten import RAND, auslagern, blick, kanal
from sgm import sgm

KERNE = 3


def log_bild(g): return np.log(np.maximum(g['n'].astype('f4'), 150))


HP = lambda x: x - nd.gaussian_filter(x, 12)
def restversatz(P, Q): return phase_cross_correlation(HP(P), HP(Q), upsample_factor=20)[0]


def paare(d, n=36, je=2, dt_max=18, dsel=5, dsaz=9, ordner=None):
    """Bildpaare mit ähnlicher Sonne und Schneelage; Restversatz zwischen den Bildern wird bestimmt."""
    a, b = d['bahnen']; tag = lambda g: dt.date(int(g['tag'][:4]), int(g['tag'][4:6]), int(g['tag'][6:8]))
    A, B = ([g for g in d['bilder'] if g['bahn'] == o] for o in (a, b))
    c = sorted(((abs((tag(p) - tag(q)).days), i, j) for i, p in enumerate(A) for j, q in enumerate(B) if abs(p['sel'] - q['sel']) < dsel and abs(p['saz'] - q['saz']) < dsaz), key=lambda q: q[0])
    c = [q for q in c if q[0] <= dt_max]; bild, versatz = {}, {}

    def auswahl():
        """Nächstliegende Tage zuerst, jedes Bild höchstens `je`-mal. Ungeprüfte Paare gelten vorläufig als brauchbar"""
        ca, cb, wahl = {}, {}, []
        for _, i, j in c:
            if len(wahl) >= n: break
            if ca.get(i, 0) >= je or cb.get(j, 0) >= je or not versatz.get((i, j), True): continue
            wahl.append((i, j)); ca[i] = ca.get(i, 0) + 1; cb[j] = cb.get(j, 0) + 1
        return wahl

    # Nur Bilder laden, die gebraucht werden; fällt ein Paar aus, rückt das nächste nach
    while neu := [q for q in auswahl() if q not in versatz]:
        fehlt = {g['id']: g for i, j in neu for g in (A[i], B[j]) if g['id'] not in bild}
        if fehlt:
            G = kanal(d, list(fehlt.values()), 'nir', ordner)
            for k in fehlt: bild[k] = (G[k], auslagern(log_bild(G[k]), ordner, 'log_nir_' + k)) if k in G else None
        for i, j in neu:
            P, Q = bild[A[i]['id']], bild[B[j]['id']]; s = restversatz(P[1], Q[1]) if P and Q else None
            versatz[i, j] = (P[0], Q[0], P[1], Q[1], s) if s is not None and abs(s).max() < 1.5 else None
    return [versatz[q] for q in auswahl()]


def paare_in(d, use, name, ordner=None):
    """Dieselben Bildpaare in einem anderen Farbkanal"""
    G = kanal(d, [g for q in use for g in q[:2]], name, ordner); L = {i: auslagern(log_bild(g), ordner, f'log_{name}_{i}') for i, g in G.items()}; neu = []
    for a, b, *_ in use:
        if a['id'] not in G or b['id'] not in G: continue
        P, Q = L[a['id']], L[b['id']]; s = restversatz(P, Q)
        if abs(s).max() < 1.5: neu.append((G[a['id']], G[b['id']], P, Q, s))
    return neu


def volumen(d, use, basis, H, sig=1.5, ecke=(RAND, RAND), eps=.002, teile=2):
    """Ähnlichkeit (NCC) je Punkt und Höhe über `basis`; getrennt für `teile` unabhängige Bildgruppen"""
    h, w = basis.shape; h90 = nd.gaussian_filter(d['dem'], 3.5); yy, xx = np.mgrid[ecke[0]:ecke[0] + h, ecke[1]:ecke[1] + w].astype('f4')
    rm = lambda A, y, x: cv2.remap(A, x.astype('f4'), y.astype('f4'), cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE); gf = lambda x: cv2.GaussianBlur(x, (0, 0), sig)

    def eins(h):  # Schleife über tausende Teilbilder, daher einfache Genauigkeit und nichts doppelt
        h = np.float32(h); acc = np.zeros((teile, *basis.shape), 'f4'); ort = {}; bild = {}
        for i, (a, b, A, B, s) in enumerate(use):
            for g in (a, b):
                if g['bahn'] not in ort:
                    k = blick(g['vaz'], g['vin']).astype('f4'); y, x = yy, xx
                    # Die Bilder sind mit dem groben Modell entzerrt: dessen Höhe am Bildort abziehen
                    for _ in range(4): e = basis + h - rm(h90, y, x); y, x = yy + k[0] * e, xx + k[1] * e
                    ort[g['bahn']] = y, x
            def hol(g, I, s):
                if (g['id'], s) not in bild:
                    y, x = ort[g['bahn']]; P = rm(I, y - np.float32(s[0]), x - np.float32(s[1])); m = gf(P); bild[g['id'], s] = P, m, 1 / np.sqrt(gf(P * P) - m * m + eps)
                return bild[g['id'], s]
            P, mp, vp = hol(a, A, (0, 0)); Q, mq, vq = hol(b, B, tuple(s)); acc[i % teile] += (gf(P * Q) - mp * mq) * vp * vq
        return acc / np.array([max(1, len(use[i::teile])) for i in range(teile)])[:, None, None]
    with cf.ThreadPoolExecutor(KERNE) as ex: return np.stack(list(ex.map(eins, H)), -1)


def waehlen(V, H, a=.10, b=1.3):
    S = sgm((1 - V).astype('f4'), a, b); k = np.clip(S.argmin(-1), 1, len(H) - 2); g = lambda q: np.take_along_axis(S, (k + q)[..., None], -1)[..., 0]; l, m, r = g(-1), g(0), g(1)
    return (H[k] + (H[1] - H[0]) * np.clip((l - r) / (2 * (l + r - 2 * m) + 1e-6), -.5, .5)).astype('f4'), np.take_along_axis(V, k[..., None], -1)[..., 0]
