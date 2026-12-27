#!/usr/bin/env bash
# Richtet den Layerland-Server ein und startet ihn bei jedem Hochfahren.
# Aufruf im Ordner "server":  bash raspberry_installieren.sh
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
[ "$(id -u)" -ne 0 ] || { echo "Bitte ohne sudo starten, das Skript fragt selbst danach."; exit 1; }
case "$(uname -m)" in aarch64|x86_64) ;; *) echo "Nötig ist ein 64-Bit-System (Raspberry Pi OS 64-bit), gefunden: $(uname -m)"; exit 1;; esac
python3 -m venv --help >/dev/null 2>&1 && python3 -c 'import ensurepip' 2>/dev/null || sudo apt-get install -y python3-venv
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install --quiet --upgrade pip
.venv/bin/pip install --quiet --only-binary=:all: -r requirements.txt
# Für die Stereomessung; ohne sie läuft alles andere trotzdem
if [ -f ../stereo/requirements.txt ]; then
  .venv/bin/pip install --quiet --only-binary=:all: -r ../stereo/requirements.txt || echo "Hinweis: Die Stereomessung ließ sich nicht installieren, der Rest funktioniert."
fi
sudo tee /etc/systemd/system/layerland.service >/dev/null <<EOF
[Unit]
Description=Layerland
After=network-online.target
Wants=network-online.target

[Service]
User=$(id -un)
WorkingDirectory=$PWD
ExecStart="$PWD/.venv/bin/python" "$PWD/server.py" --lan --port 8080
Restart=on-failure

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable layerland
sudo systemctl restart layerland  # auch nach einem Update die neue Fassung starten
echo "Fertig. Im Heimnetz öffnen: http://$(hostname).local:8080 oder http://$(hostname -I | cut -d' ' -f1):8080"
