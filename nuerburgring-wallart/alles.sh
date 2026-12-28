#!/usr/bin/env bash
# Gesamter Ablauf. Je Arbeitsprozess etwa 2 bis 3 GB Speicher einplanen: JOBS=1 auf kleinen Rechnern.
set -euo pipefail
cd "$(dirname "$0")"; J=${JOBS:-4}
python3 holen.py
(cd .. && npx tsx nuerburgring-wallart/gelaende.ts)
python3 raster.py
K=$(python3 -c 'from konfig import *; print(*ALLE, sep="\n")')
echo "$K" | xargs -P"$J" -n4 python3 kacheln.py
echo "$K" | xargs -P"$J" -n4 python3 export.py
python3 export.py extra
