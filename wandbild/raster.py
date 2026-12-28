"""Schritt 2: Höhenraster, Strecke, Straßen, Wald. Schreibt r_*.npy und geo.pkl nach ARBEIT.
Was zur Strecke gehört, entscheidet red(): für einen anderen Ort dort anpassen."""
import gzip,contourpy
from konfig import *
import json,math,numpy as np,rasterio,shapely,time
from shapely.geometry import LineString,Polygon,MultiPolygon,box
from shapely.ops import unary_union,polygonize,linemerge
from scipy import ndimage as nd
from scipy.spatial import cKDTree
import cv2,pickle
os.chdir(ARBEIT); t0=time.time(); R=6378137; M=json.load(open('dem.json')); K=math.cos(math.radians(M['lat']))*1000/N
mm=lambda lon,lat:((R*math.radians(lon)-MX)*K,(R*math.log(math.tan(math.pi/4+math.radians(lat)/2))-MY)*K)
P=lambda g:[mm(q['lon'],q['lat']) for q in g if q]
n=int(2*H/S)+1; o=round((-H-M['x0'])/S)
dem=np.fromfile('dem.f32','<f4').reshape(M['ny'],M['nx'])[o:o+n,o:o+n].astype(np.float32); assert dem.shape==(n,n); dem=(dem-dem.min())*ZF
E=json.load(gzip.open(HIER+'/daten/osm.json.gz'))['elements']; W=box(-H-5,-H-5,H+5,H+5)
def cover(geoms):
    """Flächenanteil je Rasterpunkt (geglättete Kanten)"""
    im=np.zeros((n*2,n*2),np.uint8); sh=4; f=lambda c:np.round(((np.asarray(c)[:,:2]+H)/S*2+.5)*16).astype(np.int32)
    for g in geoms:
        for p in getattr(g,'geoms',[g]):
            if p.is_empty or p.geom_type!='Polygon':continue
            if len(p.interiors): cv2.fillPoly(im,[f(p.exterior.coords)]+[f(r.coords) for r in p.interiors],255,cv2.LINE_AA,sh)
            else: cv2.fillPoly(im,[f(p.exterior.coords)],255,cv2.LINE_AA,sh)
    return cv2.resize(im,(n,n),interpolation=cv2.INTER_AREA).astype(np.float32)/255
def area(e):
    try:
        if e['type']=='way':
            g=P(e['geometry']); return Polygon(g).buffer(0) if len(g)>3 else None
        L=lambda r:unary_union(list(polygonize(unary_union([LineString(P(m['geometry'])) for m in e['members'] if m['type']=='way' and m.get('role')==r and len(m.get('geometry',[]))>1])))) 
        return L('outer').difference(L('inner'))
    except Exception: return None
rw=[e for e in E if e['type']=='way' and e.get('tags',{}).get('highway')=='raceway']
def red(e):
    if e['id'] in(1149161211,1149161209): return False
    t=e['tags']; s=str(t.get('name',''))+str(t.get('note',''))
    if 'Anbindung zur' in s and 'Nord' not in s: return True
    if any(k in s for k in('Boxen','allycross','24h','Anbindung')) or t.get('surface')=='gravel' or 'pitlane' in str(t): return False
    return 'width' in t or 'wikipedia' in t
RL=[(LineString(P(e['geometry'])),'bridge' in e['tags'] and e['tags']['bridge']!='no') for e in rw if red(e)]
print('Strecke km',sum(l.length for l,_ in RL)*N/1e6)
# Höhe entlang der Strecke: Brücken überspannen, dann glätten
ctr=[];cz=[]
sample=lambda a,p:nd.map_coordinates(a,[(p[:,1]+H)/S,(p[:,0]+H)/S],order=1,mode='nearest')
mg=linemerge([l for l,_ in RL]); br=unary_union([l.buffer(2.1) for l,b in RL if b])
for l in getattr(mg,'geoms',[mg]):
    d=np.arange(0,l.length,.2); p=np.array([l.interpolate(x).coords[0] for x in d]); z=sample(dem,p)
    ok=~shapely.contains_xy(br,p[:,0],p[:,1]) 
    if ok.sum()>1: z=np.interp(d,d[ok],z[ok])
    z=nd.gaussian_filter1d(z,12,mode='wrap' if l.is_ring else 'nearest'); ctr.append(p);cz.append(z)
ctr=np.concatenate(ctr);cz=np.concatenate(cz)
track=unary_union([l.buffer(WR/2) for l,_ in RL]).buffer(.6).buffer(-.6).simplify(.02)
track=unary_union([Polygon(p.exterior,[r for r in p.interiors if Polygon(r).buffer(-.7).area>6]) for p in getattr(track,'geoms',[track])])
print('Strecke Teile',len(getattr(track,'geoms',[track])),track.area,time.time()-t0)
# Gelände an die Strecke anschmiegen
ys,xs=np.nonzero(cover([track.buffer(4.5)])>0); q=np.c_[xs*S-H,ys*S-H]; dd,ii=cKDTree(ctr).query(q,k=6,workers=4)
w=1/(dd+.05)**2; tz=(cz[ii]*w).sum(1)/w.sum(1); trz=np.full((n,n),np.nan,np.float32); trz[ys,xs]=tz
a=np.clip((dd[:,0]-1.9)/2.6,0,1); a=a*a*(3-2*a); g0=dem.copy(); g0[ys,xs]=tz*(1-a)+dem[ys,xs]*a
# Straßen, Plätze, Kies
RD={'motorway':1.6,'trunk':1.6,'primary':1.5,'secondary':1.3,'tertiary':1.15,'primary_link':1,'secondary_link':1,'tertiary_link':1,'unclassified':.9,'residential':.85,'living_street':.8,'pedestrian':.8,'service':.65,'raceway':1.2}
gras=[];main=[];tr=[];park=[];kies=[];wat=[];needle=[];broad=[];wall=[]
for e in E:
    t=e.get('tags',{}); h=t.get('highway')
    if e['type']=='node':continue
    if h and e['type']=='way' and not(t.get('area')=='yes') and len(e['geometry'])>1:
        if t.get('tunnel') not in(None,'no'):continue
        if h in RD and not(h=='raceway' and red(e)): main.append(LineString(P(e['geometry'])).buffer(RD[h]/2,quad_segs=4))
        elif h=='track': tr.append(LineString(P(e['geometry'])).buffer(.3,quad_segs=3))
        continue
    if t.get('barrier') in('wall','city_wall','guard_rail') and e['type']=='way' and len(e['geometry'])>1: wall.append((LineString(P(e['geometry'])),t['barrier']))
    if t.get('waterway') in('river','stream') and e['type']=='way' and t.get('tunnel') in(None,'no'): wat.append(LineString(P(e['geometry'])).buffer(.3 if t['waterway']=='stream' else .5))
    if t.get('natural')=='water': wat.append(area(e))
    if t.get('amenity')=='parking' or 'area:highway' in t or t.get('aeroway')=='helipad' or (h and t.get('area')=='yes'): park.append(area(e))
    if t.get('surface') in('grass','ground','dirt','earth','grass_paver') and t.get('amenity')=='parking': gras.append(area(e))
    if t.get('natural') in('shingle','sand'): kies.append(area(e))
    if t.get('landuse')=='forest' or t.get('natural')=='wood': (needle if t.get('leaf_type')=='needleleaved' else broad if t.get('leaf_type')=='broadleaved' else []).append(area(e))
cl=lambda L:[g for g in L if g is not None and not g.is_empty]
main,tr,park,kies,wat,needle,broad=map(cl,(main,tr,park,kies,wat,needle,broad))
cm,ct,cp,ck,cw,cn,cb=[cover(x) for x in(main,tr,park,kies,wat,needle,broad)]; print('Raster',cn.mean(),cb.mean(),time.time()-t0)
# Kronen
with rasterio.open('baumhoehe.tif') as d:
    c=d.read(1).astype(np.float32); T=d.transform
gx=(np.arange(n)*S-H)/K+MX; gy=(np.arange(n)*S-H)/K+MY
mx,my=np.meshgrid(((gx-T.c)/T.a-.5).astype(np.float32),((gy-T.f)/T.e-.5).astype(np.float32))
chm=cv2.remap(cv2.GaussianBlur(c,(0,0),.8),mx,my,cv2.INTER_LINEAR)
bl=json.load(gzip.open(HIER+'/daten/gebaeude.json.gz')); B=[]
for b in bl:
    for pg in b['p']:
        try:g=Polygon([mm(*q[:2]) for q in pg[0]],[[mm(*q[:2]) for q in r] for r in pg[1:]]).buffer(0)
        except Exception:continue
        if g.intersects(W) and g.area>.35: B.append((g,b['h'],b['t']))
st=[(area(e),e['tags']) for e in E if e.get('tags',{}).get('leisure')=='bleachers']
free=np.maximum.reduce([cover([track.buffer(1.0)]),cover([g.buffer(.35) for g,_,_ in B]),cover([g.buffer(.3) for g,_ in st]),np.clip(cover([g.buffer(.15) for g in main]),0,1),ck,cw*.8,ct*.75,cp*(chm<8)])
h=chm*(1-free); rng=np.random.default_rng(7)
rng=np.random.default_rng(7); pt=1.35
j=cv2.GaussianBlur(chm,(0,0),1.2)+rng.random((n,n))*.02; pk=(j==nd.maximum_filter(j,footprint=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(5,5))))&(h>3)
py,px=np.nonzero(pk); real=np.c_[px,py]*S
ax=np.arange(0,2*H,pt); ay=np.arange(0,2*H,pt*.87); X,Y=np.meshgrid(ax,ay); X=X+(np.arange(len(ay))%2)[:,None]*pt/2
f=np.c_[X.ravel(),Y.ravel()]+rng.uniform(-.27,.27,(X.size,2))*pt; f=f[(f<2*H-.3).all(1)&(f>.3).all(1)]
at=lambda a,p:a[np.clip((p[:,1]/S+.5).astype(int),0,n-1),np.clip((p[:,0]/S+.5).astype(int),0,n-1)]
f=f[at(h,f)>3]; f=f[cKDTree(real).query(f,workers=4)[0]>.8*pt]; pc=np.r_[real,f]; ph=at(chm,pc)*rng.uniform(.84,1.12,len(pc)); isn=at(cn,pc)>.5
rad=np.clip(.45+ph*.014,.55,.92)*rng.uniform(.9,1.12,len(pc))
print('Bäume',len(pc),'Wald km²',(h>3).mean()*(BREITE_M/1000)**2,time.time()-t0)
yy,xx=np.nonzero((cv2.dilate(h,np.ones((7,7)))>3)); q=np.c_[xx,yy]*S; dd,ii=cKDTree(pc).query(q,k=4,workers=4)
r=dd/rad[ii]; hh=ph[ii]
dome=np.where(isn[ii],np.clip(1-.62*r,0,1),np.sqrt(np.clip(1-.72*r*r,0,1)))*(r<1.25)
tree=np.zeros((n,n),np.float32); tree[yy,xx]=(dome*hh).max(1)
fl=cv2.GaussianBlur(h,(0,0),1.5)*.45; can=np.maximum(tree,np.where(h>3,fl*.9,0))*(1-free)
mpm=1000/N; Z=(g0-dem.min())+5.5
noise=cv2.GaussianBlur(rng.normal(0,1,(n,n)).astype(np.float32),(0,0),1.1); noise/=noise.std()
off=-.45*np.maximum(cm,cp*.6)-.22*ct*(1-cm)-.5*cw; off=np.minimum(off,0)-.35*ck*(1-cm)+ck*(1-cm)*np.clip(noise*.13,-.25,.3)
near=cover([track.buffer(.9)]); off*=1-near
ground=Z.copy(); top=Z+off+can*mpm*1.15
for k,a in dict(top=top,ground=ground,trk=(trz-dem.min())+5.5).items(): np.save(f'r_{k}.npy',a.astype(np.float32))
def vec(f,amin,tol=.05):
    c=contourpy.contour_generator(np.arange(n)*S-H,np.arange(n)*S-H,f,fill_type='OuterOffset'); L=[]
    for pts,off in zip(*c.filled(.5,9)):
        R=[pts[a:b] for a,b in zip(off[:-1],off[1:])]; p=Polygon(R[0],[q for q in R[1:] if Polygon(q).area>.6]).simplify(tol).buffer(0)
        L+=[q for q in getattr(p,'geoms',[p]) if q.area>amin]
    return L
wood=vec(cv2.GaussianBlur(((h>3)&(free<.5)).astype(np.float32),(0,0),1.3),1.1); road=list(getattr(unary_union([unary_union(park).difference(unary_union([g for g in gras if g is not None]))]+main),'geoms',[]))
pickle.dump(dict(track=track,B=B,st=st,wall=wall,wood=wood,road=road),open('geo.pkl','wb'))
print('Höhe',top.min(),top.max(),len(B),len(wood),len(road),time.time()-t0)
