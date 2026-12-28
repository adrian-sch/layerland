#!/usr/bin/env python3
"""Baut hessen_lod2.json: Welches Archiv des hessischen Downloadcenters liegt wo?

Hessen gibt die Gebäude (LoD2) je Gemeinde oder Stadtteil ab, ohne Lage im Namen. Die Ausdehnung steht am Anfang jeder Datei, deshalb
genügen je Archiv die ersten Kilobytes.  Nur nötig, wenn sich Namen im Downloadcenter ändern:  python hessen_index.py
"""
import concurrent.futures as cf, json, re, struct, sys, time, urllib.parse, urllib.request, zlib
from pathlib import Path

HOST = 'https://gds.hessen.de'
REST = HOST + '/INTERSHOP/rest/WFS/HLBG-Geodaten-Site/-/downloadcenter'
ORDNER = '3D-Daten/3D-Gebäudemodelle/3D-Gebäudemodelle LoD2'


def hole(url, teil=None, mal=4):
    for i in range(mal):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'layerland', **({'Range': f'bytes=0-{teil - 1}'} if teil else {})}), timeout=40) as r: return r.read(teil) if teil else r.read()
        except OSError:
            if i == mal - 1: raise
            time.sleep(2 + 4 * i)


def liste(pfad, seite=1):
    return json.loads(hole(REST + '?' + urllib.parse.urlencode({'path': pfad, 'page': seite})))


def dateien(kreis):
    out, seite, soll = {}, 1, 1
    while len(out) < soll and seite < 60:
        r = liste(f'{ORDNER}/{kreis}', seite)['searchresult']; soll = int(r.get('paging', {}).get('total', 0)); seite += 1
        out.update(dict.fromkeys(d['downloadLink']['uri'].split(ORDNER + '/')[1] for d in r.get('downloads', [])))
    if len(out) != soll: raise SystemExit(f'{kreis}: {len(out)} statt {soll} Archive')
    return [n for n in out if n.endswith('.zip')]


def lage(name):
    """[West, Süd, Ost, Nord] in Metern"""
    tag = time.strftime('%Y%m%d'); b = hole(f'{HOST}/downloadcenter/{tag}/' + urllib.parse.quote(f'{ORDNER}/{name}'), 6000)
    if b[:4] != b'PK\x03\x04': raise ValueError('kein ZIP')
    n, m = struct.unpack('<HH', b[26:30]); s = zlib.decompressobj(-15).decompress(b[30 + n + m:]).decode('utf8', 'replace')
    a, c = (re.search(rf'{k}Corner[^>]*>\s*([\d.]+) ([\d.]+)', s) for k in ('lower', 'upper'))
    return [int(float(a[1])), int(float(a[2])), int(float(c[1])) + 1, int(float(c[2])) + 1]


def main():
    kreise = [k['name'] for k in liste(ORDNER)['navigation']]; fehlt = []
    with cf.ThreadPoolExecutor(3) as x:
        namen = [n for l in x.map(dateien, kreise) for n in l]; print(len(kreise), 'Kreise,', len(namen), 'Archive', flush=True)
        def eins(n):
            try: return n, lage(n)
            except Exception as e: fehlt.append(f'{n}: {type(e).__name__} {e}'); return n, None
        out = {}
        for i, (n, b) in enumerate(x.map(eins, namen)):
            if b: out[n] = b
            if i % 250 == 0: print(i, flush=True)
    ziel = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).with_name('hessen_lod2.json')
    ziel.write_text(json.dumps(dict(sorted(out.items())), ensure_ascii=False, separators=(',', ':')).replace('],"', '],\n"')); print(len(out), 'geschrieben, ohne Lage:', len(fehlt), *fehlt[:10], sep='\n')


if __name__ == '__main__': main()
