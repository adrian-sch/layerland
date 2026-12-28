# Höhenquellen: Stand und nächste Schritte

## Fertig
- Server für Raspberry Pi, Windows und Linux mit Ordner `daten/` und Hochladen im Tool
- Mapterhorn als Quelle, Ansicht „Höhenquellen“ mit Auswahl je Ausschnitt
- Stereomessung aus dem Tool startbar, mit Prüfung, Fortschritt und Abbrechen
- Unsichere Stellen der Stereomessung in der Ansicht „Höhenquellen“
- Copernicus GLO-30 als Grundgelände, wo es nichts Feineres gibt (Vergleich unten)

## Offen
1. Pléiades-Dateien an echten Daten testen (Höhenbezug, Lücken an Wänden)
2. Stereomessung in drei Farbkanälen mit Median (Aufgabe 6 in `HANDOVER.md`)

## Als Nächstes: Stadt und Bäume (Einzelheiten in `HANDOVER.md`)
1. Echte Dächer, zuerst NRW (Gebäudemodelle LoD2), Test: Hagen
2. Baumhöhenkarte von Meta (rund 1 m, weltweit) für Parks, Straßen und Wald

## Stereo, Genauigkeit gegen amtliche Höhen (mittlerer Fehler RMSE in m, 6,8 × 6,8 km)
| Gebiet | ganz: 30-m-Modell | ganz: Stereo | über 55°: 30-m-Modell | über 55°: Stereo |
|---|---|---|---|---|
| Matterhorn | 24,3 | 11,8 | 56,1 | 24,0 |
| Eiger | 30,0 | 12,5 | 62,8 | 28,1 |
| Triglav | 23,6 | 14,8 | 41,0 | 24,3 |
| Romsdal | 7,7 | 8,5 | 17,3 | 19,0 |

Versucht, ohne Gewinn: mehr Bildpaare, nur hohe Sonne, andere Helligkeitskurven, Lageabgleich am 30-m-Modell, weiterer Suchbereich. Weichere Übergangskosten zeigen mehr schmale Türme, erfinden aber auch welche.

## Vergleich der 30-m-Modelle
Mittlerer Fehler (RMSE) in Metern gegen genaue amtliche Höhen, je 6 × 6 km, nach Abzug des mittleren Versatzes:

| Gebiet | AWS Terrain Tiles | Copernicus GLO-30 |
|---|---|---|
| Aneto (Pyrenäen) | 18,8 | 8,4 |
| Romsdal | 18,8 | 6,3 |
| Matterhorn | 31,2 | 25,5 |
| Hohe Tatra | 28,7 | 26,6 |
| Yari (Japan) | 15,0 | 12,5 |
| Fuji | 7,7 | 6,1 |
| Brocken | 7,2 | 7,2 |
| Köln | 3,1 | 3,9 |
| Hagen | 6,1 | 7,9 |
| Half Dome | 12,1 | 25,7 |
| Mount Cook | 13,2 | 30,5 |

Copernicus gewinnt in den meisten Gebirgen. Es verliert in Städten und Wäldern (Dächer und Baumkronen sind mit drin) und dort, wo AWS nationale Daten enthält (USA, Neuseeland). An den Verlustorten nutzt Layerland aber ohnehin feinere Daten. Felsspitzen kappt Copernicus stärker (Aneto −35 statt −14 m), dagegen hilft „Felsgipfel ergänzen“.
