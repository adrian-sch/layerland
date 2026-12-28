"""Bündiger Sockel mit Gravur vorn und Schattenfuge zur Karte. arbeit/bau.pkl -> arbeit/sockel.pkl"""
import pickle,numpy as np,shapely
from shapely.geometry import Polygon
from shapely import affinity as af
from konfig import E as KF,pfad
from fontTools.ttLib import TTFont
from fontTools.pens.recordingPen import DecomposingRecordingPen
from manifold3d import Manifold,Mesh,CrossSection,OpType
F=TTFont(pfad('..','src','fonts','modern.ttf')); GS=F.getGlyphSet(); CM=F.getBestCmap(); UPM=F['head'].unitsPerEm; CAP=F['OS/2'].sCapHeight/UPM
def glyph(c):
    p=DecomposingRecordingPen(GS); GS[CM[ord(c)]].draw(p); R=[];cur=[]
    for op,a in p.value:
        if op=='moveTo': cur=[a[0]]
        elif op=='lineTo': cur.append(a[0])
        elif op=='qCurveTo':
            q=list(a); on=[]
            for i in range(len(q)-1): on.append((q[i],q[i+1] if i==len(q)-2 else tuple((np.array(q[i])+q[i+1])/2)))
            for c1,e in on:
                b=np.array(cur[-1],float); t=np.linspace(0,1,9)[1:,None]; cur+=[tuple(v) for v in (1-t)**2*b+2*t*(1-t)*np.array(c1)+t*t*np.array(e)]
        elif op=='curveTo':
            b=np.array(cur[-1],float); t=np.linspace(0,1,13)[1:,None]; c1,c2,e=map(np.array,a); cur+=[tuple(v) for v in (1-t)**3*b+3*t*(1-t)**2*c1+3*t*t*(1-t)*c2+t**3*e]
        elif op in('closePath','endPath'):
            if len(cur)>2: R.append(cur)
    fl=lambda r:sum(p[0]*q[1]-q[0]*p[1] for p,q in zip(r,r[1:]+r[:1]))   # im Uhrzeigersinn = Flaeche, sonst Loch
    U=lambda w:shapely.unary_union([Polygon(r).buffer(0) for r in R if fl(r)*w>0])
    return U(-1).difference(U(1))
def text(t,cap,sp=.04):
    k=cap/CAP/UPM; x=0; L=[]
    for c in t:
        g=glyph(c) if c!=' ' else None
        if g is not None: L.append(af.translate(af.scale(g,k,k,origin=(0,0)),x,0))
        x+=F['hmtx'][CM[ord(c)]][0]*k+sp*cap
    g=shapely.unary_union(L); return af.translate(g,-g.bounds[0],0)
def setz(g,x,y,a): g=af.translate(g,-g.bounds[0],0); w=g.bounds[2]; return af.translate(g,x-w*{'l':0,'m':.5,'r':1}[a],y)
d=pickle.load(open(pfad('arbeit','bau.pkl'),'rb')); f=.5
G=KF['gravur']; P=14.
T=[setz(text(G['links'],7.4,.06),-91.5,3.3,'l'),setz(text(G['rechts'],4.4,.07),91.5,7.1,'r'),setz(text(G['rechts_klein'],3.1,.16).buffer(-.05),91.5,2.6,'r')]
assert T[0].bounds[2]+4<min(T[1].bounds[0],T[2].bounds[0]),'Texte zu lang'
print('Breiten',[[round(q,1) for q in g.bounds] for g in T],'schmalster Strich ca.',min(2*max(r for r in np.arange(.1,1.5,.02) if not g.buffer(-r).is_empty) for g in T))
mf=lambda m:Manifold(Mesh(np.asarray(m[0],'f4'),np.asarray(m[1],'u4')))
sq=lambda a,z:[[x*a,y*a,z] for x in(-1,1) for y in(-1,1)]
S=Manifold.hull_points(np.array(sq(100-f,0)+sq(100,f)+sq(100,P-f)+sq(100-f,P),float)); innen=Manifold.hull_points(np.array(sq(99.3,1)+sq(99.3,P+1),float))
K=mf(d['k']).translate([0,0,P-.01]); M=Manifold.batch_boolean([S,innen,K],OpType.Add)
TIEF=.8; L=[]
for g in T:
    for p in getattr(g,'geoms',[g]):
        p=shapely.geometry.polygon.orient(p.simplify(.01)); L.append(Manifold.extrude(CrossSection([np.asarray(r.coords)[:-1] for r in (p.exterior,*p.interiors)]),TIEF+1))
G=Manifold.batch_boolean(L,OpType.Add).rotate([90,0,0]).translate([0,-100+TIEF,0])   # x bleibt, y wird Hoehe, Tiefe nach vorn
M0=M; M=max((M-G).decompose(),key=lambda q:q.volume()).simplify(.005); print('Koerper',len(M.decompose()),'Gravur mm3',round(M0.volume()-M.volume(),1),'BB',[round(q,2) for q in M.bounding_box()])
raw=lambda m:(np.asarray(m.to_mesh().vert_properties)[:,:3],np.asarray(m.to_mesh().tri_verts))
d={**d,'k':raw(M),'P':P}
if 'h' in d: d.update(h=(d['h'][0]+[0,0,P-.01],d['h'][1]),b0=d['b0']+P-.01)
pickle.dump(d,open(pfad('arbeit','sockel.pkl'),'wb'))
