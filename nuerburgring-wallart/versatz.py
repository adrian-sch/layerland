"""Hilfe: Ausschnitt so verschieben, dass an Kachelgrenzen keine winzigen Streckenteile entstehen.
Beste Verschiebung (mm) ausgeben. Danach MX, MY um dx/K, dy/K ändern (konfig.py und gelaende.ts) und ab Schritt 1b neu rechnen."""
import pickle, math, json, numpy as np
from shapely.geometry import box
from konfig import *
t = pickle.load(open(ARBEIT + '/geo.pkl', 'rb'))['track']; K = math.cos(math.radians(json.load(open(ARBEIT + '/dem.json'))['lat'])) * 1000 / N; R = []
print('Strecke von/bis mm', [round(v) for v in t.bounds], '| K =', round(K, 5))
for dx in range(-34, 35, 2):
    for dy in range(-24, 25, 2):
        a = []
        for i in range(NN):
            for j in range(NN):
                x, y = -H + dx + i * T, -H + dy + j * T; q = t.intersection(box(x + .2, y + .2, x + T - .2, y + T - .2)); a += [p.area for p in getattr(q, 'geoms', [q]) if p.area > 0]
        R.append((round(min(a)), len(a), dx, dy))
print('kleinstes Teil mm², Anzahl Teile, dx, dy'); print(*sorted(R, key=lambda r: (-min(r[0], 90), r[1]))[:6], sep='\n')
