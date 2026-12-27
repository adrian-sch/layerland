import numpy as np,json,urllib.request,urllib.parse,os,re,rasterio,concurrent.futures as cf
from rasterio.windows import from_bounds
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',CURL_CA_BUNDLE='/root/.ccr/ca-bundle.crt',GDAL_HTTP_TIMEOUT='60',GDAL_NUM_THREADS='1')
S={}
for g in np.load('scenes.npy',allow_pickle=True):
    k=g['id'][10:18]+g['orb']
    if g['id'][10:18]>='20210401' and g['snow']<.33 and g['bad']<.08: S[k]=g
print(len(S),'Kandidaten')
api='https://storage.googleapis.com/storage/v1/b/gcp-public-data-sentinel-2/o?fields=prefixes,items(name)&'
def ls(p,delim='/'):
    q={'prefix':p}; 
    if delim: q['delimiter']=delim
    return json.load(urllib.request.urlopen(api+urllib.parse.urlencode(q),timeout=25))
def one(k):
    g=S[k]
    try:
        r=ls(f"tiles/18/F/XJ/{g['id'][:3]}_MSIL1C_{k[:8]}T"); c=[p for p in r.get('prefixes',[]) if k[8:] in p]
        if not c: return k,None
        f=ls(sorted(c)[-1]+'GRANULE/',None)['items']; f=[x['name'] for x in f if x['name'].endswith('_B08.jp2')][0]
        with rasterio.open('/vsicurl/https://storage.googleapis.com/gcp-public-data-sentinel-2/'+urllib.parse.quote(f)) as d: a=d.read(1,window=from_bounds(637000,4349500,646000,4358500,d.transform)).astype('f4')
        if re.search(r'_N0[4-9]\d\d_',f): a-=1000
        return k,dict(orb=g['orb'],saz=g['saz'],sel=g['sel'],vaz=g['vaz'],vin=g['vin'],snow=g['snow'],scl=g['scl'],n=a)
    except Exception as e: return k,str(e)[:80]
with cf.ThreadPoolExecutor(12) as ex: R=dict(ex.map(one,S))
ok={k:v for k,v in R.items() if isinstance(v,dict)}; print('L1C',len(ok),[v for v in R.values() if not isinstance(v,dict)][:4])
for k in sorted(ok): v=ok[k]; print(k,round(v['saz']),round(v['sel']),round(v['snow'],2),v['n'].mean().round())
np.save('l1c.npy',ok,allow_pickle=True)
