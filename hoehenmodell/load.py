import json,os,numpy as np,rasterio,concurrent.futures as cf
from rasterio.windows import from_bounds
os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN='EMPTY_DIR',CURL_CA_BUNDLE='/root/.ccr/ca-bundle.crt',GDAL_HTTP_TIMEOUT='25',GDAL_HTTP_MAX_RETRY='2')
B=(637000,4349500,646000,4358500) # UTM18S
F=json.load(open('stac.json'))
def rd(h,n):
    with rasterio.open(h) as d: return d.read(1,window=from_bounds(*B,d.transform),out_shape=(n,n))
def one(f):
    try:
        s=rd(f['assets']['scl']['href'],450); bad=np.isin(s,[0,1,3,8,9,10]).mean(); 
        if bad>.12: return None
        p=f['properties']
        return dict(id=f['id'],orb=p['s2:product_uri'][33:37],saz=p['view:sun_azimuth'],sel=p['view:sun_elevation'],vaz=p.get('view:azimuth',{'R010':135.5,'R053':288.2}[p['s2:product_uri'][33:37]]),vin=p.get('view:incidence_angle',{'R010':3.14,'R053':9.6}[p['s2:product_uri'][33:37]]),bad=bad,snow=(s==11).mean(),scl=s,r=rd(f['assets']['red']['href'],900),n=rd(f['assets']['nir']['href'],900))
    except Exception as e: return str(e)[:100]
with cf.ThreadPoolExecutor(16) as ex: R=list(ex.map(one,F))
E_=[r for r in R if isinstance(r,str)]; G=[r for r in R if isinstance(r,dict)]
print(len(R),'gut',len(G),'Fehler',len(E_),E_[:2])
np.save('scenes.npy',np.array(G,dtype=object),allow_pickle=True)

