"""Druckkörper: Karte, auf Wunsch mit Herztasche und Herz. Einheiten mm. Ergebnis: arbeit/bau.pkl"""
import json,gzip,numpy as np,cv2,shapely,pickle
from shapely.geometry import Polygon,LineString,Point,box
from shapely.ops import unary_union,polygonize
from scipy import ndimage as nd
from manifold3d import Manifold,Mesh,CrossSection,OpType
from konfig import mm,W,E as KF,pfad
ZF=float(KF['ueberhoehung']); S=.2; n=1001; k=200/W*ZF; BODEN=5.
z=np.load(pfad('daten','gelaende.npz'))['dm'].astype('f4')/10                       # 0,1-mm-Raster in m
z=nd.gaussian_filter(z,.8)[::2,::2].astype('f8')
E=json.load(gzip.open(pfad('daten','osm.json.gz')))['elements']; F=box(-101,-101,101,101)
P=lambda G:[mm(q['lon'],q['lat']) for q in G if q]
def area(e):
    try:
        if e['type']=='way': return Polygon(P(e['geometry'])).buffer(0)
        L=lambda r:unary_union(list(polygonize(unary_union([LineString(P(m['geometry'])) for m in e['members'] if m['type']=='way' and (m.get('role') or 'outer')==r and len(m.get('geometry') or [])>1]))))
        return L('outer').difference(L('inner'))
    except Exception as x: print('Fläche',e['id'],x)
def cover(G):
    f=8; m=np.zeros((n*4,n*4),np.uint8); q=lambda c:np.round(((np.asarray(c)[:,:2]+100)/S+.5)*4*16-8).astype(np.int32)
    for g in G:
        for p in getattr(g,'geoms',[g]):
            if p.geom_type=='Polygon' and not p.is_empty: cv2.fillPoly(m,[q(p.exterior.coords)]+[q(r.coords) for r in p.interiors],255,cv2.LINE_8,4)
    return cv2.resize(m,(n,n),interpolation=cv2.INTER_AREA).astype(float)/255
lakes=[];riv=[]
for e in E:
    t=e.get('tags',{})
    if t.get('natural')=='water':
        a=area(e)
        if a is not None and a.intersects(F): lakes.append((a,t))
    if t.get('waterway')=='river' and e['type']=='way' and t.get('tunnel') is None: riv.append(LineString(P(e['geometry'])).buffer(.28 if 'Paine' in t.get('name','') or 'Grey' in t.get('name','') else .22))
see=unary_union([a for a,t in lakes if a.area>1.2 and t.get('water') not in('river','stream')]); fluss=unary_union([a.buffer(.12) for a,t in lakes if t.get('water') in('river','stream')]+riv).difference(see)
Z=z*k
# Seen: je See eine Ebene, Ufer knapp darüber
seeh=np.full((n,n),np.nan); cs=np.zeros((n,n)); stand={}
see=unary_union([Polygon(p.exterior,[r for r in p.interiors if Polygon(r).buffer(-.45).area>.15]) for p in getattr(see,'geoms',[see])]).buffer(-.2).buffer(.2,quad_segs=4)
parts=[p for p in getattr(see,'geoms',[see]) if p.area>2.5 and p.buffer(-.4).area>.4]
see=unary_union(parts)
for p in parts:
    c=cover([p]); m=c>.6
    if m.sum()<6: continue
    h=np.median(Z[m]); seeh[c>0]=h; cs=np.maximum(cs,c)
    ring=(cv2.dilate((c>0).astype(np.uint8),np.ones((5,5)))>0)&(c<.5); Z[ring]=np.maximum(Z[ring],h+.05)
cs=np.where(np.isnan(seeh),0,cs); Z=np.where(cs>0,Z*(1-cs)+(np.nan_to_num(seeh)-.55)*cs,Z)
cf=cover([fluss])*(1-cs); Z=Z-.4*np.clip(cf*1.6,0,1)
# Wald: feine Kuppen, nicht maßstäblich
chm=np.load(pfad('daten','baumhoehen.npz'))['h'].astype('f4')/10; g=np.linspace(0,800,n); yy,xx=np.meshgrid(g,g,indexing='ij'); h=nd.map_coordinates(nd.gaussian_filter(chm,1.2),[yy,xx],order=1); wald=np.clip((h-3)/4,0,1)*(1-cs)*(1-np.clip(cf*2,0,1))
rng=np.random.default_rng(3); pt=1.0; X,Y=np.meshgrid(np.arange(0,200,pt),np.arange(0,200,pt*.87)); X=X+(np.arange(len(Y))%2)[:,None]*pt/2
pc=np.c_[X.ravel(),Y.ravel()]+rng.uniform(-.2,.2,(X.size,2)); from scipy.spatial import cKDTree
iy,ix=np.nonzero(wald>.05); dd,ii=cKDTree(pc).query(np.c_[ix,iy]*S); am=rng.uniform(.75,1.2,len(pc)); kup=np.zeros((n,n)); kup[iy,ix]=np.sqrt(np.clip(1-(dd/.62)**2,0,1))*am[ii]*.42
Z=Z+kup*wald
Z=Z-Z.min()+BODEN
def herzform(B):   # Quadrat auf der Spitze (rechter Winkel), oben zwei Halbkreise; Spitze im Ursprung
    q=B/(1+2**-.5); r=q/2**.5
    return unary_union([Polygon([(0,0),(r,r),(0,2*r),(-r,r)])]+[Point(v*r/2,1.5*r).buffer(q/2,quad_segs=48) for v in(-1,1)])
def grid(z,b=0.):
    I=np.arange(n*n).reshape(n,n); a=np.linspace(-100,100,n); xx,yy=np.meshgrid(a,a); v=np.c_[xx.ravel(),yy.ravel(),z.ravel()]
    a,b_,c,e=I[:-1,:-1].ravel(),I[:-1,1:].ravel(),I[1:,1:].ravel(),I[1:,:-1].ravel(); f=(np.abs(z[:-1,:-1]-z[1:,1:])<=np.abs(z[:-1,1:]-z[1:,:-1])).ravel()[:,None]
    t=np.r_[np.where(f,np.c_[a,b_,c],np.c_[a,b_,e]),np.where(f,np.c_[a,c,e],np.c_[b_,c,e])]
    rim=np.r_[I[0,:-1],I[:-1,-1],I[-1,:0:-1],I[:0:-1,0]]; m=len(rim); q0=len(v); v=np.r_[v,np.c_[v[rim,:2],np.full(m,b)],[[0,0,b]]]; r2=np.roll(rim,-1); q=q0+np.arange(m); q2=np.roll(q,-1)
    t=np.r_[t,np.c_[rim,q,r2],np.c_[r2,q,q2],np.c_[q2,q,np.full(m,q0+m)]]; M=Manifold(Mesh(v.astype('f4'),t.astype('u4'))); assert M.status().name=='NoError' and M.volume()>0; return M
ring=lambda p:[np.asarray(shapely.geometry.polygon.orient(p).exterior.coords)[:-1]]
def fase(p,h,f=.5,fu=0.):  # Körper mit Fase oben, unten optional
    L=[Manifold.extrude(CrossSection(ring(p)),h-f)]
    for s in range(5):
        a=f*(s+1)/5; L.append(Manifold.extrude(CrossSection(ring(p.buffer(-a,join_style=2))),h-f+a))
    return Manifold.batch_boolean(L,OpType.Add)
M=grid(Z).simplify(.012)
# Fase unten gegen Elefantenfuß
f=.5; R=Manifold.hull_points(np.array([[sx*(100-f),sy*(100-f),0] for sx in(-1,1) for sy in(-1,1)]+[[sx*100,sy*100,f] for sx in(-1,1) for sy in(-1,1)]+[[sx*100,sy*100,300] for sx in(-1,1) for sy in(-1,1)],float)); M=M^R
raw=lambda m:(np.asarray(m.to_mesh().vert_properties)[:,:3],np.asarray(m.to_mesh().tri_verts)); D=dict(Z=Z)
H=KF.get('herz')
if H:   # Tasche mit 0,15 mm Luft, Boden 3 mm unter der tiefsten Stelle am Herzort
    ORT=np.array(mm(H['lon'],H['lat'])); H0=herzform(float(H['breite'])); LUFT=.15; TIEF=3.
    i=int(round((ORT[1]+106)/S)); j=int(round((ORT[0]+100)/S)); b0=float(Z[max(0,i-15):i+15,max(0,j-15):j+15].min())-TIEF
    assert b0>=1,'Boden unter dem Herz zu dünn'
    tasche=Manifold.extrude(CrossSection(ring(shapely.affinity.translate(H0,*ORT).buffer(LUFT,join_style=2))),300).translate([0,0,b0]); M=M-tasche
    hoch=TIEF+1.4; sit=fase(H0,hoch).translate([ORT[0],ORT[1],b0]); D.update(h=raw(sit),H0=H0,hoch=hoch,b0=b0,ORT=ORT)
K=max(M.decompose(),key=lambda q:q.volume()).simplify(.01); D['k']=raw(K)
if H: print('Herz: Kollision',[(K^sit.translate([0,0,q])).volume() for q in(.001,2,20)],'Boden darunter',round(b0,2))
print('Körper',len(K.decompose()),'Dreiecke',K.num_tri(),'cm³',round(K.volume()/1000,2),'Höhe',round(K.bounding_box()[5],2)); pickle.dump(D,open(pfad('arbeit','bau.pkl'),'wb'))
