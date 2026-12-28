# Übergabe Layerland

Stand: 28.12.2026, Web-Tool wie in Commit `fdf07f6`, neu dazu `wandbild/`. Repository: https://github.com/adrian-sch/layerland (öffentlich, Branch `main`).
Zuerst lesen: `README.md` (Aufbau, Konzept, Grenzen), `server/LIESMICH.md` (Betrieb), `PLAN-hoehenquellen.md` (offene Liste).

## Worum es geht
Web-Tool für 3D-druckbare Karten von Städten und Bergen: Ausschnitt wählen, in Fliesen teilen (Rechteck, Sechseck, rund), STL oder 3MF ausgeben.

- Sprache: Oberfläche, Meldungen und Antworten auf Deutsch.
- Betrieb: Server auf dem Raspberry, Bedienung im Browser, Slicer unter Windows. Internet ist vorausgesetzt und erwünscht, ein Offline-Modus ist **nicht** gewünscht. Eigene Höhendateien sind eine Ergänzung.
- Kein Mehrfarbdrucker vorhanden. Wichtig ist daher „Einfarbig“: weiße Karte, Tour als zweite STL zum Einsetzen.
- Farbige Varianten trotzdem mitliefern, für später.
- Längere Rechenzeiten sind in Ordnung.
- Gewünscht für große Bilder: 15-cm-Kacheln, etwa 1,20 m breit. Druckermodell und Druckbettgröße sind weiter unbekannt. Nachfragen.

## Neu: Wandbild Nürburgring (`wandbild/`)
Eigenständige Skripte (Python und etwas TypeScript), die an echten Daten zeigen, was das Tool noch nicht kann: echte Baumhöhen, Tribünen, Giebeldächer, Einlege-Strecke über viele Kacheln, Farbkörper. Ablauf und Dateien: `wandbild/README.md`. Druckdateien: Branch `druckdateien-nuerburgring` (rund 750 MB, Code daher mit `git pull origin main` holen).

Geprüft: alle 64 Kacheln und alle Farbteile geschlossen, je Kachel ein Körper, Strecke im Modell kollisionsfrei einsetzbar. Ein kompletter Neulauf aus dem Repository ergab bitgleiche Höhenraster. **Nicht** getestet: Slicer, Druck, Passung, Raspberry.

### Was dabei gelernt wurde
**Gestaltung**
- **Überhöhung 1,5-fach** wirkt im Mittelgebirge am besten. 1-fach ist etwas flach, bei 2-fach sehen Hänge faltig aus und verdecken die Strecke. Nur das Gelände überhöhen, Bäume und Häuser nicht, sonst entstehen Nadeln.
- **Strecke breiter als echt:** 3,6 mm bei 1,20 m Bildbreite. 2,6 mm war aus der Entfernung zu dünn.
- **Weniger ist klarer:** Boxengasse, Rallycross und Kurzanbindungen nicht rot. Zwei fast parallele Wege (NGK-Schikane) verschmelzen sonst zu einem Klecks.
- **Straßen vertieft** (0,2 bis 0,45 mm) wirken in Weiß durch den Schatten besser als erhabene.
- **Vier Farben reichen:** Creme (Land und Gebäude), Waldgrün, Anthrazit, Rot.

**Bäume**
- Die Meta-Baumhöhen sind für Wälder sehr brauchbar: Lichtungen, Hecken und Waldkanten stimmten an der geprüften Stelle mit OpenStreetMap überein. Werte wirken wie Meter (höchster hier 37).
- Örtliche Maxima allein ergeben viel zu wenige Bäume (39.000 statt gut 300.000), weil die Karte zu glatt ist. Lösung: Maxima behalten und mit einem versetzten Zufallsraster (1,35 mm) auffüllen, Höhe aus der Karte mit etwa ±15 % Streuung. Die einzelnen Kronen sind also verteilt, nicht gemessen.
- Nadelwald (`leaf_type`) als Kegel, sonst Kuppeln. Die Angabe fehlt bei den meisten Flächen.

**Geometrie**
- **Kanten im Raster glätten:** Straßen als Flächenanteil je Rasterpunkt einrechnen, nicht als Ja/Nein, sonst entstehen Treppen.
- **Brücken fehlen im Geländemodell.** Die Streckenhöhe dort zwischen den Enden überspannen, entlang der Linie glätten und das Gelände daran anschmiegen.
- **Einlege-Strecke:** je Kachel und Stück eine eigene ebene Unterkante, das hält die Teile niedrig (hier bis 23 mm). Häuser, Mauern und Brücken neben dem Schlitz aussparen, sonst geht das Teil nicht hinein.
- **Krümel an Kachelgrenzen:** Der Ausschnitt entscheidet, ob Streckenteile von 1 mm² entstehen. `versatz.py` sucht eine gute Verschiebung (kleinstes Teil danach 105 mm²).
- **Farbkörper:** Flächen zuerst in 2D überschneidungsfrei machen (Strecke vor Gebäuden vor Straßen vor Wald), dann als etwa 1,5 mm dicke Schalen aus dem Körper schneiden. So bleiben alle Teile geschlossen.
- **Tribünen** als Stufen, die mit dem Abstand zur Strecke steigen. Das wirkt sofort echt.
- `simplify` von manifold ist nicht exakt reproduzierbar. Dateien nicht byteweise vergleichen.

**Daten und Technik**
- `src/dem.ts` lädt höchstens 49 Höhenkacheln. Für große Bilder ist das zu grob, `gelaende.ts` hebt es in einer Kopie auf 120 an. Im Tool wäre eine Einstellung sinnvoll.
- Wiesenparkplätze (`surface=grass`) nicht wie Asphalt färben. Flächen ohne `surface` bleiben unklar.
- Nur 1.740 von 6.144 Overture-Gebäuden hatten eine Höhe, der Rest ist geschätzt.
- Overpass war wieder oft überlastet, der zweite Server half.
- 3MF ist viel kleiner als STL (hier etwa 4 statt 25 MB je Kachel).
- Gewicht früh ansprechen: Das Wandbild braucht grob 10 bis 15 kg Filament und ist bis 10,5 cm hoch. Mit 1-fach wären es gut 7 cm.

### Mögliche nächste Schritte
- Rückmeldung zum Teststück abwarten: Passung (0,15 mm Luft) und ob die Kronen mit der Düse sauber werden.
- Angeboten, noch ohne Antwort: leichtere Version ohne Überhöhung (`ZF=1`).
- Baumhöhen, Kachel-Strecke, Tribünen und Farbschalen ins Web-Tool übernehmen.

## Aufgaben

### 1. Echte Dächer (zuerst, Test: Hagen Innenstadt, 51.3594 / 7.4750)
Heute zieht `ModelBuilder.build` in `src/model.ts` jeden Grundriss senkrecht hoch, alle Dächer sind flach. Höhe: `buildingHeight` in `src/osm.ts`.

Zu klären, noch **nicht geprüft**:
- NRW-Gebäudemodelle LoD2 (Dachformen): Downloadweg, Format (vermutlich CityGML), Kachelung, Lizenz.
- NRW-Oberflächenmodell mit 1 m Raster (DOM1) und das nDOM50 (Höhe über Grund, laut Katalog 50 cm): Format und Lizenz. Der Open-Data-Katalog sagt „keine Zugriffsbeschränkungen“, hat aber auch ein Feld `non_open: true`. https://ckan.open.nrw.de/dataset/dd2899b6-a02f-4d28-bed3-54322d315f98
- Ob die Overture-Gebäudekacheln Dachangaben mitliefern (Form, Höhe, Richtung). Das wäre eine Lösung über NRW hinaus, vermutlich lückenhaft.

Referenz: **Relief Web** (https://relief.basmeh.de/) lädt laut Suchergebnis in Deutschland Höhendaten (DGM) und LoD2-Gebäude der Landesvermessungen, in der Schweiz swissALTI3D und swissBUILDINGS3D. Dort nachsehen, welche Dienste und Formate es nutzt. Die Seite selbst wurde noch nicht geöffnet.

Zwischenlösung, erprobt in `wandbild/kacheln.py` (`house`): Kleine, fast rechteckige Häuser bekommen ein angenommenes Satteldach über der langen Seite. Das sieht viel besser aus als Quader, ist aber geraten.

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

- Das Verfahren steht fertig in `wandbild/raster.py` (Abschnitt „Kronen“), das Laden in `wandbild/holen.py`. Je Ausschnitt dauerte es wenige Sekunden.

Noch zu klären: Lizenz und genaue Quellenangabe, Genauigkeit in Städten.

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
