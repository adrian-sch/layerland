"""Schritt 3: Druckkörper je Kachel (einfarbig mit Schlitz, Einlege-Strecke, Farbkörper). Aufruf: kacheln.py A1 A2 ..."""
from konfig import *
import sys,pickle,json,numpy as np,shapely,time,zipfile,os
from manifold3d import Manifold,Mesh,CrossSection,OpType
from shapely.geometry import box,Polygon
from scipy import ndimage as nd
os.chdir(ARBEIT)
top,gr,trk=[np.load(f'r_{k}.npy',mmap_mode='r') for k in('top','ground','trk')]; g=pickle.load(open('geo.pkl','rb'))
def grid(z,x0,y0,s=S,b=0.):
    ny,nx=z.shape; I=np.arange(nx*ny).reshape(ny,nx); xx,yy=np.meshgrid(x0+np.arange(nx)*s,y0+np.arange(ny)*s)
    v=np.r_[np.c_[xx.ravel(),yy.ravel(),z.ravel()]]; a,b_,c,e=I[:-1,:-1].ravel(),I[:-1,1:].ravel(),I[1:,1:].ravel(),I[1:,:-1].ravel()
    f1=np.abs(z[:-1,:-1]-z[1:,1:]).ravel()<=np.abs(z[:-1,1:]-z[1:,:-1]).ravel()
    t=np.r_[np.where(f1[:,None],np.c_[a,b_,c],np.c_[a,b_,e]),np.where(f1[:,None],np.c_[a,c,e],np.c_[b_,c,e])]
    rim=np.r_[I[0,:-1],I[:-1,-1],I[-1,:0:-1],I[:0:-1,0]]; m=len(rim); k=len(v); v=np.r_[v,np.c_[v[rim,:2],np.full(m,b)],[[x0+nx*s/2,y0+ny*s/2,b]]]
    r2=np.roll(rim,-1); q=k+np.arange(m); q2=np.roll(q,-1); t=np.r_[t,np.c_[rim,q,r2],np.c_[r2,q,q2],np.c_[q2,q,np.full(m,k+m)]]
    M=Manifold(Mesh(v.astype(np.float32),t.astype(np.uint32))); assert M.status().name=='NoError' and M.volume()>0,(M.status(),M.volume()); return M
def prism(p,z0,z1):
    L=[]
    for q in getattr(p,'geoms',[p]):
        if q.geom_type!='Polygon' or q.area<.02:continue
        q=shapely.geometry.polygon.orient(q); R=[np.asarray(r.coords)[:-1] for r in (q.exterior,*q.interiors)]
        L.append(Manifold.extrude(CrossSection(R),z1-z0).translate([0,0,z0]))
    return L
at=lambda a,p:a[np.clip(((p[:,1]+H)/S+.5).astype(int),0,a.shape[0]-1),np.clip(((p[:,0]+H)/S+.5).astype(int),0,a.shape[1]-1)]
def house(p,h,t):
    c=np.asarray(p.exterior.coords); z=at(gr,c); lo,m=z.min()-.8,float(np.median(z)); hh=max(h*1.25*1000/N,.6); top_=max(m+hh,z.max()+.35)
    r=p.minimum_rotated_rectangle; k=t.get('building')
    if r.geom_type!='Polygon':return []
    q=np.asarray(r.exterior.coords)[:4]; e=[np.hypot(*(q[1]-q[0])),np.hypot(*(q[2]-q[1]))]
    if e[0]<e[1]: q=np.roll(q,-1,0); e=e[::-1]
    if p.area/r.area>.8 and p.area<9 and e[1]>.6 and h<13 and k not in('roof','garage','garages','industrial','grandstand'):
        if e[1]<.9:
            u=(q[2]-q[1])/e[1]*(.9-e[1])/2; q=q+np.array([-u,-u,u,u])
        rh=.38*max(e[1],.9); ev=max(top_-rh*.45,z.max()+.2); a,b=(q[1]+q[2])/2,(q[0]+q[3])/2
        v=[[*w,lo] for w in q]+[[*w,ev] for w in q]+[[*a,ev+rh],[*b,ev+rh]]; return [Manifold.hull_points(np.array(v))]
    if e[1]<.8: p=p.buffer((.8-e[1])/2,join_style=2)
    return prism(p.simplify(.03),lo,top_)
def cutslot(tr,tb,x0,y0):
    """Einlegeteile mit ebener Unterseite: je Stück in der Fliese eine eigene Unterkante"""
    P=[];Q=[];info=[]
    rows=slice(int((y0+H)/S),int((y0+T+H)/S)+1);cols=slice(int((x0+H)/S),int((x0+T+H)/S)+1)
    z=trk[rows,cols]; ix=nd.distance_transform_edt(np.isnan(z),return_indices=True)[1] if np.isnan(z).any() else None
    if ix is not None: z=z[tuple(ix)]
    surf=grid(z+.55,x0,y0,b=-5.)
    for q in getattr(tr,'geoms',[tr]):
        if q.geom_type!='Polygon' or q.area<1:continue
        c=np.asarray(q.segmentize(.5).exterior.coords); zz=at(trk,c); zz=zz[~np.isnan(zz)]; lo=max(1.6,float(zz.min())-2.2)
        lo=round(lo/.2)*.2; P.append(Manifold.batch_boolean(prism(q,lo,140),OpType.Add)^surf); Q+=prism(q.buffer(CL,join_style=2),lo-.1,150); info.append((q.area,lo,float(zz.max())+.55-lo))
    return P,Q,info
def run(i,j):
    t0=time.time(); x0,y0=-H+i*T,-H+j*T; name=LT[NN-1-j]+str(i+1); tb=box(x0+G,y0+G,x0+T-G,y0+T-G)
    iy,ix=int((y0+H)/S),int((x0+H)/S); k=int(T/S)+1; w=grid(top[iy:iy+k,ix:ix+k],x0,y0)
    A=[];near=g['track'].buffer(CL+.45)
    for p,h,t in g['B']:
        if t.get('building')=='grandstand' or not p.intersects(tb):continue
        p2=p.difference(near) if p.intersects(near) else p
        for q in getattr(p2,'geoms',[p2]):
            if q.geom_type=='Polygon' and q.area>.3:A+=house(q,h,t)
    for p,t in g['st']:
        if p is None or not p.intersects(tb):continue
        p=p.difference(near); c=np.asarray(p.convex_hull.exterior.coords); zl=at(gr,c); d0=p.distance(g['track']); d1=max(shapely.distance(shapely.points(c),g['track'])); ns=max(3,int((d1-d0)/.5)); 
        for s in range(ns):
            q=p.difference(g['track'].buffer(d0+(d1-d0)*s/ns)) if s else p
            A+=prism(q,zl.min()-1,zl.max()+.35+2.3*(s+1)/ns)
    for l,k_ in g['wall']:
        if not l.intersects(tb):continue
        b=l.buffer(.35 if k_=='city_wall' else .25,cap_style=2,quad_segs=2).difference(near); hh={'city_wall':1.1,'wall':.45,'guard_rail':.4}[k_]
        for q in shapely.unary_union([b]).geoms if hasattr(b,'geoms') else [b]:
            if q.is_empty or q.area<.05:continue
            for a in np.arange(np.floor(q.bounds[0]/2)*2,q.bounds[2],2):
                for c in np.arange(np.floor(q.bounds[1]/2)*2,q.bounds[3],2):
                    r=q.intersection(box(a-.02,c-.02,a+2.02,c+2.02))
                    for u in getattr(r,'geoms',[r]):
                        if u.geom_type=='Polygon' and u.area>.03: z=at(gr,np.asarray(u.exterior.coords)); A+=prism(u,z.min()-.6,z.mean()+hh)
    tr=g['track'].intersection(tb.buffer(-.1)); P,Q,info=cutslot(tr,tb,x0,y0) if tr.area>1 else ([],[],[])
    w=Manifold.batch_boolean([w]+A,OpType.Add) if A else w
    cube=lambda a,b,c,x,y,z:Manifold.cube([a,b,c]).translate([x,y,z])
    w=w^cube(T-2*G,T-2*G,250,x0+G,y0+G,0)
    # Schwalbenschwanz-Taschen auf der Rückseite, je zwei pro Innenkante
    K=[]
    for e,(dx,dy) in enumerate([(1,0),(-1,0),(0,1),(0,-1)]):
        if not(0<=i+dx<NN and 0<=j+dy<NN):continue
        for o in(round(T*.25),round(T*.75)):
            cx,cy=(x0+(T if dx>0 else 0),y0+o) if dx else (x0+o,y0+(T if dy>0 else 0))
            pts=np.array([(-9,-5),(0,-2.6),(9,-5),(9,5),(0,2.6),(-9,5)],float); pts=pts if dx else pts[:,::-1]
            K+=prism(Polygon(pts+[cx,cy]).buffer(.15,join_style=2),-1,2.4)
    # Warnen, falls ein Schlitz durch eine Tasche läuft
    W0=w
    if Q:
        S_=Manifold.batch_boolean(Q,OpType.Add)
        for kk in K:
            if not (kk.translate([0,0,.8])^S_).is_empty(): print('! Tasche trifft Schlitz',name)
    pk=lambda m:(np.asarray(m.to_mesh().vert_properties)[:,:3].astype(np.float32),np.asarray(m.to_mesh().tri_verts)); sh=[-x0,-y0,0]
    big=lambda m:max(m.decompose(),key=lambda q:q.volume()); Kk=Manifold.batch_boolean(K,OpType.Add)
    W0=big((W0-Kk).simplify(.02)); mono=big(W0-S_) if Q else W0; mono=big(mono.simplify(.01)); P=[p.simplify(.01) for p in P]
    # Farbkörper: 2D überschneidungsfrei, je eine Schale unter der Oberfläche
    clip=lambda L:shapely.unary_union([q.intersection(tb) for q in L if q.intersects(tb)]) if L else Polygon()
    bld=clip([p.buffer(.03) for p,_,_ in g['B']]+[p for p,_ in g['st'] if p is not None]); T2=g['track'].intersection(tb)
    thin=lambda p:p.buffer(-.18).buffer(.18,quad_segs=3).simplify(.03)
    rd=thin(clip(g['road']).difference(bld).difference(T2.buffer(.45))); wd=thin(clip(g['wood']).difference(bld).difference(T2.buffer(.45)).difference(rd))
    low=lambda a,dz:grid(np.asarray(a[iy:iy+k:2,ix:ix+k:2])-dz,x0,y0,s=S*2,b=-9.)
    C={}; cuts=[]
    lg=low(gr,1.5)
    for n_,p in(('Wald',wd),('Strassen',rd)):
        L=prism(p,0,200)
        if L:
            c=Manifold.batch_boolean(L,OpType.Add)-lg; m=W0^c
            if m.volume()>.2: C[n_]=m;cuts.append(c)
    if T2.area>1:
        rows=slice(iy,iy+k);cl=slice(ix,ix+k); z=np.array(trk[rows,cl]); id_=nd.distance_transform_edt(np.isnan(z),return_indices=True)[1]; z=z[tuple(id_)]
        pr=Manifold.batch_boolean(prism(T2,0,200),OpType.Add); C['Strecke']=(pr^grid(z+.55,x0,y0,b=-5.))-grid(z-1.4,x0,y0,b=-5.); cuts.append(pr-grid(z-1.4,x0,y0,b=-5.))
    C['Land']=big(W0-Manifold.batch_boolean(cuts,OpType.Add)) if cuts else W0
    v=sum(m.volume() for m in C.values()); C={q:m.translate(sh) for q,m in C.items()}
    pickle.dump(dict(name=name,w=pk(mono.translate(sh)),r=[pk(p.translate(sh)) for p in P],c={q:pk(m) for q,m in C.items()},info=info),open(f'out/{name}.pkl','wb'))
    b=mono.bounding_box(); print(name,mono.status().name,'Drei',mono.num_tri(),{q:m.num_tri() for q,m in C.items()},'h %.1f'%b[5],'Vol %.0f O %.0f'%(mono.volume()/1000,mono.surface_area()/100),'dV %.1f'%(v-W0.volume()),'rot',[(round(a),round(lo,1),round(h,1)) for a,lo,h in info],'%.0fs'%(time.time()-t0),flush=True)
if __name__=='__main__':
    for a in sys.argv[1:] or ALLE: run(int(a[1:])-1,NN-1-LT.index(a[0]))
