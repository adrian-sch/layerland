#!/usr/bin/env bash
# Alles bauen: Karte, Sockel, Druckdateien, Vorschau
set -e
cd "$(dirname "$0")"
python3 bau.py
python3 sockel.py
python3 export.py
python3 vorschau.py arbeit/sockel.pkl ausgabe/vorschau.png 1800 950 20 -45,-430,170 0,-10,18 6
