@echo off
cd /d "%~dp0"
if not exist .venv py -3 -m venv .venv
.venv\Scripts\python -m pip install --quiet --only-binary=:all: -r requirements.txt
.venv\Scripts\python -m pip install --quiet --only-binary=:all: -r ..\stereo\requirements.txt
start "" http://localhost:8080
.venv\Scripts\python server.py --port 8080
pause
