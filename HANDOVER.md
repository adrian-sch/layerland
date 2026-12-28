# Übergabe Layerland

Stand: 28.12.2026, Code wie in Commit `fdf07f6`. Repository: https://github.com/adrian-sch/layerland (öffentlich, Branch `main`).
Zuerst lesen: `README.md` (Aufbau, Konzept, Grenzen), `server/LIESMICH.md` (Betrieb), `PLAN-hoehenquellen.md` (offene Liste).

## Worum es geht
Web-Tool für 3D-druckbare Karten von Städten und Bergen: Ausschnitt wählen, in Fliesen teilen (Rechteck, Sechseck, rund), STL oder 3MF ausgeben.

- Sprache: Oberfläche, Meldungen und Antworten auf Deutsch.
- Betrieb: Server auf dem Raspberry, Bedienung im Browser, Slicer unter Windows. Internet ist vorausgesetzt und erwünscht, ein Offline-Modus ist **nicht** gewünscht. Eigene Höhendateien sind eine Ergänzung.
- Kein Mehrfarbdrucker vorhanden. Wichtig ist daher „Einfarbig“: weiße Karte, Tour als zweite STL zum Einsetzen.
- Längere Rechenzeiten sind in Ordnung.
- Druckermodell und Druckbettgröße sind noch unbekannt. Nachfragen.

## Aufgaben

### 1. Echte Dächer (zuerst, Test: Hagen Innenstadt, 51.3594 / 7.4750)
Heute zieht `ModelBuilder.build` in `src/model.ts` jeden Grundriss senkrecht hoch, alle Dächer sind flach. Höhe: `buildingHeight` in `src/osm.ts`.

Zu klären, noch **nicht geprüft**:
- NRW-Gebäudemodelle LoD2 (Dachformen): Downloadweg, Format (vermutlich CityGML), Kachelung, Lizenz.
- NRW-Oberflächenmodell mit 1 m Raster (DOM1) und das nDOM50 (Höhe über Grund, laut Katalog 50 cm): Format und Lizenz. Der Open-Data-Katalog sagt „keine Zugriffsbeschränkungen“, hat aber auch ein Feld `non_open: true`. https://ckan.open.nrw.de/dataset/dd2899b6-a02f-4d28-bed3-54322d315f98
- Ob die Overture-Gebäudekacheln Dachangaben mitliefern (Form, Höhe, Richtung). Das wäre eine Lösung über NRW hinaus, vermutlich lückenhaft.

Referenz: **Relief Web** (https://relief.basmeh.de/) lädt laut Suchergebnis in Deutschland Höhendaten (DGM) und LoD2-Gebäude der Landesvermessungen, in der Schweiz swissALTI3D und swissBUILDINGS3D. Dort nachsehen, welche Dienste und Formate es nutzt. Die Seite selbst wurde noch nicht geöffnet.

Vorschlag:
1. LoD2 über den Server holen, umwandeln und zwischenspeichern, als neuer Endpunkt neben `/api/dem`.
2. Je Gebäude einen geschlossenen Körper bauen. Wo LoD2 fehlt, bleibt der heutige Quader.
3. Dachhöhe mit `buildingMult` skalieren wie die Wände.
4. „Karte vereinfachen“ (`src/generalize.ts`, automatisch ab 1:20.000) fasst Häuser zu Blöcken zusammen. Echte Dächer deshalb nur bei größerem Maßstab.

Fertig, wenn Hagen erkennbare Giebel zeigt, alle Körper geschlossen sind und die Einlege-Tour weiter passt.

### 2. Baumhöhenkarte von Meta
Heute stehen Bäume nur auf Waldflächen und sind zufällig verteilt (`src/trees.ts`: Kuppen bis 1:25.000, darüber raue Oberfläche). Parks und Straßen bleiben leer.

Geprüft:
- `https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/<Quadkey>.tif`, ohne Anmeldung.
- Beispiel `001311332.tif`: 65536 × 65536 Pixel, EPSG:3857, 1,19 m je Pixel (am Äquator, in Hagen real etwa 0,75 m), `uint8`, 21 MB, **keine Übersichtsstufen**.
- Bereichsabfragen funktionieren. Die Antwort enthielt keinen CORS-Header, der Browser kann die Datei also nicht direkt laden. Weg: Server mit rasterio über `/vsicurl/`.

Noch zu klären: Wertebedeutung (vermutlich Meter), Lizenz und Quellenangabe, Genauigkeit in Städten.

Vorschlag:
1. Endpunkt `/api/baeume` analog zu `/api/dem`, mit Zwischenspeicher.
2. Gebäudeflächen ausschneiden, Rauschen unter etwa 3 m weglassen.
3. In der Stadt Kuppen an die Höhenmaxima setzen, im Wald die Höhe der rauen Oberfläche daraus ableiten.
4. Kronen auf druckbare Größe vergrößern (`treeSize`). Ohne Server gilt weiter die heutige Annäherung.

Zur Einordnung: Eine 10-m-Krone ist bei 1:5.000 2 mm groß, bei 1:25.000 nur 0,4 mm.

### Danach, von der Liste
- 30-m-Grundmodell von AWS Terrain Tiles (`src/terrain.ts`) auf Copernicus GLO-30 umstellen. `stereo/daten.py`, Funktion `grundmodell`, macht das bereits.
- Pléiades-Gletscherdaten (2 m) testen, sobald das Konto im Portal frei ist: https://www.legos.omp.eu/pgo/get-data/ . Offen: Höhenbezug (vermutlich Ellipsoid) und Lücken an Wänden. Ob Fitz Roy oder Torres del Paine enthalten sind, ist unbekannt.
- Unsichere Stellen der Stereomessung auf der Karte zeigen (Dateien `.unsicher`).
- Einzelbäume aus OpenStreetMap (`natural=tree`) für kleine Ausschnitte.
- Ebenen auf vier Filamente gruppieren.

## Vergleichbare Angebote
Nur aus Suchergebnissen, die Seiten selbst waren nicht erreichbar.

| Angebot | Höhendaten | Kartendaten | Ergebnis |
|---|---|---|---|
| [Weltstück](https://weltstueck.de/) | Mapterhorn | OpenStreetMap | fertiger Druck, PLA matt, Sockel 15 mm |
| [TrailMark3D](https://www.trailmark3d.com/) | Mapterhorn | nicht geprüft | STL, 3MF; Pro 10 $ im Monat |
| [TopoRoute3D](https://toporoute3d.com/) | Mapterhorn | nicht geprüft | 3MF ab 1,99 £, gerahmter Druck ab 75 £ |
| [Solarplot](https://solarplot.art/) | AWS Terrain Tiles | OpenStreetMap, Baumregister einzelner Städte | DXF, IFC, 3DM, OBJ für CAD |
| [Relief Web](https://relief.basmeh.de/) | Landesvermessungen, swissALTI3D | LoD2-Gebäude, swissBUILDINGS3D | nicht geprüft |

Layerland hat beim Gelände dieselbe Grundlage (Mapterhorn) und zusätzlich eigene Dateien und die Stereomessung. Der größte Rückstand sind die flachen Dächer.

## Entwickeln
Node 22, Python 3.

    npm ci
    npm run dev
    npm test                          # 31 Tests
    npm run build
    cp dist/index.html server/layerland.html
    python server/test_server.py      # 8 Tests, braucht server/requirements.txt

**Wichtig:** Der Server liefert `server/layerland.html` aus. Ohne das Kopieren nach dem Bauen sieht man Änderungen nicht. Das Bauen geht auch auf dem Laptop.

Auf dem Raspberry läuft der Dienst `layerland` auf Port 8080 (wenn mit dem Skript installiert):

    sudo systemctl restart layerland
    journalctl -u layerland -e

Nach Änderungen an Paketen `bash server/raspberry_installieren.sh` erneut ausführen, es startet den Dienst neu.

## Regeln, die sich bewährt haben
- **Jeder Körper muss geschlossen sein.** Zusätzlich dürfen sich Flächen nicht an einer Kante nur berühren (`touchingEdges` in `src/model.ts`). Immer an echten Orten prüfen, nicht nur im Test.
- `npm run build` erzeugt eine einzige HTML-Datei, die auch per Doppelklick ohne Server läuft. Das soll so bleiben, Serverfunktionen sind Zugabe.
- Browserdaten nur von Quellen mit CORS laden, alles andere über den Server.
- Overpass (OpenStreetMap live) ist oft überlastet, Standard ist Overture.
- Keine Daten mit nicht kommerzieller Lizenz (Pléiades) ins öffentliche Repository.
- Der Server hat kein Passwort und gehört nur ins Heimnetz. Schreibende Anfragen prüfen die Herkunft (`eigen` in `server/server.py`), neue Endpunkte ebenso.

## Noch nie getestet
- Slicer und echter Druck, auch nicht die Passung der Einlege-Tour (voreingestellt 0,15 mm Luft je Seite).
- Echter Raspberry und echtes Windows. Für 64-Bit-ARM gibt es alle Pakete fertig für Python 3.11 und 3.13. Die Stereomessung könnte am Arbeitsspeicher scheitern (empfohlen 8 GB).
- Eine echte Pléiades-Datei.

## Bekannte Schwächen
- Stereomessung: schmale Nadeln (Cerro Torre, Standhardt) und senkrechte Wände bleiben ungenau. Genauigkeit steht in `PLAN-hoehenquellen.md`.
- Vereinfachte Gleise enthalten Verbindungsstücke, die es in Wirklichkeit nicht gibt.
- `hoehenmodell/` ist nur Archiv und läuft nicht mehr.
- Das Repository hat noch keine Lizenz.
