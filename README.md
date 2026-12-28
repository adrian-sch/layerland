# Layerland

Web-Tool für 3D-druckbare Karten von Städten und Bergwelten, aufgeteilt in Fliesen. Gerechnet wird im Browser. Ein kleiner Server (`server/`) ist nur für eigene Höhendaten und die Stereomessung nötig.

## Starten

- **Sofort:** `server/layerland.html` im Browser öffnen. Eine Internetverbindung ist nötig, weil Karten- und Höhendaten live geladen werden.
- **Mit Server (Raspberry Pi, Windows, Linux):** Anleitung in `server/LIESMICH.md`.
- **Als Website:** dieselbe Datei auf einen beliebigen Webspace legen.
- **Entwickeln:** `npm install`, dann `npm run dev`; `npm test`; `npm run build`, danach `dist/index.html` nach `server/layerland.html` kopieren.

## Beispiel: Wandbild

1,20 m großes Wandbild des Nürburgrings aus 64 Kacheln, einfarbig und farbig, samt Skripten: `wandbild/README.md`.

## Ablauf

1. Ort suchen, Vorlage „Stadt“, „Region“ oder „Bergwelt“ wählen (der Ort bleibt dabei erhalten), Rahmen ziehen (Eckpunkt = Größe).
2. Form, Anzahl und Größe der Fliesen einstellen, zum Beispiel 4 × 6 zu 15 × 15 cm. „Rund“ ist immer eine einzelne Fliese, „Sechseck“ geht einzeln oder als Wabe.
3. Gelände an oder aus, Z-Faktor, Ebenen, Farben, Touren.
4. „Modell berechnen“, dann alle Fliesen oder eine einzelne exportieren.

| Export | Inhalt | Zweck |
|---|---|---|
| STL | eine Datei je Fliese, ein Körper | einfarbiger Druck |
| 3MF mit Farben | eine Datei je Fliese, ein Teil je Ebene | Mehrfarbdruck |
| STL je Farbe | ein Ordner je Fliese, eine STL je Ebene, gleicher Ursprung | Slicer ohne 3MF-Farben |

## Kartendaten und Vereinfachung

- **Overture (Standard):** vorberechnete Vektorkacheln der Overture Maps Foundation, großteils aus OpenStreetMap. Lädt in Sekunden. Die neueste Ausgabe wird automatisch gewählt; sie ist einige Wochen alt.
- **OpenStreetMap live:** Overpass-Server, tagesaktuell, aber oft überlastet. Springt von selbst ein, wenn Overture nicht erreichbar ist.
- **Karte vereinfachen** (automatisch ab 1 : 20.000): kleine Häuser werden zu Blöcken, parallele Gleise zu wenigen Linien, Splitterflächen und (in Karten mit Gebäuden) Bäche entfallen. Alle Schwellen stehen in Druck-mm in `src/generalize.ts`. Dabei entstehen kurze Verbindungsstücke an Gleisen, die nicht dem echten Gleisplan entsprechen.

## Felsgipfel ergänzen

Freie Höhenmodelle verlieren schmale Felsnadeln (Fitz Roy: rund 600 m). Die Option hebt das Gelände an bekannten Gipfeln auf deren Höhe an (`src/peaks.ts`, Daten aus Overture/OpenStreetMap). Angaben, die nicht zum umliegenden Gelände passen, bleiben weg. In der Vorlage „Bergwelt“ ist sie an.

In gemessenem Gelände (Auflösung bis 12 m) wird der vorhandene Turm gestreckt statt ein Kegel aufgesetzt. Zeigt das Gelände dort keinen Turm, gilt die Höhenangabe als falsch und bleibt weg.

## Höhenquellen

„Höhenquelle“ unter „Gelände“ wählt zwischen bester verfügbarer Quelle, 30-m-Standard, Mapterhorn (amtliche Daten) und eigenen Dateien. Die Ansicht „Höhenquellen“ (neben „Karte“ und „3D-Vorschau“) zeigt, wo es welche Daten gibt; dort lässt sich die Quelle für den Ausschnitt auch direkt wählen.

- `src/dem.ts` lädt Abdeckung und Kacheln von Mapterhorn sowie Ausschnitte vom eigenen Server und überblendet sie mit dem 30-m-Gelände.
- `server/` ist der Server für eigene Dateien, Anleitung in `server/LIESMICH.md`, Test mit `python server/test_server.py`.
- `stereo/` misst Höhen aus Sentinel-2-Bildern: drei Durchgänge, jeder auf dem Ergebnis des vorigen. `pruefen.py` vergleicht mit amtlichen Höhen.
- `hoehenmodell/` ist das ältere Einzelskript zur Base-Torres-Karte (nur Archiv, läuft so nicht mehr).

## Sockel und Beschriftung

Nur bei einer einzelnen Karte (`src/plinth.ts`). „Breiter Rand“ ist ein Untersetzer mit Schrift obenauf, „bündig“ ein Sockel in Kartengröße mit Schrift an der Seitenwand. Name, Zusatz (Koordinaten oder eigener Text), Kartenseite, Schriftart, Größe, Tiefe und Farben sind einstellbar; die Schrift ist erhaben, eingraviert oder als ebene zweite Farbe eingelegt und wird bei Platzmangel verkleinert. In STL-Dateien wird die ebene Einlage zur Gravur.

Schriften: Montserrat, Barlow Condensed, Zilla Slab (SIL Open Font License, Texte in `src/fonts`), auf lateinische Zeichen gekürzt.

## Bäume

„Bäume im Wald“ setzt vereinfachte Kronen auf Waldflächen (`src/trees.ts`): einzelne Kuppen oder, ab 1 : 25.000, eine raue Oberfläche. Größe und Dichte sind einstellbar. Die Kronen sind ein Höhenaufschlag im Raster des Waldes, haben also keine Überhänge; Lage und Größe sind zufällig, aber bei gleichen Einstellungen immer gleich. Grundlage sind Waldflächen der Karte, keine einzeln erfassten Bäume.

## Farbkonzept

Jede Ebene ist ein eigener, geschlossener Körper. Er liegt als Einlage in der Oberfläche (`Dicke der Farbschicht`), das Gelände bekommt eine passgenaue Tasche. Die Teile überlappen nicht, der Slicer kann also jedem ein Filament zuordnen.

- **Vorrang:** Gebäude > Touren > Straßen > Bahn > Wasser > Gletscher > Fels > Sand > Wald > Wiese > Acker. Überlappende Flächen werden von der tieferen Ebene abgezogen. Straßen laufen deshalb als Brücken über Flüsse.
- **Relief** ist unabhängig von der Farbe: + erhaben, − vertieft, 0 nur Farbe. So bleibt dieselbe Karte auch einfarbig lesbar.
- **Neue Ebene:** ein Eintrag in `src/layers.ts` (Abfrage, Erkennung, Farbe, Relief). Oberfläche, Vorschau und alle Exporte übernehmen ihn von selbst.
- **Touren** (GPX, KML/KMZ, TCX, GeoJSON) sind dynamische Ebenen, jede Datei mit eigener Farbe.
- **Einfarbig mit Einlege-Tour** (`mono`): Die Karte ist ein Körper, jede Tour ein zweites Teil. Der Schlitz ist senkrecht und hat einen ebenen Boden, das Teil druckt deshalb ohne Stützen und wird von oben eingesetzt. Enge Kehren verschmelzen, damit keine dünnen Wände stehen bleiben (`inserts` in `model.ts`).

Sinnvolle nächste Schritte:

1. **Farbgruppen:** mehrere Ebenen auf ein Filament legen, damit die Karte zu 4 Druckplätzen passt.
2. **Höhenstufen:** Gelände nach Metern einfärben (Tal, Alm, Fels, Schnee), umgesetzt als Schnitt des Geländekörpers mit waagerechten Ebenen.
3. **Slicer-Profile im 3MF:** Filamentnummern für Bambu Studio, Orca und Prusa vorbelegen.
4. **Dachformen, Beschriftung, Magnet- oder Steckverbindungen** an der Unterseite.

## Grenzen

- Ohne feinere Quelle haben die Höhendaten real etwa 30 m Auflösung. In Stadtmaßstäben zeigt das Gelände Hänge, aber keine Mauern oder Böschungen.
- Kaputte Einzelpixel der Höhenkacheln (z. B. an Seeufern) filtert das Tool. Falsch gefüllte Datenlücken werden nur geglättet, wenn sie mindestens 300 m über den höchsten bekannten Gipfel ragen und „Felsgipfel ergänzen“ an ist.
- Ergänzte Felsgipfel haben die richtige Lage und Höhe, aber eine vereinfachte Form. Ausschnitte über 160 Kacheln (grob 40 km) bekommen keine.
- Gebäude haben flache Dächer. Fehlt die Höhe in OpenStreetMap, wird sie nach Gebäudetyp geschätzt. Ab 1:60.000 werden Gebäude weggelassen.
- Sehr große Ausschnitte lehnt das Tool ab, um die Datenserver und den Arbeitsspeicher nicht zu überlasten.
- Körper, die sich nur an einer Kante berühren, trennt das Tool mit einer Kerbe von 0,04 mm, damit Slicer sie als geschlossen erkennen.

## Datenquellen

© OpenStreetMap contributors, Overture Maps Foundation (ODbL) über Overture-Kacheln, Overpass, Nominatim und Photon (Komoot), Kartenbild OpenStreetMap/OpenTopoMap, Höhen aus den AWS Terrain Tiles. Bei Weitergabe die Quellen nennen; `QUELLEN.txt` liegt jedem ZIP bei.

## Aufbau

`layers.ts` Ebenen · `geo.ts` Projektion und Fliesenraster · `terrain.ts` Höhen · `overture.ts` Kacheln laden und übersetzen · `osm.ts` Overpass-Abfrage und Aufbereitung · `generalize.ts` Vereinfachung · `gpx.ts` Touren · `peaks.ts` Gipfel · `trees.ts` Bäume · `plinth.ts` Sockel · `model.ts` Geometrie (manifold-3d) · `export.ts` STL/3MF/ZIP · `worker.ts` Hintergrundberechnung · `map.ts`, `preview.ts`, `main.ts` Oberfläche
