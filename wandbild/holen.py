"""Schritt 1a: Baumhöhen (Meta) und Karte (OpenStreetMap). Mit --osm die Karte frisch laden statt aus daten/osm.json.gz."""
import gzip, json, math, sys, time, urllib.parse, urllib.request
import rasterio
from rasterio.windows import from_bounds
from konfig import *
s, w, n, o = BBOX; R = 6378137
X = lambda l: R * math.radians(l); Y = lambda a: R * math.log(math.tan(math.pi / 4 + math.radians(a) / 2))
def quadkey(lat, lon, z=9):
    x = int((lon + 180) / 360 * 2**z); y = int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * 2**z)
    return ''.join(str(((x >> i) & 1) + 2 * ((y >> i) & 1)) for i in range(z - 1, -1, -1))
ks = {quadkey(a, b) for a in (s, n) for b in (w, o)}
if len(ks) > 1: sys.exit(f'Ausschnitt liegt auf mehreren Baumhöhen-Dateien {ks}: zusammensetzen ist noch nicht eingebaut.')
with rasterio.open(f'/vsicurl/https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{ks.pop()}.tif') as d:
    f = from_bounds(X(w), Y(s), X(o), Y(n), d.transform).round_offsets().round_lengths(); a = d.read(1, window=f)
    with rasterio.open(ARBEIT + '/baumhoehe.tif', 'w', driver='GTiff', width=a.shape[1], height=a.shape[0], count=1, dtype='uint8', crs=d.crs, transform=d.window_transform(f), compress='deflate') as z: z.write(a, 1)
print('Baumhöhen', a.shape, 'höchster Wert', a.max(), 'm')
if '--osm' in sys.argv:
    b = f'({s},{w},{n},{o})'; q = '[out:json][timeout:60];(' + ''.join(f'{t}{b};' for t in (
        'way[highway]', 'way[natural]', 'relation[natural]', 'way[landuse]', 'relation[landuse]', 'way[amenity=parking]', 'way[barrier]', 'way[man_made]', 'way[waterway]', 'way[leisure]', 'way[surface][!highway]', 'way[historic]', 'node[natural=tree]')) + ');out geom;'
    for i in range(6):
        url = ('https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter')[i % 2]
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, urllib.parse.urlencode({'data': q}).encode(), {'User-Agent': 'map-print/1.0'}), timeout=90).read(); m = json.loads(r)
            if m.get('remark') or not m['elements']: raise ValueError(m.get('remark', 'leer'))
            gzip.open(HIER + '/daten/osm.json.gz', 'wb').write(r); print('OSM', len(m['elements']), 'Objekte'); break
        except Exception as e: print(url, e); time.sleep(20)
    else: sys.exit('Overpass nicht erreichbar, später noch einmal versuchen.')
