"""Alle Einstellungen des Wandbilds. Einheiten: mm im Druck, wenn nicht anders angegeben."""
import os
HIER = os.path.dirname(os.path.abspath(__file__))
ARBEIT = os.environ.get('ARBEIT', os.path.join(HIER, 'arbeit'))      # Zwischenstände, mehrere GB
AUSGABE = os.environ.get('AUSGABE', os.path.join(HIER, 'ausgabe'))   # fertige 3MF
MX, MY = 775075.3, 6507359.7            # Mitte in Web-Mercator-Metern (EPSG:3857)
BREITE_M = 7000                         # Ausschnitt in der Natur
T, NN = 150., 8                         # Kachelgröße, Kacheln je Seite (Name: Reihe A = Norden, Spalte 1 = Westen)
S = .25                                 # Rasterweite
ZF = float(os.environ.get('ZF', 1.5))   # Überhöhung, nur Gelände (Bäume und Häuser nicht)
WR = 3.6                                # Breite der roten Strecke
G = .1                                  # Rand je Kachelseite, damit Nachbarn passen
CL = .15                                # Luft je Seite im Schlitz der Einlege-Strecke
BBOX = (50.310, 6.900, 50.395, 7.025)   # Süd, West, Nord, Ost für Karte und Baumhöhen, größer als der Ausschnitt
H = T * NN / 2
N = BREITE_M * 1000 / (2 * H)           # Maßstabszahl 1:N
LT = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
ALLE = [LT[r] + str(c + 1) for r in range(NN) for c in range(NN)]
TEST = ('H2', 69, 53, 62)               # Teststück 60 x 60 mm: Kachel, x, y, Unterkante z
for _d in (ARBEIT, AUSGABE, ARBEIT + '/out'): os.makedirs(_d, exist_ok=True)
