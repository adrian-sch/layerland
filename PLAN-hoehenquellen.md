# Höhenquellen: Stand und nächste Schritte

## Fertig
- Server für Raspberry Pi, Windows und Linux mit Ordner `daten/` und Hochladen im Tool
- Mapterhorn als Quelle, Ansicht „Höhenquellen“ mit Auswahl je Ausschnitt
- Stereomessung aus dem Tool startbar, mit Prüfung, Fortschritt und Abbrechen

## Offen
1. Pléiades-Dateien an echten Daten testen (Höhenbezug, Lücken an Wänden)
2. Unsichere Stellen der Stereomessung auf der Karte zeigen
3. 30-m-Grundmodell auf Copernicus GLO-30 umstellen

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
