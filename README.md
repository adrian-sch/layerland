# Layerland

Web-Tool für 3D-druckbare Karten von Städten und Bergwelten, aufgeteilt in Kacheln. Gerechnet wird im Browser. Ein kleiner Server (`server/`) ist nur für eigene Höhendaten und die Stereomessung nötig.

## Starten

- **Sofort:** `server/layerland.html` im Browser öffnen. Eine Internetverbindung ist nötig, weil Karten- und Höhendaten live geladen werden.
- **Mit Server (Raspberry Pi, Windows, Linux):** Anleitung in `server/LIESMICH.md`.
- **Als Website:** dieselbe Datei auf einen beliebigen Webspace legen.
- **Entwickeln:** `npm install`, dann `npm run dev`; `npm test`; `npm run build`, danach `dist/index.html` nach `server/layerland.html` kopieren.

## Fertige Karten

- **Nürburgring**, 1,20 m großes Wandbild aus 64 Kacheln, einfarbig und farbig: [`nuerburgring-wallart/`](nuerburgring-wallart/README.md)
- **Torres del Paine**, 20 cm mit Sockel und Gravur, neu vermessenes Gelände: [`torres-del-paine-wallart/`](torres-del-paine-wallart/README.md)

## Ablauf

1. Ort suchen, Vorlage „Stadt“, „Region“ oder „Berge“ wählen (der Ort bleibt dabei erhalten), Rahmen auf der Karte einstellen: Mitte ziehen verschiebt, der Eckpunkt ändert die Größe, die Balken an den Seiten ändern nur Länge oder Breite der Kacheln (Maßstab und Gegenseite bleiben), der runde Griff dreht (mit Umschalttaste in 15°-Schritten).
   `+` und `−` an den Seiten fügen Reihen und Spalten an oder nehmen sie weg. Dabei wächst der Ausschnitt, Maßstab und vorhandene Kacheln bleiben. Über das Feld „Anzahl“ wird dagegen derselbe Ausschnitt neu aufgeteilt.
2. Form, Anzahl und Größe der Kacheln einstellen, zum Beispiel 4 × 6 zu 15 × 15 cm. „Rund“ ist immer eine einzelne Kachel, „Sechseck“ geht einzeln oder als Wabe.
   **Zuschnitt** stanzt das ganze Modell aus, auch über mehrere Kacheln: „Oval“ (nur bei Rechtecken), „Insel“ (das Meer entfällt, der Rahmen legt sich um die Insel in der Kartenmitte) oder „Zeichnen“ (Umriss mit gedrückter Taste umfahren oder Ecken anklicken). Leere Kacheln entfallen. Mit Sockel steht eine Insel auf einer Platte mit Schrift.
3. Höhenrelief an oder aus, Überhöhung, Karteninhalt, Farben, eigene Strecken.
4. „Modell berechnen“, dann alle Kacheln oder eine einzelne exportieren.

| Export | Inhalt | Zweck |
|---|---|---|
| STL | eine Datei je Kachel, ein Körper | einfarbiger Druck |
| 3MF mit Farben | eine Datei je Kachel, ein Teil je Ebene | Mehrfarbdruck |
| STL je Farbe | ein Ordner je Kachel, eine STL je Ebene, gleicher Ursprung | Slicer ohne 3MF-Farben |

## Kartendaten und Vereinfachung

- **Overture (Standard):** vorberechnete Vektorkacheln der Overture Maps Foundation, großteils aus OpenStreetMap. Lädt in Sekunden. Die neueste Ausgabe wird automatisch gewählt; sie ist einige Wochen alt.
- **OpenStreetMap live:** Overpass-Server, tagesaktuell, aber oft überlastet. Springt von selbst ein, wenn Overture nicht erreichbar ist.
- **Karte vereinfachen** (automatisch ab 1 : 20.000): kleine Häuser werden zu Blöcken, parallele Gleise zu wenigen Linien, Splitterflächen und (in Karten mit Gebäuden) Bäche entfallen. Alle Schwellen stehen in Druck-mm in `src/generalize.ts`. Dabei entstehen kurze Verbindungsstücke an Gleisen, die nicht dem echten Gleisplan entsprechen.

## Felsgipfel ergänzen

Freie Höhenmodelle verlieren schmale Felsnadeln (Fitz Roy: rund 600 m). Die Option hebt das Gelände an bekannten Gipfeln auf deren Höhe an (`src/peaks.ts`, Daten aus Overture/OpenStreetMap). Angaben, die nicht zum umliegenden Gelände passen, bleiben weg. In der Vorlage „Berge“ ist sie an.

In gemessenem Gelände (Auflösung bis 12 m) wird der vorhandene Turm gestreckt statt ein Kegel aufgesetzt. Zeigt das Gelände dort keinen Turm, gilt die Höhenangabe als falsch und bleibt weg.

## Höhenquellen

„Höhenquelle“ unter „Gelände“ wählt zwischen bester verfügbarer Quelle, Mapterhorn (amtliche Daten), eigenen Dateien und dem älteren 30-m-Modell. Die Ansicht „Höhenquellen“ (neben „Karte“ und „3D-Vorschau“) zeigt, wo es welche Daten gibt; dort lässt sich die Quelle für den Ausschnitt auch direkt wählen.

- `src/dem.ts` lädt Abdeckung und Kacheln von Mapterhorn sowie Ausschnitte vom eigenen Server und überblendet sie mit dem 30-m-Gelände.
- **30-m-Gelände:** Wo es nichts Feineres gibt, gilt Copernicus GLO-30 (steckt in der Weltdatei von Mapterhorn). Ist Mapterhorn nicht erreichbar oder „älteres 30-m-Modell“ gewählt, gelten die AWS Terrain Tiles. Copernicus misst die Oberfläche samt Baumkronen und Dächern; der Vergleich steht in `PLAN-hoehenquellen.md`.
- `server/` ist der Server für eigene Dateien, Anleitung in `server/LIESMICH.md`, Test mit `python server/test_server.py`.
- `stereo/` misst Höhen aus Sentinel-2-Bildern: drei Durchgänge, jeder auf dem Ergebnis des vorigen. `pruefen.py` vergleicht mit amtlichen Höhen. Die Ansicht „Höhenquellen“ färbt die Stellen einer Messung, an denen zwei unabhängige Durchgänge voneinander abweichen.
- `hoehenmodell/` ist das ältere Einzelskript zur Base-Torres-Karte (nur Archiv, läuft so nicht mehr).

## Projekttitel

Das Feld ganz oben im Menü ist freiwillig. Der Titel steht im Dateinamen jedes Downloads („Unser Zuhause“ wird zu `unser-zuhause_A1.3mf`, ohne Titel `karte_A1.3mf`) und auf dem Sockel, falls es einen gibt. „Projekttitel aufschreiben“ im Sockelmenü lässt ihn dort weg. Die Ortssuche trägt den Ort ein, solange dort nichts Eigenes steht.

## Sockel und Beschriftung

Nur bei einer einzelnen Karte (`src/plinth.ts`). „Breiter Rand“ ist ein Untersetzer mit Schrift obenauf, „bündig“ ein Sockel in Kartengröße mit Schrift an der Seitenwand. Titel, zweite Zeile (Koordinaten oder eigener Text), Seite, Schriftart, Größe, Tiefe und Farben sind einstellbar; die Schrift ist erhaben, eingraviert oder als ebene zweite Farbe eingelegt und wird bei Platzmangel verkleinert. Ein Titel aus der Ortssuche verschwindet, wenn der Ort nicht mehr im Ausschnitt liegt; selbst geschriebene Titel bleiben. In STL-Dateien wird die ebene Einlage zur Gravur.

Schriften: Montserrat, Barlow Condensed, Zilla Slab (SIL Open Font License, Texte in `src/fonts`), auf lateinische Zeichen gekürzt.

## Dächer

„Dächer“ unter „Karteninhalt und Farben“ (`src/roofs.ts`):

- **wie in der Karte** (Standard): Sattel-, Walm-, Pult-, Zeltdach, Kuppel und Ähnliches, soweit die Form in den Kartendaten steht. Fehlt die Dachhöhe oder die Firstrichtung, wird sie aus dem Grundriss abgeleitet. Wie viele Gebäude eine Form haben, schwankt stark: Hagen etwa 10 %, Freiburg 37 %, Gebäudeteile in Midtown Manhattan 86 %.
- **Satteldächer ergänzen:** Kleine, rechteckige Häuser ohne Angabe bekommen zusätzlich ein Satteldach. Das ist geraten.
- **alle flach**

**Amtliche Gebäudemodelle** (`src/lod2.ts`, standardmäßig an) ersetzen in Deutschland die Gebäude der Karte: Grundriss und jede Dachfläche stammen aus den 3D-Gebäudemodellen LoD2 der Bundesländer.

- Gilt bis Maßstab 1 : 20.000 und 40 km², darüber stehen die Gebäude der Karte. „Alle flach“ schaltet sie ab.
- Gebäude, die nur die Karte kennt (etwa Neubauten), bleiben stehen. Ebenso Wahrzeichen, die amtlich nur ein Klotz sind, in der Karte aber fein gegliedert (Berliner Dom).
- Der Server lädt die nötigen Kacheln, kürzt sie auf etwa 1 % und legt sie unter `server/daten/.gebaeude` ab (Endpunkt `/api/gebaeude/<Land>_<Ost>_<Nord>`). Beim ersten Mal dauert das je Kachel etwa 10 Sekunden bis 2 Minuten, danach geht es sofort.
- Ohne Server lädt der Browser direkt vom Land. Das geht nur in Nordrhein-Westfalen, höchstens 150 MB.
- Thüringen ist eingebaut, der Landesdienst war aber am 28.12.2026 gestört und wurde deshalb nie mit echten Daten geprüft.
- Lizenzen: Berlin und Nordrhein-Westfalen dl-de/zero-2-0; Baden-Württemberg, Brandenburg, Hamburg, Hessen, Rheinland-Pfalz, Saarland, Sachsen und Sachsen-Anhalt dl-de/by-2-0; Bayern, Bremen, Mecklenburg-Vorpommern, Niedersachsen, Schleswig-Holstein und Thüringen CC BY 4.0. Beide „by“-Lizenzen verlangen die Quellenangabe, sie steht in `QUELLEN.txt`.

Bei vereinfachter Karte (ab 1 : 20.000) bleiben die Häuserblöcke flach.

## Wahrzeichen

„Wahrzeichen als 3D-Modell“ (`src/landmarks.ts`) holt freie Modelle aus dem [3D Model Repository](https://3dmr.eu), der Modellsammlung zu OpenStreetMap: weltweit rund 120, darunter Freiheitsstatue, Brandenburger Tor, Taj Mahal und Kolosseum.

- Gedruckt wird die Oberfläche von oben, bis zum Boden gefüllt. Das ist immer geschlossen und braucht keine Stützen, Durchblicke wie Torbögen sind dafür zu.
- Modelle, die einige Meter daneben stehen, rücken auf das Gebäude der Karte. Enthält die Karte das Bauwerk schon in vielen Teilen (Kölner Dom, Notre-Dame, Eiffelturm), gewinnt die Karte.
- Lizenz je Modell CC0 oder CC BY 4.0, die Quelle steht in `QUELLEN.txt`. Die Freiheitsstatue stammt ursprünglich von Sketchfab („Free Standard“) und ist bei 3dmr als CC0 eingetragen: vor dem Weitergeben der Druckdatei prüfen.

## Brücken

Höhenmodelle enthalten keine Brücken, Straßen und Gleise liefen deshalb durchs Tal. Layerland spannt die Fahrbahn zwischen den Widerlagern (`src/bridges.ts`). Den Unterbau legt „Brücken“ unter „Karteninhalt und Farben“ fest:

- **Schmale Mauer** (Standard): geschlossen, so breit wie die Fahrbahn.
- **Breiter Sockel:** geschlossen, mit mindestens 0,8 mm Absatz je Seite neben der Fahrbahn.
- **Damm, unten breiter:** schräge Seiten, je mm Höhe 0,2 mm breiter auf jeder Seite.
- **Viadukt mit Bögen:** Rundbögen bis 7 mm Weite auf Pfeilern, Straßen und Flüsse laufen darunter durch. Dicht nebeneinander liegende Gleise oder Fahrbahnen teilen sich die Bögen. Wo weniger als rund 2,7 mm Platz ist, bleibt die Brücke geschlossen. Bei einer Einlege-Strecke, die über das Viadukt führt, füllt das Einlegeteil die Bögen aus.
- **nicht erhöht:** Die Strecke folgt dem Gelände.

**Durchfahrten:** Quert unter einer geschlossenen Brücke eine Straße, ein Gleis, ein Fluss oder eine tiefere Brücke, bleibt dort eine Öffnung mit flacher Decke. Sie braucht rund 1,7 mm Höhe im Druck und wird höchstens 9 mm weit. Reicht der Platz nicht, endet die Straße an der Brücke.

Unter 0,5 mm Höhe im Druck bleibt es immer bei der Linie auf dem Gelände. Grenzen: Die Bögen sind einheitlich und bilden nicht das echte Bauwerk nach. Manche Geländemodelle enthalten die Brücke schon als Rücken (Pont Adolphe in Luxemburg), dort bleibt sie geschlossen. Hochbrücken, deren Rampen im flachen Land beginnen (Köhlbrandbrücke), bleiben zu niedrig, weil ihre Höhe in den Daten fehlt. Liegen beide Enden außerhalb der Karte, bleibt die Brücke flach.

## Markierungen

„Markierungen“ (`src/markers.ts`) hebt einzelne Orte hervor. Der Ort wird auf der Karte angeklickt oder als Adresse oder Koordinaten eingegeben, das Zeichen lässt sich verschieben.

- **Haus in eigener Farbe:** das Haus mit allen Teilen, die in den Daten dazugehören. Zusammengebaute Häuserzeilen können in den Daten ein einziges Haus sein. In kleinen Maßstäben, in denen Häuser zu Blöcken verschmelzen, wird der ganze Block markiert.
- **Symbol statt Haus:** Das Haus verschwindet, an seiner Stelle steht das Symbol.
- **Symbol am Ort:** Herz, Stern, Nadel, Haus, Kreis, Kreuz oder Fahne, Größe und Höhe einstellbar. Die Nadel zeigt mit der Spitze auf den Ort.

Farbig ist jede Markierung ein eigener Körper. Mit „Einfarbig“ bekommt die Karte an der Stelle eine Vertiefung mit ebenem Boden, die Markierung wird ein eigenes Teil zum Einstecken, mit derselben Luft wie Einlege-Strecken.

## Bäume

„Bäume“ setzt vereinfachte Kronen: einzelne Bäume oder, ab 1 : 25.000, ein geschlossenes Kronendach. Größe und Dichte sind einstellbar. Die Kronen sind ein Höhenaufschlag im Raster, haben also keine Überhänge.

- **Gemessen** (Standard, braucht den Server): Standort und Höhe aus der weltweiten Baumhöhenkarte von Meta und WRI, auch in Parks, Gärten und an Straßen (`src/canopy.ts`, Endpunkt `/api/baeume`). Der mittlere Fehler der Höhen liegt laut Herausgebern bei etwa 2,8 m. In dichtem Wald sind die einzelnen Kronen verteilt, nur ihre Höhe folgt der Karte.
- **Geschätzt:** zufällig auf den Waldflächen der Karte verteilt (`src/trees.ts`), aber bei gleichen Einstellungen immer gleich. Springt auch ein, wenn der Server fehlt.

## Feine Details

Aus dem Düsendurchmesser („Düse des Druckers“, 0,4 mm) folgt, was druckbar ist: Wände ab zwei Bahnen (0,8 mm), Linien ab 1,1 Bahnen. Nach dem Berechnen meldet das Tool, wie viele Gebäude und welche Linien schmaler sind. Schmale Häuser, die an gleich hohe Nachbarn stoßen, zählen nicht. „Feine Details: verbreitern“ macht solche Teile druckbar breit und lässt winzige Restflächen weg.

## Farbkonzept

Jede Ebene ist ein eigener, geschlossener Körper. Er liegt als Einlage in der Oberfläche („Stärke der Farbschicht“), das Gelände bekommt eine passgenaue Tasche. Die Teile überlappen nicht, der Slicer kann also jedem ein Filament zuordnen.

- **Vorrang:** Gebäude > eigene Strecken > Rennstrecken > Straßen > Bahn > Straßenbahn > Seilbahnen > Flugpisten > Stege > Parkplätze > Wasser > Gletscher > Fels > Sand > Wald > Wiese > Acker. Überlappende Flächen werden von der tieferen Ebene abgezogen. Straßen laufen deshalb als Brücken über Flüsse.
- **Relief** ist unabhängig von der Farbe: + erhaben, − vertieft, 0 nur Farbe. So bleibt dieselbe Karte auch einfarbig lesbar.
- **Neue Ebene:** ein Eintrag in `src/layers.ts` (Abfrage, Erkennung, Farbe, Relief). Oberfläche, Vorschau und alle Exporte übernehmen ihn von selbst.
- **Eigene Strecken** (GPX, KML/KMZ, TCX, GeoJSON) sind dynamische Ebenen, jede Datei mit eigener Farbe.
- **Einfarbig mit Einlege-Strecke** (`mono`): Die Karte ist ein Körper, jede Strecke ein zweites Teil. Der Schlitz ist senkrecht und hat einen ebenen Boden, das Teil druckt deshalb ohne Stützen und wird von oben eingesetzt. Enge Kehren verschmelzen, damit keine dünnen Wände stehen bleiben (`inserts` in `model.ts`).

Sinnvolle nächste Schritte:

1. **Farbgruppen:** mehrere Ebenen auf ein Filament legen, damit die Karte zu 4 Druckplätzen passt.
2. **Höhenstufen:** Gelände nach Metern einfärben (Tal, Alm, Fels, Schnee), umgesetzt als Schnitt des Geländekörpers mit waagerechten Ebenen.
3. **Slicer-Profile im 3MF:** Filamentnummern für Bambu Studio, Orca und Prusa vorbelegen.
4. **Beschriftung, Magnet- oder Steckverbindungen** an der Unterseite.

## Grenzen

- Ohne feinere Quelle haben die Höhendaten real etwa 30 m Auflösung. In Stadtmaßstäben zeigt das Gelände Hänge, aber keine Mauern oder Böschungen.
- Kaputte Einzelpixel der Höhenkacheln (z. B. an Seeufern) filtert das Tool. Falsch gefüllte Datenlücken werden nur geglättet, wenn sie mindestens 300 m über den höchsten bekannten Gipfel ragen und „Felsgipfel ergänzen“ an ist.
- Ergänzte Felsgipfel haben die richtige Lage und Höhe, aber eine vereinfachte Form. Ausschnitte über 160 Kacheln (grob 40 km) bekommen keine.
- Dachformen gibt es nur, wo sie in den Kartendaten stehen; Gauben, Türmchen und Fassaden fehlen. Fehlt die Höhe in OpenStreetMap, wird sie nach Gebäudetyp geschätzt. Ab 1:60.000 werden Gebäude weggelassen.
- Sehr große Ausschnitte lehnt das Tool ab, um die Datenserver und den Arbeitsspeicher nicht zu überlasten.
- Körper, die sich nur an einer Kante berühren, trennt das Tool mit einer Kerbe von 0,04 mm, damit Slicer sie als geschlossen erkennen.

## Datenquellen

© OpenStreetMap contributors, Overture Maps Foundation (ODbL) über Overture-Kacheln, Overpass, Nominatim und Photon (Komoot), Gebäude in Deutschland aus den 3D-Gebäudemodellen LoD2 der Landesvermessungen (Lizenzen unter „Dächer“), Rennstrecken über OpenFreeMap (© OpenMapTiles), Wahrzeichen aus dem 3D Model Repository, Kartenbild OpenStreetMap/OpenTopoMap, Höhen aus Copernicus GLO-30 und den Landesvermessungen (über Mapterhorn) und den AWS Terrain Tiles, Baumhöhen von Meta und World Resources Institute (CC BY 4.0, Bilder © 2016 Maxar). Bei Weitergabe die Quellen nennen; `QUELLEN.txt` liegt jedem ZIP bei.

## Aufbau

`layers.ts` Ebenen · `geo.ts` Projektion und Kachelraster · `cut.ts` Zuschnitt und Inselsuche · `terrain.ts` Höhen · `overture.ts` Kacheln laden und übersetzen · `lod2.ts` amtliche Gebäude · `osm.ts` Overpass-Abfrage und Aufbereitung · `generalize.ts` Vereinfachung · `gpx.ts` Touren · `peaks.ts` Gipfel · `trees.ts` geschätzte Bäume · `canopy.ts` gemessene Bäume · `roofs.ts` Dachformen · `landmarks.ts` Wahrzeichen · `bridges.ts` Brücken · `markers.ts` Markierungen · `plinth.ts` Sockel · `model.ts` Geometrie (manifold-3d) · `export.ts` STL/3MF/ZIP · `worker.ts` Hintergrundberechnung · `map.ts`, `preview.ts`, `main.ts` Oberfläche
