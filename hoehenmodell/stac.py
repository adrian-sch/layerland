import json,urllib.request,collections
body={"collections":["sentinel-2-l2a"],"intersects":{"type":"Point","coordinates":[-72.985,-50.948]},"datetime":"2017-01-01T00:00:00Z/2026-12-01T00:00:00Z","query":{"eo:cloud_cover":{"lt":45}},"limit":250}
u="https://earth-search.aws.element84.com/v1/search"; out=[]
while True:
    r=json.load(urllib.request.urlopen(urllib.request.Request(u,json.dumps(body).encode(),{"Content-Type":"application/json"}),timeout=50))
    out+=r['features']; n=[l for l in r['links'] if l['rel']=='next']
    if not n or not r['features'] or len(out)>900: break
    body=n[0].get('body',body)
json.dump(out,open('stac.json','w')); print(len(out))
print(collections.Counter((f['id'][:9],f['properties'].get('s2:product_uri','')[33:37]) for f in out))
f=out[0]; print(f['id'],{k:v for k,v in f['properties'].items() if 'view' in k or 'offset' in k or 'boa' in k}, f['assets']['red']['href'], f['assets']['red'].get('raster:bands'))
