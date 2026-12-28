# Übergabe Layerland

Stand: 28.12.2026. Repository: https://github.com/adrian-sch/layerland (öffentlich, Branch `main`).
Zuerst lesen: `README.md` (Aufbau, Konzept, Grenzen), `server/LIESMICH.md` (Betrieb), `PLAN-hoehenquellen.md` (offene Liste).

## Worum es geht
Web-Tool für 3D-druckbare Karten von Städten und Bergen: Ausschnitt wählen, in Kacheln teilen (Rechteck, Sechseck, rund), STL oder 3MF ausgeben.

- Sprache: Oberfläche, Meldungen und Antworten auf Deutsch.
- Betrieb: Server auf dem Raspberry, Bedienung im Browser, Slicer unter Windows. Internet ist vorausgesetzt und erwünscht, ein Offline-Modus ist **nicht** gewünscht. Eigene Höhendateien sind eine Ergänzung.
- Kein Mehrfarbdrucker vorhanden. Wichtig ist daher „Einfarbig“: weiße Karte, Tour als zweite STL zum Einsetzen.
- Farbige Varianten trotzdem mitliefern, für später.
- Längere Rechenzeiten sind in Ordnung.
- Gewünscht für große Bilder: 15-cm-Kacheln, etwa 1,20 m breit. Drucker: Prusa MK3S und Ender 3 Pro, 0,4-mm-Düse.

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

### 1. Echte Dächer: Stufe 1 und 2 (NRW) erledigt (28.12.2026)
Stufe 1: `src/roofs.ts` baut Dachformen aus Overture und OpenStreetMap, geratene Satteldächer sind abschaltbar und standardmäßig aus.

Stufe 2: `src/lod2.ts` und die Klasse `Gebaeude` im Server setzen in NRW die amtlichen LoD2-Gebäude ein. Geklärt:
- Quelle: https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/ mit 35.022 Kacheln `LoD2_32_<Ost km>_<Nord km>_1_NW.gml` (CityGML 1.0, EPSG:25832, Höhen DHHN2016), zusammen 220 GB, Lizenz dl-de/zero-2-0. Der Browser darf direkt laden, fehlende Kacheln melden 404 aber ohne CORS-Freigabe.
- Geometrie: je Dachfläche ein Prisma bis zum Boden, oben mit `trimByPlane` geschnitten, mit 0,015 mm Überlappung vereinigt. Teile eines Gebäudes haben denselben Bezugspunkt im Gelände, sonst bekämen durchgehende Dächer Stufen.
- Geprüft mit `test/stadt.ts` an Hagen, Köln (Dom besser als aus OpenStreetMap) und Müngsten: alle Körper geschlossen. Die Rechenzeit verdoppelt sich etwa.

Offen: andere Bundesländer. Format und Aufbau sind bundesweit abgestimmt (AdV-Profil), Kachelnamen, UTM-Zone und Lizenz je Land sind **nicht geprüft**. `reader()` und `houseAreas()` sollten passen, `toUtm` kennt nur Zone 32. Weitere Referenz: Relief Web (https://relief.basmeh.de/).

### 2. Baumhöhenkarte von Meta: erledigt (28.12.2026)
Endpunkt `/api/baeume` (Klasse `Baumhoehen`), Aufbau in `src/canopy.ts`: Maxima der Karte, aufgefüllt mit einem versetzten Zufallsraster wie in `wandbild/raster.py`. Lizenz CC BY 4.0, Quellenangabe in `CANOPY_CREDIT`, mittlerer Fehler rund 2,8 m. Ob die Karte in Städten schlechter ist, sagen die Herausgeber nicht. Offen: Nadelbäume als Kegel (`leaf_type`).

### 3. Bedienung: erledigt (28.12.2026)
Reihen und Spalten über `+`/`−` am Rahmen, Drehgriff, Meldung oder Verbreiterung zu feiner Details, einheitliche Begriffe („Kachel“ statt „Fliese“).

### 4. Wahrzeichen, Brücken, Rennstrecken: erledigt (28.12.2026)
- **Wahrzeichen:** 3dmr.eu (CORS vorhanden, GLB, y oben, −z Norden, Meter). Ausnahmen beim Maßstab stehen in `FIX` (`src/landmarks.ts`). Wikidata (P4896) hat weitere rund 230 STL-Modelle, dort fehlen aber Maßstab und Ausrichtung, deshalb nicht eingebaut.
- **Brücken:** Overture `base/infrastructure`, Untertyp `bridge`, enthält jede Straßen- und Bahnbrücke als eigene Linie mit `source_tags`.
- **Rennstrecken** fehlen in Overture. Quelle ist OpenFreeMap (Klasse `raceway`), Reserve Overpass (war beim Testen überlastet).
- Weitere neue Ebenen: Straßenbahn, Seilbahnen & Lifte, Flugpisten, Stege & Molen, Parkplätze.

### Danach, von der Liste
- 30-m-Grundmodell von AWS Terrain Tiles (`src/terrain.ts`) auf Copernicus GLO-30 umstellen. `stereo/daten.py`, Funktion `grundmodell`, macht das bereits.
- Pléiades-Gletscherdaten (2 m) testen, sobald das Konto im Portal frei ist: https://www.legos.omp.eu/pgo/get-data/ . Der Import ist vorbereitet, Höhenbezug ist das Ellipsoid (wird ausgeglichen). Fitz Roy ist erfasst (2020 und 2026), die Türme von Torres del Paine nicht. Offen: Lücken an Wänden.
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

Layerland hat beim Gelände dieselbe Grundlage (Mapterhorn) und zusätzlich eigene Dateien und die Stereomessung. Genaue Dächer (LoD2) gibt es bisher nur in NRW.

## Entwickeln
Node 22, Python 3.

    npm ci
    npm run dev
    npm test                          # 44 Tests
    npm run build
    cp dist/index.html server/layerland.html
    python server/test_server.py      # 10 Tests, braucht server/requirements.txt

**Wichtig:** Der Server liefert `server/layerland.html` aus. Ohne das Kopieren nach dem Bauen sieht man Änderungen nicht. Das Bauen geht auch auf dem Laptop.

Prüfung mit echten Daten ohne Browser (schreibt STL-Dateien, prüft alle Körper):

    npx tsx test/stadt.ts 47.9955 7.8525 800 160 ausgabe '{"trees":"blobs"}' http://localhost:8080

Die Oberfläche nach Änderungen an `map.ts` und `main.ts` auch im Browser öffnen: Die Tests laden sie nicht.

Auf dem Raspberry läuft Layerland mit Docker auf Port 8080, nicht als Systemdienst:

    docker compose up -d --build
    docker compose logs --tail 20

Der Raspberry hat nur knapp 2 GB Speicher und betreibt auch Home Assistant und OctoPrint. Dort nur kleine Ausschnitte rechnen, große im Browser am Laptop. Ohne Docker: `bash server/raspberry_installieren.sh`.

## Regeln, die sich bewährt haben
- **Jeder Körper muss geschlossen sein.** Zusätzlich dürfen sich Flächen nicht an einer Kante nur berühren (`touchingEdges` in `src/model.ts`). Immer an echten Orten prüfen, nicht nur im Test.
- `npm run build` erzeugt eine einzige HTML-Datei, die auch per Doppelklick ohne Server läuft. Das soll so bleiben, Serverfunktionen sind Zugabe.
- Browserdaten nur von Quellen mit CORS laden, alles andere über den Server.
- Overpass (OpenStreetMap live) ist oft überlastet, Standard ist Overture.
- Keine Daten mit nicht kommerzieller Lizenz (Pléiades) ins öffentliche Repository.
- Der Server hat kein Passwort und gehört nur ins Heimnetz. Schreibende Anfragen prüfen die Herkunft (`eigen` in `server/server.py`), neue Endpunkte ebenso.

## Noch nie getestet
- Slicer und echter Druck, auch nicht die Passung der Einlege-Tour (voreingestellt 0,15 mm Luft je Seite).
- Echtes Windows. Die Stereomessung auf dem Raspberry könnte am Arbeitsspeicher scheitern (empfohlen 8 GB).
- Eine echte Pléiades-Datei.

## Bekannte Schwächen
- Stereomessung: schmale Nadeln (Cerro Torre, Standhardt) und senkrechte Wände bleiben ungenau. Genauigkeit steht in `PLAN-hoehenquellen.md`.
- Vereinfachte Gleise enthalten Verbindungsstücke, die es in Wirklichkeit nicht gibt.
- `hoehenmodell/` ist nur Archiv und läuft nicht mehr.
- Das Repository hat noch keine Lizenz.
