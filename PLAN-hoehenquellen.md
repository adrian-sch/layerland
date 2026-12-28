# Höhenquellen: Stand und nächste Schritte

## Fertig
- Server für Raspberry Pi, Windows und Linux mit Ordner `daten/` und Hochladen im Tool
- Mapterhorn als Quelle, Ansicht „Höhenquellen“ mit Auswahl je Ausschnitt
- Stereomessung aus dem Tool startbar, mit Prüfung, Fortschritt und Abbrechen
- Unsichere Stellen der Stereomessung in der Ansicht „Höhenquellen“
- Copernicus GLO-30 als Grundgelände, wo es nichts Feineres gibt (Vergleich unten)

## Offen
1. Pléiades-Dateien an echten Daten testen (Höhenbezug, Lücken an Wänden)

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

### Drei Farbkanäle (Infrarot, Rot, Grün) mit Median: geprüft, nicht übernommen
RMSE in m, je 4 × 4 km um den Gipfel (die Werte sind deshalb nicht mit der Tabelle oben vergleichbar). „Drei Kanäle“ ist das ganze Verfahren mit Glätten und Kappen, `--gruendlich` auf der Kommandozeile:

| Gebiet | ganz: Infrarot (bisher) | ganz: drei Kanäle | über 55°: Infrarot | über 55°: drei Kanäle |
|---|---|---|---|---|
| Matterhorn | 15,3 | 14,7 | 26,9 | 25,5 |
| Eiger | 16,8 | 16,6 | 35,4 | 34,9 |
| Triglav | 12,9 | 12,1 | 22,7 | 21,5 |
| Romsdal | 12,3 | 12,4 | 26,1 | 26,4 |

Bedingung war, dass der Fehler nirgends steigt. In Romsdal steigt er leicht, bei dreifacher Rechenzeit. Ohne Glätten wird Romsdal besser (12,1 und 25,5), dafür wird der Eiger etwas schlechter (16,9 und 35,8). Falsche Felsnadeln gab es an diesen vier Bergen schon mit Infrarot allein kaum. Beide Verfahren markieren nur 3 bis 15 % der Fehler über 50 m als unsicher.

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
