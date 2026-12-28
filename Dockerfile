FROM python:3.13-slim-bookworm

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 NUMBA_CACHE_DIR=/tmp/numba

WORKDIR /app
COPY server/requirements.txt server/requirements.txt
COPY stereo/requirements.txt stereo/requirements.txt
# Nur fertige Pakete: Übersetzen würde auf dem Raspberry Stunden dauern
RUN pip install --no-cache-dir --only-binary=:all: -r server/requirements.txt -r stereo/requirements.txt
# rasterio braucht libexpat, im slim-Image fehlt es. Der Import prüft gleich alle Pakete.
RUN apt-get update && apt-get install -y --no-install-recommends libexpat1 && rm -rf /var/lib/apt/lists/* \
  && python -c "import cv2, numba, scipy, skimage, pyproj, rasterio"

COPY server/server.py server/hessen_lod2.json server/layerland.html server/
COPY stereo/*.py stereo/

USER 1000:1000
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=10s --start-period=60s \
  CMD ["python", "-c", "import urllib.request as u; u.urlopen('http://127.0.0.1:8080/api/stereo', timeout=8)"]
CMD ["python", "server/server.py", "--lan", "--port", "8080", "--daten", "/app/server/daten"]
