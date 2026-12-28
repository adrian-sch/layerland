# Layerland-Server

Liefert das Tool im Browser aus und macht eigene Höhendaten nutzbar. Gerechnet wird im Browser, der Server braucht kaum Leistung.

## Raspberry Pi (empfohlen)

Voraussetzung: Raspberry Pi OS **64-bit** (Bookworm oder neuer).

1. Ordner `layerland-server` auf den Raspberry kopieren, zum Beispiel ins Home-Verzeichnis.
2. Im Terminal: `bash ~/layerland-server/server/raspberry_installieren.sh`
3. Auf dem Windows-Laptop `http://raspberrypi.local:8080` öffnen (Name des Geräts anpassen, sonst die IP-Adresse nehmen).

Der Server startet danach bei jedem Hochfahren.

- Protokoll: `journalctl -u layerland -e`
- Neu starten: `sudo systemctl restart layerland`
- Entfernen: `sudo systemctl disable --now layerland`

Der Server hat **kein Passwort**: Jeder im Heimnetz kann ihn öffnen und Dateien hochladen. Den Port 8080 nicht im Router freigeben.

## Ohne Raspberry

- **Windows:** Python von python.org installieren, dann `server\windows_starten.bat` doppelklicken.
- **Linux:** `python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python server.py`

## Höhendaten hinzufügen

Im Tool unter „Eigene Höhendaten“ hineinziehen oder in den Ordner `daten/` kopieren und „Datenordner neu einlesen“ drücken. Große Dateien (mehrere GB) besser kopieren. Einzelheiten stehen in `daten/LIESMICH.txt`.

- Die Umrisse erscheinen orange in der Ansicht „Höhenquellen“.
- „beste verfügbare“ nutzt eigene Dateien automatisch, wo sie liegen. Außerhalb gilt die nächstbeste Quelle, die Ränder werden überblendet.
- Zählt eine Datei die Höhe anders (Pléiades oft ab Ellipsoid statt ab Meeresspiegel), gleicht das Tool den festen Versatz aus und sagt es dazu.

Für das 30-m-Gelände, Straßen und Gebäude braucht das Tool weiterhin Internet.

## Höhen aus Satellitenbildern messen

Für steile Berge ohne amtliche Daten. Im Tool: Ausschnitt wählen (bis 14 km), Ansicht „Höhenquellen“, „Geht das hier?“, dann „Messung starten“. Das Ergebnis wird automatisch als Quelle ausgewählt. Die Messung läuft auf dem Server weiter, auch wenn der Browser geschlossen wird. Es läuft immer nur eine.

Während der Messung liegen die Satellitenbilder in `server/daten/.bilder_…` statt im Arbeitsspeicher und werden danach gelöscht.

Die Messung braucht deutlich mehr Leistung als der Rest: empfohlen sind 8 GB Arbeitsspeicher. Reicht der Raspberry nicht, denselben Ordner auf dem Laptop starten (siehe „Ohne Raspberry“, dort zusätzlich `../stereo/requirements.txt` installieren), dort messen und die `.tif` aus `server/daten/` im Tool auf dem Raspberry hochladen.

Auch ohne Tool möglich:

    cd stereo
    ../server/.venv/bin/python hoehen_stereo.py "Fitz Roy" -49.278 -73.068 --km 9

Unter Windows `..\server\.venv\Scripts\python`. Die Datei `.unsicher` neben dem Ergebnis ist ein GeoTIFF mit dem Unterschied zweier unabhängiger Messungen in Metern: Werte über 15 sind mit Vorsicht zu genießen.
