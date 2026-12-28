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

## Neu: Torres del Paine (`torres-del-paine-wallart/`)
Eigenständige Python-Skripte, ein Druckstück von 20 × 20 cm mit Sockel und Gravur, Ablauf in der README dort. Der Ordner `wandbild/` heißt jetzt `nuerburgring-wallart/`; bleibt nach dem `git pull` ein alter Ordner `wandbild/` übrig, enthält er nur nicht versionierte Zwischenstände.

- **Persönliche Angaben** (Gravur, Herzposition) gehören nur in `persoenlich.json`. Git ignoriert sie, das Repository ist öffentlich.
- **Mehrere Farbkanäle messen und den Median nehmen** beseitigt viele falsche Nadeln der Stereomessung. Kandidat für `stereo/` und das Tool. An Eiswänden bleibt es unsicher.
- **Gravur:** Schrifthöhe ab etwa 3 mm mit 0,65-mm-Strichen und weiter Laufweite kommt in den Druckbahnen einer 0,4-mm-Düse vollständig an. Schriftkonturen als Fläche minus Löcher vereinigen, nicht per XOR: Montserrat hat überlappende Konturen, sonst entstehen Lücken in „4“, „8“ und „d“.
- **Einlegeteile:** Tasche mit 0,15 mm Luft, Teile in drei Passungen mit Punkten auf der Unterseite. Kleine Teile brauchen 3 mm Brim.
- **Slicer:** PrusaSlicer läuft auf der Kommandozeile (`prusa-slicer -g --load profil.ini`). Damit lassen sich Zeit, Gewicht, Warnungen und die Gravur in den Bahnen vorab prüfen.
- Geprüft: geschlossene Körper, MK3S-Profil ohne Warnungen. **Nicht** getestet: Druck und Passung.

## Neu: Wandbild Nürburgring (`nuerburgring-wallart/`)
Eigenständige Skripte (Python und etwas TypeScript), die an echten Daten zeigen, was das Tool noch nicht kann: echte Baumhöhen, Tribünen, Giebeldächer, Einlege-Strecke über viele Kacheln, Farbkörper. Ablauf und Dateien: `nuerburgring-wallart/README.md`. Druckdateien: Branch `druckdateien-nuerburgring` (rund 750 MB, Code daher mit `git pull origin main` holen).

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

### 1. Echte Dächer: Stufe 1 und 2 erledigt (28.12.2026)
Stufe 1: `src/roofs.ts` baut Dachformen aus Overture und OpenStreetMap, geratene Satteldächer sind abschaltbar und standardmäßig aus.

Stufe 2: `src/lod2.ts` und die Klasse `Gebaeude` im Server setzen in Deutschland die amtlichen LoD2-Gebäude ein.
- **Format:** überall CityGML 1.0 nach AdV-Profil, Höhen DHHN2016. Berlin, Brandenburg, Mecklenburg-Vorpommern und Sachsen in UTM 33, sonst UTM 32. Bayern schreibt die Wurzel ohne `core:`.
- **Adressen, Kachelgröße und Raster** stehen in `Gebaeude.LAENDER` und noch einmal in `LANDS`; ein Test vergleicht beide. Baden-Württemberg beginnt bei ungeraden Kilometern.
- **Archive ganzer Länder** (Hamburg, Bremen, Sachsen-Anhalt, Saarland) liest der Server per Teilabruf, geladen wird nur die eine Kachel. Hamburgs Adresse trägt ein Datum und muss bei neuen Ständen von Hand geändert werden.
- **Hessen** gibt Archive je Gemeinde oder Stadtteil ab. `server/hessen_lod2.json` sagt, welches wo liegt; `server/hessen_index.py` baut es neu (etwa eine Minute).
- **Teile ohne Grundfläche:** Sachsen modelliert Kuppeln so (Frauenkirche), dort gilt die Dachfläche als Grundriss.
- **Geometrie:** je Dachfläche ein Prisma bis zum Boden, oben mit `trimByPlane` geschnitten, mit 0,015 mm Überlappung vereinigt. Teile eines Gebäudes haben denselben Bezugspunkt im Gelände, sonst bekämen durchgehende Dächer Stufen.
- **Geprüft** mit `test/stadt.ts`: Hagen, Köln, Müngsten, Dresden, München, Frankfurt, Berlin, alle Körper geschlossen. Von den übrigen Ländern wurde je eine Kachel geladen und gezählt, aber kein Modell gerechnet.

Offen: **Thüringen** antwortete nur mit „Dienst nicht verfügbar“. Adresse und Raster stammen aus einer Liste von 2022 und sind ungeprüft. Die Lizenz für Bremen, Hessen und das Saarland stammt aus zweiter Hand (https://deukos.de/blog/lod2-gebaeudemodelle-deutschland).

### 2. Baumhöhenkarte von Meta: erledigt (28.12.2026)
Endpunkt `/api/baeume` (Klasse `Baumhoehen`), Aufbau in `src/canopy.ts`: Maxima der Karte, aufgefüllt mit einem versetzten Zufallsraster wie in `nuerburgring-wallart/raster.py`. Lizenz CC BY 4.0, Quellenangabe in `CANOPY_CREDIT`, mittlerer Fehler rund 2,8 m. Ob die Karte in Städten schlechter ist, sagen die Herausgeber nicht. Offen: Nadelbäume als Kegel (`leaf_type`).

### 3. Bedienung: erledigt (28.12.2026)
Reihen und Spalten über `+`/`−` am Rahmen, Drehgriff, Meldung oder Verbreiterung zu feiner Details, einheitliche Begriffe („Kachel“ statt „Fliese“).

### 4. Wahrzeichen, Brücken, Rennstrecken: erledigt (28.12.2026)
- **Wahrzeichen:** 3dmr.eu (CORS vorhanden, GLB, y oben, −z Norden, Meter). Ausnahmen beim Maßstab stehen in `FIX` (`src/landmarks.ts`). Wikidata (P4896) hat weitere rund 230 STL-Modelle, dort fehlen aber Maßstab und Ausrichtung, deshalb nicht eingebaut.
- **Brücken:** Overture `base/infrastructure`, Untertyp `bridge`, enthält jede Straßen- und Bahnbrücke als eigene Linie mit `source_tags`. Unterbau wählbar (`p.bridges`): Mauer, Sockel, Damm, Viadukt. Brücken kommen in `model.ts` erst nach allen Ebenen zum Gelände, damit unter Bögen Fluss und Straße Platz haben. Im Druck noch nicht getestet.
- **Menü:** Die Gruppen der Ebenenliste stehen in `GROUPS` (`src/layers.ts`), unabhängig von der Reihenfolge in `LAYERS`, die den Vorrang bestimmt.
- **Rennstrecken** fehlen in Overture. Quelle ist OpenFreeMap (Klasse `raceway`), Reserve Overpass (war beim Testen überlastet).
- Weitere neue Ebenen: Straßenbahn, Seilbahnen & Lifte, Flugpisten, Stege & Molen, Parkplätze.

### 5. Höhenmodell, Markierungen, Durchfahrten: erledigt (28.12.2026)
- **Grundgelände:** Copernicus GLO-30 (über Mapterhorn), wo es nichts Feineres gibt; AWS bleibt Reserve. Vergleich in `PLAN-hoehenquellen.md`.
- **Markierungen** (`src/markers.ts`, `markBodies` in `src/model.ts`): Haus einfärben, durch Symbol ersetzen oder Symbol setzen; einfarbig als Teil zum Einstecken.
- **Durchfahrten** (`passages` in `src/bridges.ts`): Straßen und Flüsse laufen unter geschlossenen Brücken durch, Anlass war das Sonnborner Kreuz. Bei 1 : 8.000 reicht die Höhe dort oft nicht.
- **Unsichere Stellen** der Stereomessung: Endpunkt `/api/unsicher/<id>`, Anzeige in der Ansicht „Höhenquellen“.
- **Titel:** Die Messung hat ein eigenes Namensfeld. Ein Sockeltitel aus der Ortssuche verschwindet, wenn der Ort den Ausschnitt verlässt.

### 6. Offen, als Nächstes: Stereomessung in drei Farbkanälen
**Schon da:** `server/daten/Torres_del_Paine_v2_stereo.tif`, das verbesserte Gelände des ganzen Massivs (24,6 × 14,6 km, 10 m, UTM 18S). Das Tool lädt es ohne Codeänderung, in Auswahl und „beste verfügbare“. Dort gewinnt bei gleicher Auflösung die alphabetisch letzte Datei, daher der Name mit „v2“. Die ältere `Torres_del_Paine_stereo.tif` bleibt vorerst zum Vergleich, erst nach Rückfrage löschen. Zum Ansehen Vorlage „Berge“ nehmen: Die Stadt-Glättung von 1,5 mm bügelt die Türme weg.

**Aufgabe:** Das Verfahren in `stereo/` einbauen, damit jede neue Messung davon profitiert.
1. `stereo/daten.py` lädt bisher nur `f['assets']['nir']`. Den Kanal wählbar machen und dieselben Aufnahmen auch mit `red` und `green` lesen.
2. `messung()` und `putzen()` je Kanal laufen lassen, dann je Bildpunkt den Median nehmen. Punkte mit Unsicherheit über 40 m vorher weglassen, sofern ein anderer Kanal dort etwas hat.
3. Unsicherheit = Maximum aus dem Median der drei Unsicherheiten und der Streuung zwischen den Kanälen. Nach `.unsicher` schreiben wie bisher.
4. Unruhige Stellen vertrauensgewichtet glätten, schmale Restspitzen kappen. Vorlage: `torres-del-paine-wallart/gelaende.py`. Die Sonderregel für den Westen und die feste Gipfelliste dort sind **nur** für Torres del Paine und gehören nicht ins allgemeine Verfahren.
5. Im Tool als Option „gründlich“ anbieten. Rechenzeit grob dreifach, auf dem Raspberry die Kanäle nacheinander rechnen (Arbeitsspeicher).

**Abnahme:** Matterhorn, Eiger, Triglav und Romsdal gegen die amtlichen Höhen (Tabelle in `PLAN-hoehenquellen.md`). Nur übernehmen, wenn der Fehler dort nicht steigt. An Torres del Paine war das Ergebnis sichtbar ruhiger, gegen genaue Vergleichsdaten ist es aber **noch nicht** geprüft.

### Zurückgestellt (Entscheidung vom 28.12.2026)
Einzelbäume aus OpenStreetMap, Ebenen auf vier Filamente gruppieren, Pléiades-Gletscherdaten (Import ist vorbereitet, Lizenz nicht kommerziell), Thüringen (Dienst antwortete nicht).

## Vergleichbare Angebote
Nur aus Suchergebnissen, die Seiten selbst waren nicht erreichbar.

| Angebot | Höhendaten | Kartendaten | Ergebnis |
|---|---|---|---|
| [Weltstück](https://weltstueck.de/) | Mapterhorn | OpenStreetMap | fertiger Druck, PLA matt, Sockel 15 mm |
| [TrailMark3D](https://www.trailmark3d.com/) | Mapterhorn | nicht geprüft | STL, 3MF; Pro 10 $ im Monat |
| [TopoRoute3D](https://toporoute3d.com/) | Mapterhorn | nicht geprüft | 3MF ab 1,99 £, gerahmter Druck ab 75 £ |
| [Solarplot](https://solarplot.art/) | AWS Terrain Tiles | OpenStreetMap, Baumregister einzelner Städte | DXF, IFC, 3DM, OBJ für CAD |
| [Relief Web](https://relief.basmeh.de/) | Landesvermessungen, swissALTI3D | LoD2-Gebäude, swissBUILDINGS3D | nicht geprüft |

Layerland hat beim Gelände dieselbe Grundlage (Mapterhorn) und zusätzlich eigene Dateien und die Stereomessung. Genaue Dächer (LoD2) gibt es bisher nur in Deutschland.

## Entwickeln
Node 22, Python 3.

    npm ci
    npm run dev
    npm test                          # 61 Tests
    npm run build
    cp dist/index.html server/layerland.html
    python server/test_server.py      # 15 Tests, braucht server/requirements.txt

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

## Zuschnitt: Insel, Oval, gezeichneter Umriss

- `src/cut.ts`: `cutRings` liefert den Umriss in Modell-mm, `cutTiles` verteilt ihn auf die Kacheln (`Tile.rings`), `rebase` legt den tiefsten Punkt neu fest. `ModelBuilder` schneidet nur noch mit `tile.rings ?? [tile.poly]`.
- Küste kommt immer aus Overture (`loadWaters`), unabhängig von Kartenquelle und Wasserebene. Reihenfolge: Meer, dann Seen, dann Flüsse, zuletzt Dämme bis 240 m Breite trennen (Sylt).
- Reste unter 80 mm² gehen an die Nachbarkachel, die dadurch etwas über ihr Rastermaß hinausragen kann. Einzelne Inseln unter 25 mm² und Teile schmaler als 0,8 mm entfallen.
- Getestet mit Madeira, Mainau, Sylt und Manhattan. Noch nicht gedruckt, Zeichnen mit dem Finger nicht auf einem echten Gerät probiert.
- `server/daten/Madeira_5m.tif`: amtliches 5-m-Modell der ganzen Insel, auf Wunsch des Besitzers im Repository. Quelle: dados.gov.pt, eine Lizenz ist dort nicht angegeben, vor Verkauf von Drucken bei der DROTe nachfragen. Rund 12.700 Fehlwerte (bis -999 m) sind entfernt. „Felsgipfel ergänzen“ dort ausschalten.
