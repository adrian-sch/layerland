"""Prüfen und 3MF schreiben, lagerichtig für das Druckbett des Prusa MK3S (250 x 210 mm)."""
import pickle,zipfile,numpy as np,shapely
from shapely.geometry import Point
from manifold3d import Manifold,Mesh,OpType,CrossSection
import os
from konfig import pfad
O=pfad('ausgabe','')
d=pickle.load(open(pfad('arbeit','sockel.pkl'),'rb')); k0=pickle.load(open(pfad('arbeit','bau.pkl'),'rb'))
mf=lambda m:Manifold(Mesh(np.asarray(m[0],'f4'),np.asarray(m[1],'u4'))); raw=lambda M:(np.asarray(M.to_mesh().vert_properties)[:,:3],np.asarray(M.to_mesh().tri_verts))
ring=lambda p:[np.asarray(shapely.geometry.polygon.orient(p).exterior.coords)[:-1]]; ex=lambda p,h:Manifold.extrude(CrossSection(ring(p)),h); add=lambda L:Manifold.batch_boolean(L,OpType.Add)
def closed(v,t):
    v=np.round(v.astype(float),3);_,i=np.unique(v,axis=0,return_inverse=True);t=i.ravel()[t];t=t[(t[:,0]!=t[:,1])&(t[:,1]!=t[:,2])&(t[:,0]!=t[:,2])].astype('i8');e=np.r_[t[:,[0,1]],t[:,[1,2]],t[:,[2,0]]];n=len(v)+1;return np.array_equal(np.sort(e[:,0]*n+e[:,1]),np.sort(e[:,1]*n+e[:,0]))
CR='OpenStreetMap-Mitwirkende (ODbL); enthaelt veraenderte Copernicus-Sentinel-Daten; Copernicus DEM GLO-30; Meta/WRI Canopy Height (CC BY 4.0)'
def w3(fn,obs):
    X=[f'<?xml version="1.0" encoding="UTF-8"?><model unit="millimeter" xml:lang="de" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02"><metadata name="Copyright">{CR}</metadata><resources><basematerials id="1"><base name="Weiss" displaycolor="#F2F1EC"/><base name="Rot" displaycolor="#D0101A"/></basematerials>']
    for k,(n,c,(v,t)) in enumerate(obs):
        assert closed(v,t),n; X.append(f'<object id="{k+2}" type="model" name="{n}" pid="1" pindex="{c}"><mesh><vertices>'+''.join(['<vertex x="%.3f" y="%.3f" z="%.3f"/>'%tuple(q) for q in v.tolist()])+'</vertices><triangles>'+''.join(['<triangle v1="%d" v2="%d" v3="%d"/>'%tuple(q) for q in t.tolist()])+'</triangles></mesh></object>')
    X.append('</resources><build>'+''.join(f'<item objectid="{k+2}"/>' for k in range(len(obs)))+'</build></model>')
    with zipfile.ZipFile(O+fn,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        z.writestr('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>')
        z.writestr('_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="r0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'); z.writestr('3D/3dmodel.model',''.join(X))
K=mf(d['k']).translate([125,105,0]); w3('Karte_mit_Sockel_weiss.3mf',[('Torres del Paine',0,raw(K))]); w3('Karte_weiss.3mf',[('Torres del Paine',0,raw(mf(k0['k']).translate([125,105,0])))])
print('Karte',[round(q,1) for q in K.bounding_box()],'Körper',len(K.decompose()))
if 'H0' in d:
    H0,hoch=d['H0'],d['hoch']
    def herz(luft,punkte):   # Tasche hat fest 0,15 mm; das Herz wird größer oder kleiner
        p=H0.buffer(.15-luft,join_style=2); L=[ex(p,hoch-.5)]+[ex(p.buffer(-.1*(s+1)),hoch-.5+.1*(s+1)) for s in range(5)]; M=add(L)-add([ex(p,.2)-ex(p.buffer(-.2),.2)])
        return M-add([ex(Point(1.6*(i-(punkte-1)/2),3.9).buffer(.45),.4) for i in range(punkte)])
    HL=[herz(.10,1),herz(.15,2),herz(.20,3)]; E=mf(d['k']); st=d['ORT']
    print('Einsetzen, Kollision mm³:',[round((E^h.translate([st[0],st[1],d['b0']+z])).volume(),4) for h in HL for z in(.001,2,15)])
    w3('Herz_rot.3mf',[(f'Herz {n}',1,raw(h.translate([95+22*i,100,0]))) for i,(h,n) in enumerate(zip(HL,('eng (1 Punkt)','normal (2 Punkte)','locker (3 Punkte)')))])
    # Teststück: Ausschnitt der Gravur rechts, oben dieselbe Tasche
    T=mf(d['k'])^Manifold.cube([89,12,13.5]).translate([11,-100,0]); T=T-ex(H0.buffer(.15,join_style=2),9).translate([20,-96.8,10.5]); assert len(T.decompose())==1
    w3('Testdruck_weiss.3mf',[('Testdruck',0,raw(T.translate([70,199,0])))])
