"""Vorschau per Strahlverfolgung: vorschau.py arbeit/sockel.pkl bild.png breite hoehe blickwinkel kamera ziel [strahlen]"""
import sys,pickle,numpy as np,trimesh
from trimesh.ray.ray_pyembree import RayMeshIntersector as RI
from PIL import Image
f0,o,w,h,fov=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4]),float(sys.argv[5]); cam,tg=[np.array([float(x) for x in a.split(',')]) for a in sys.argv[6:8]]; SP=int(sys.argv[8]) if len(sys.argv)>8 else 4
d=pickle.load(open(f0,'rb')); PAL=np.array([[.90,.895,.88],[.78,.03,.05],[.42,.33,.26]]); V=[];F=[];C=[];k=0
tisch=(np.array([[-3e3,-3e3,-.02],[3e3,-3e3,-.02],[3e3,3e3,-.02],[-3e3,3e3,-.02]]),np.array([[0,1,2],[0,2,3]]))
for (v,t),c in[(d['k'],0)]+([(d['h'],1)] if 'h' in d else [])+[(tisch,2)]: V.append(v);F.append(t.astype('i8')+k);C.append(np.full(len(t),c));k+=len(v)
V=np.concatenate(V);F=np.concatenate(F);C=np.concatenate(C);m=trimesh.Trimesh(V,F,process=False);fn=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]]);fn/=np.linalg.norm(fn,axis=1)[:,None]+1e-12
R=RI(m);f=tg-cam;f/=np.linalg.norm(f);up=np.array([0,1,0.]) if abs(f[2])>.98 else np.array([0,0,1.]);r=np.cross(f,up);r/=np.linalg.norm(r);u=np.cross(r,f);t=np.tan(np.radians(fov)/2);sun=np.array([float(q) for q in __import__('os').environ.get('SUN','-.75,-.32,.62').split(',')]);sun/=np.linalg.norm(sun);rng=np.random.default_rng(1);acc=np.zeros((h*w,3))
for s in range(SP):
    X,Y=np.meshgrid((np.arange(w)+rng.random((1,w))-w/2)/(h/2)*t,-(np.arange(h)[:,None]+rng.random((h,1))-h/2)/(h/2)*t);D=(f+X[...,None]*r+Y[...,None]*u).reshape(-1,3);D/=np.linalg.norm(D,axis=1)[:,None]
    tri=R.intersects_first(np.broadcast_to(cam,D.shape),D);ok=tri>=0;col=np.full((len(D),3),[.42,.33,.26]);a=tri[ok];n=fn[a];p0=V[F[a,0]];P=cam+D[ok]*(((p0-cam)*n).sum(1)/((D[ok]*n).sum(1)))[:,None]+n*.01
    sd=sun+rng.normal(0,.03,3);L=np.clip((n*sd).sum(1),0,1)*~R.intersects_any(P,np.broadcast_to(sd,P.shape))*.85;amb=0
    for _ in range(3):
        e=rng.normal(size=P.shape);e/=np.linalg.norm(e,axis=1)[:,None];e+=n;e/=np.linalg.norm(e,axis=1)[:,None]+1e-9;amb=amb+~R.intersects_any(P,e)
    col[ok]=(L[:,None]*[1,.96,.9]+(amb/3*.4)[:,None]*[.92,.97,1.05])*PAL[C[a]];acc+=col
Image.fromarray((np.clip(acc/SP,0,1).reshape(h,w,3)**(1/1.9)*255).astype(np.uint8)).save(o)
