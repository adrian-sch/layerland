# Wandbild Nürburgring

1,20 × 1,20 m aus 64 Kacheln zu 15 × 15 cm, Maßstab etwa 1:5.800, Gelände 1,5-fach überhöht. Eigenständige Skripte, noch nicht Teil des Web-Tools.

![Farbig](bilder/farbig_grand-prix-strecke.jpg)
![Einfarbig](bilder/einfarbig_grand-prix-strecke.jpg)

## Druckdateien
Die fertigen 3MF (rund 750 MB) liegen im eigenen Branch [`druckdateien-nuerburgring`](https://github.com/adrian-sch/layerland/tree/druckdateien-nuerburgring), damit `main` klein bleibt.

- Nur Code aktualisieren: `git pull origin main` (ein einfaches `git pull` lädt den großen Branch mit).
- Nur Code neu holen: `git clone --single-branch -b main https://github.com/adrian-sch/layerland.git`
- Nur Druckdateien: `git clone --depth 1 --single-branch -b druckdateien-nuerburgring https://github.com/adrian-sch/layerland.git nuerburgring-druck`

**Einfarbig:** weiße Karte mit Schlitz, rote Strecke separat (ebene Unterseite, von oben einsetzen). **Farbig:** je Kachel vier Teile (Creme, Waldgrün, Anthrazit, Rot). Zuerst das Teststück drucken.

## Neu rechnen
Im Projektordner:

    npm ci
    pip install -r nuerburgring-wallart/requirements.txt
    JOBS=4 bash nuerburgring-wallart/alles.sh

Dauerte hier (4 Kerne, 15 GB Speicher) rund 7 Minuten. Drei gleichzeitige Läufe von `raster.py` haben den Speicher gesprengt. Auf kleinen Rechnern `JOBS=1`, auf dem Raspberry nie getestet.

| Datei | Aufgabe |
|---|---|
| `konfig.py` | Ort, Größe, Kacheln, Überhöhung (`ZF`), Streckenbreite, Spiel |
| `holen.py` | Baumhöhen (Meta), mit `--osm` auch die Karte neu |
| `gelaende.ts` | Gelände (Mapterhorn) und mit `--gebaeude` die Gebäude (Overture), über den Code in `src/` |
| `raster.py` | Höhenraster, Strecke, Straßen, Kronen, Waldflächen |
| `kacheln.py` | Druckkörper je Kachel |
| `export.py` | Prüfung und 3MF, `extra` für Teststück und Verbinder |
| `vorschau.py` | Bilder aus den echten Druckkörpern |
| `versatz.py` | Ausschnitt suchen, der die Strecke ohne Krümel schneidet |

`daten/` enthält Karte und Gebäude vom 28.12.2026, damit das Ergebnis wiederholbar ist. Ohne Überhöhung: `ZF=1 bash nuerburgring-wallart/alles.sh`, dann in `konfig.py` die Unterkante des Teststücks (`TEST`) anpassen.

### Andere Strecke
1. In `konfig.py` und `gelaende.ts` Mitte und Größe ändern, in `konfig.py` auch `BBOX`.
2. `python3 holen.py --osm` und `npx tsx nuerburgring-wallart/gelaende.ts --gebaeude`.
3. In `raster.py` die Funktion `red()` anpassen. Sie entscheidet, welche Wege rot werden, und enthält Regeln nur für den Nürburgring.
4. `raster.py`, dann `versatz.py`. Bei Teilen unter etwa 80 mm² den Ausschnitt verschieben.

## Quellen
- Karte: OpenStreetMap-Mitwirkende (ODbL), Gebäude: Overture Maps (großteils OpenStreetMap)
- Gelände: GeoBasis-DE / LVermGeoRP 2025, DL-DE->BY-2.0, über Mapterhorn, bearbeitet
- Baumhöhen: Meta / World Resources Institute, Canopy Height
