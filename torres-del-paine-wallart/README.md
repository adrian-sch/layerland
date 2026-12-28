# Torres del Paine

Das ganze Massiv als einfarbiges Druckstück für den Prusa MK3S: 20 × 20 cm, 5,3 cm hoch, mit bündigem Sockel und Gravur. Ausschnitt 25 km, um 25° gedreht, Maßstab etwa 1:125.000, Höhen 1,5-fach.

![Vorschau](bilder/vorschau.jpg)

Fertig zum Drucken: `druck/Karte_mit_Sockel_weiss.3mf` (neutrale Gravur). 0,15 mm QUALITY, 10 % Gyroid, ohne Stützen. PrusaSlicer rechnet mit gut 28 Stunden und etwa 251 g.

## Selbst bauen

    pip install -r torres-del-paine-wallart/requirements.txt
    bash torres-del-paine-wallart/alles.sh

Ergebnis in `ausgabe/`. Es braucht keine Internetverbindung.

## Anpassen

`karte.json` enthält Ausschnitt, Überhöhung und Gravur. Eigene Werte kommen in `persoenlich.json` im selben Ordner. Git ignoriert diese Datei, denn das Repository ist öffentlich. Beispiel:

    {
      "gravur": {"links": "01.01.2030", "rechts": "Torres del Paine, Chile", "rechts_klein": "51.0000° S  73.0000° W"},
      "herz": {"lon": -73.0, "lat": -51.0, "breite": 7.5}
    }

Mit `herz` bekommt die Karte an dieser Stelle eine Tasche (die Spitze zeigt auf den Punkt). Dazu entstehen `Herz_rot.3mf` mit drei Passungen und `Testdruck_weiss.3mf` mit Gravur und Tasche. Die Herzen mit 3 mm Brim drucken. `NEUTRAL=1` lässt `persoenlich.json` außer Acht.

Den Ausschnitt nur zusammen mit neuen Daten ändern: Alle Dateien in `daten/` liegen schon im gedrehten Kartenrahmen.

## Dateien

| Datei | Aufgabe |
|---|---|
| `konfig.py` | Einstellungen, Umrechnung Koordinaten ↔ Karten-mm |
| `gelaende.py` | Gelände aus mehreren Stereomessungen (nur für einen Neubau nötig) |
| `bau.py` | Karte mit Seen, Flüssen, Wald, auf Wunsch Herztasche |
| `sockel.py` | Sockel, Schattenfuge, Gravur |
| `export.py` | prüft auf geschlossene Körper, schreibt 3MF |
| `vorschau.py` | Bild |

## Gelände

Freie Höhenmodelle sind hier zu grob (Torre Central 1.964 statt 2.450 m). Deshalb zwei 13-km-Felder mit `stereo/` gemessen, je dreimal (NIR, Rot, Grün), davon der Median. Außerhalb gilt Copernicus GLO-30. Danach sieben Hauptgipfel auf die bekannte Höhe gesetzt. Am unsichersten sind die Eiswände um den Paine Grande.

Dasselbe Gelände gibt es als GeoTIFF für jeden anderen Ausschnitt: `server/daten/Torres_del_Paine_v2_stereo.tif`, im Tool unter „Höhenquellen“.

## Quellen

© OpenStreetMap-Mitwirkende (ODbL); enthält veränderte Copernicus-Sentinel-Daten; Copernicus DEM GLO-30; Baumhöhen: Meta und World Resources Institute (CC BY 4.0).
