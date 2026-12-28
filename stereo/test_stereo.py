"""Tests ohne Netz: python stereo/test_stereo.py"""
import sys, tempfile, unittest
from pathlib import Path
from unittest import mock

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import hoehen_stereo as hs, messen


def gelaende(n=120):
    y, x = np.mgrid[:n, :n]; return (2000 + 300 * np.sin(x / 25) + 200 * np.cos(y / 30)).astype('f4')


class Verbinden(unittest.TestCase):
    def test_ein_ausreisser_verschwindet(self):
        g = gelaende(); f = g.copy(); f[50:54, 50:54] += 400; u = np.full(g.shape, 3, 'f4')
        z, _ = hs.verbinden([g, f, g], [u, u, u]); self.assertLess(abs(z - g).max(), 3)

    def test_unsicherer_kanal_zaehlt_nicht(self):
        g = gelaende(); u = np.full(g.shape, 3, 'f4'); s = u.copy(); s[40:60, 40:60] = 80
        a, b = g.copy(), g.copy(); a[40:60, 40:60] += 200; b[40:60, 40:60] += 200
        z, _ = hs.verbinden([a, b, g], [s, s, u]); self.assertLess(abs(z - g)[45:55, 45:55].max(), 3)
        z, q = hs.verbinden([g, g, g], [s, s, s]); self.assertTrue(np.isfinite(z).all()); self.assertGreater(q[50, 50], 40)  # überall unsicher: Wert behalten

    def test_streit_der_kanaele_ist_unsicherheit(self):
        g = gelaende(); u = np.full(g.shape, 3, 'f4'); _, q = hs.verbinden([g - 50, g, g + 50], [u, u, u]); self.assertGreaterEqual(q.min(), 49)

    def test_echte_form_bleibt(self):
        y, x = np.mgrid[:120, :120]; berg = (1000 + 900 * np.exp(-((x - 60) ** 2 + (y - 60) ** 2) / 300)).astype('f4'); u = np.zeros_like(berg)
        z, _ = hs.verbinden([berg] * 3, [u] * 3); self.assertLess(abs(z - berg).max(), 3)

    def test_zwei_kanaele(self):
        g = gelaende(); u = np.full(g.shape, 3, 'f4'); z, _ = hs.verbinden([g, g + 4], [u, u]); self.assertLess(abs(z - g - 2).max(), 2)


class Paare(unittest.TestCase):
    """Auswahl mit Nachrücken: gleiches Ergebnis wie Paar für Paar, aber nur nötige Bilder"""
    def test_auswahl(self):
        rng = np.random.default_rng(1); G = [dict(id=f'{b}{k}', bahn=b, tag=f'202506{1 + int(rng.integers(28)):02d}', sel=50 + rng.random() * 8, saz=150 + rng.random() * 12) for b in 'AB' for k in range(30)]; geladen = []
        kaputt = {'A3'}; schief = lambda i, j: (int(i[1:]) * 7 + int(j[1:])) % 5 == 0
        def kanal(d, bilder, name, ordner=None):
            ids = [g['id'] for g in bilder]; self.assertFalse(set(ids) & set(geladen)); geladen.extend(ids); return {g['id']: dict(g, n=np.array([g['bahn'] == 'B', int(g['id'][1:])])) for g in bilder if g['id'] not in kaputt}
        with mock.patch.object(messen, 'kanal', kanal), mock.patch.object(messen, 'log_bild', lambda g: g['n']), mock.patch.object(messen, 'restversatz', lambda P, Q: np.array([9., 9.] if schief(f'A{P[1]}', f'B{Q[1]}') else [.1, 0])):
            use = messen.paare(dict(bahnen=('A', 'B'), bilder=G), n=12)
        import datetime as dt
        tag = lambda g: dt.date(2025, 6, int(g['tag'][6:])); A, B = G[:30], G[30:]; ca, cb, soll = {}, {}, []
        for t, i, j in sorted(((abs((tag(p) - tag(q)).days), i, j) for i, p in enumerate(A) for j, q in enumerate(B) if abs(p['sel'] - q['sel']) < 5 and abs(p['saz'] - q['saz']) < 9), key=lambda q: q[0]):
            if t > 18 or len(soll) >= 12: break
            if ca.get(i, 0) >= 2 or cb.get(j, 0) >= 2 or f'A{i}' in kaputt or schief(f'A{i}', f'B{j}'): continue
            soll.append((f'A{i}', f'B{j}')); ca[i] = ca.get(i, 0) + 1; cb[j] = cb.get(j, 0) + 1
        self.assertEqual([(a['id'], b['id']) for a, b, *_ in use], soll); self.assertEqual(len(soll), 12); self.assertLess(len(geladen), 50)

    def test_auslagern(self):
        import daten
        with tempfile.TemporaryDirectory() as o: a = np.arange(12.).reshape(3, 4); b = daten.auslagern(a, o, 'x'); self.assertIsInstance(b, np.memmap); np.testing.assert_array_equal(a, b); del b


    def test_wiederholen(self):
        import daten, rasterio
        fehler = rasterio.errors.RasterioIOError('stockt')
        with mock.patch.object(daten.rasterio, 'open', side_effect=fehler) as m:
            with self.assertRaises(rasterio.errors.RasterioIOError): daten.fenster('x', (0, 0, 1, 1), 2, pause=0)
        self.assertEqual(m.call_count, 3)
        bild = mock.MagicMock(); bild.__enter__.return_value.read.return_value = 'Bild'
        with mock.patch.object(daten.rasterio, 'open', side_effect=[fehler, bild]), mock.patch.object(daten, 'from_bounds'): self.assertEqual(daten.fenster('x', (0, 0, 1, 1), 2, pause=0), 'Bild')


if __name__ == '__main__': unittest.main()
