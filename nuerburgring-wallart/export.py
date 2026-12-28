"""Schritt 4: prüfen (geschlossen, ein Körper, Strecke kollisionsfrei einsetzbar) und 3MF schreiben. "extra" = Teststück und Verbinder."""
from konfig import *
import sys,pickle,zipfile,numpy as np
from manifold3d import Manifold,Mesh,OpType,CrossSection
os.chdir(ARBEIT); O=AUSGABE+'/'
def mf(m): return Manifold(Mesh(m[0].astype(np.float32),m[1].astype(np.uint32)))
def raw(M): q=M.to_mesh(); return np.asarray(q.vert_properties)[:,:3],np.asarray(q.tri_verts)
def closed(v,t):
    v=np.round(v.astype(float),3); _,i=np.unique(v,axis=0,return_inverse=True); t=i.ravel()[t]; t=t[(t[:,0]!=t[:,1])&(t[:,1]!=t[:,2])&(t[:,0]!=t[:,2])].astype(np.int64)
    e=np.r_[t[:,[0,1]],t[:,[1,2]],t[:,[2,0]]]; n=len(v)+1; a=np.sort(e[:,0]*n+e[:,1]); b=np.sort(e[:,1]*n+e[:,0]); return np.array_equal(a,b)
def w3(fn,obs,grp=None):
    X=['<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="de" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Copyright">OpenStreetMap-Mitwirkende (ODbL); GeoBasis-DE / LVermGeoRP; Overture Maps; Meta/WRI Canopy Height</metadata><resources><basematerials id="1"><base name="Weiss" displaycolor="#F2F1EC"/><base name="Rot" displaycolor="#D81E1A"/><base name="Creme" displaycolor="#E9E2CF"/><base name="Waldgruen" displaycolor="#3F6144"/><base name="Anthrazit" displaycolor="#3B3D40"/></basematerials>']
    for k,(n,c,(v,t)) in enumerate(obs):
        X.append(f'<object id="{k+2}" type="model" name="{n}" pid="1" pindex="{c}"><mesh><vertices>'+''.join(['<vertex x="%.3f" y="%.3f" z="%.3f"/>'%tuple(q) for q in v.tolist()])+'</vertices><triangles>'+''.join(['<triangle v1="%d" v2="%d" v3="%d"/>'%tuple(q) for q in t.tolist()])+'</triangles></mesh></object>')
    if grp: X.append(f'<object id="{len(obs)+2}" type="model" name="{grp}"><components>'+''.join(f'<component objectid="{k+2}"/>' for k in range(len(obs)))+'</components></object>')
    X.append('</resources><build>'+(f'<item objectid="{len(obs)+2}"/>' if grp else ''.join(f'<item objectid="{k+2}"/>' for k in range(len(obs))))+'</build></model>')
    with zipfile.ZipFile(fn,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        z.writestr('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr('_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>')
        z.writestr('3D/3dmodel.model',''.join(X))
for d in('einfarbig','einfarbig/Karte_weiss','einfarbig/Strecke_rot','farbig'): os.makedirs(O+d,exist_ok=True)
for a in sys.argv[1:] or ALLE+['extra']:
    if a=='extra':
        p=pickle.load(open(f'out/{TEST[0]}.pkl','rb')); W=mf(p['w']); X0,Y0,Z0=TEST[1:]; big=lambda T:max(T.decompose(),key=lambda m:m.volume()); T=big(W^Manifold.cube([60,60,200]).translate([X0,Y0,Z0])).translate([-X0,-Y0,-Z0])
        r=[m.translate([-X0,-Y0,-m.bounding_box()[2]]) for R_ in p['r'] for m in (mf(R_)^Manifold.cube([59.8,59.8,200]).translate([X0+.1,Y0+.1,Z0])).decompose() if m.volume()>20]
        w3(O+'Teststueck_weiss.3mf',[('Teststueck',0,raw(T))]); w3(O+'Teststueck_rot.3mf',[(f'Strecke_{i+1}',1,raw(m)) for i,m in enumerate(r)])
        cc={q:mf(p['c'][q])^Manifold.cube([60,60,200]).translate([X0,Y0,Z0]) for q in p['c']}; w3(O+'Teststueck_farbig.3mf',[(q,dict(Land=2,Wald=3,Strassen=4,Strecke=1)[q],raw(cc[q].translate([-X0,-Y0,-Z0]))) for q in cc],'Teststueck')
        print('Test',T.bounding_box(),[tuple(round(x,1) for x in m.bounding_box()) for m in r],closed(*raw(T)),[closed(*raw(m)) for m in r],[(q,closed(*raw(cc[q]))) for q in cc])
        k=Manifold.extrude(CrossSection([np.array([(-8.9,-5),(0,-2.6),(8.9,-5),(8.9,5),(0,2.6),(-8.9,5)],float)]),2.2); L=[k.translate([11+20*(i%7),7+12*(i//7),0]) for i in range(75)]
        w3(O+'Verbinder_75x.3mf',[('Verbinder',0,raw(Manifold.batch_boolean(L,OpType.Add)))]); print('Verbinder',Manifold.batch_boolean(L,OpType.Add).bounding_box()); continue
    p=pickle.load(open(f'out/{a}.pkl','rb')); W=mf(p['w']); R=[mf(r) for r in p['r']]
    col=[max((W^r.translate([0,0,z])).volume() for z in(0,2,12)) for r in R]
    ok=[closed(*p['w'])]+[closed(*r) for r in p['r']]; bb=W.bounding_box()
    w3(O+f'einfarbig/Karte_weiss/{a}_weiss.3mf',[(a,0,p['w'])])
    if R: w3(O+f'einfarbig/Strecke_rot/{a}_rot.3mf',[(f'{a}_Strecke_{i+1}',1,raw(m.translate([0,0,-m.bounding_box()[2]]))) for i,m in enumerate(R)])
    CO=dict(Land=2,Wald=3,Strassen=4,Strecke=1); c=p['c']; ok+=[closed(*c[q]) for q in c]; w3(O+f'farbig/{a}_farbig.3mf',[(q,CO[q],c[q]) for q in CO if q in c],a)
    print(a,'OK' if all(ok) and max(col+[0])<.01 and len(W.decompose())==1 else 'FEHLER','geschlossen',ok,'Kollision mm³',[round(c,3) for c in col],'Körper',len(W.decompose()),[round(x,2) for x in bb],'MB %.1f'%(os.path.getsize(O+f'einfarbig/Karte_weiss/{a}_weiss.3mf')/1e6),flush=True)
