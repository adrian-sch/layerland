"""Schritt 5: Bild aus den echten Druckkörpern (Raytracing).
vorschau.py bild.png breite höhe blickwinkel kamera_x,y,z ziel_x,y,z [Kacheln]
Umgebung: COL=1 farbig, SP=Strahlen je Pixel, SI=0.06 vereinfacht (für alle Kacheln nötig, sonst reicht der Speicher nicht)"""
from konfig import *
import sys,pickle,numpy as np,trimesh,glob
from trimesh.ray.ray_pyembree import RayMeshIntersector as RI
from PIL import Image
o,w,h,fov=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]),float(sys.argv[4]); cam=np.array([float(x) for x in sys.argv[5].split(',')]); tg=np.array([float(x) for x in sys.argv[6].split(',')]); N=sys.argv[7:] or sorted(glob.glob(ARBEIT+'/out/*.pkl'))
CM=os.environ.get('COL'); PAL=np.array([[.93,.925,.91],[.80,.05,.045],[.86,.80,.67],[.17,.31,.18],[.11,.115,.125]]); from manifold3d import Manifold,Mesh
SI=float(os.environ.get('SI',0))
V=[];F=[];C=[];k=0
for f in N:
    d=pickle.load(open(f if '/' in f else f'{ARBEIT}/out/{f}.pkl','rb')); sh=np.array([(int(d['name'][1:])-1)*T-H,(NN-1-LT.index(d['name'][0]))*T-H,0])
    for m,c in ([(d['c'][q],c) for q,c in dict(Land=2,Wald=3,Strassen=4,Strecke=1).items() if q in d['c']] if CM else [(d['w'],0)]+[(r,1) for r in d['r']]):
        if SI: q_=Manifold(Mesh(m[0],m[1].astype(np.uint32))).simplify(SI).to_mesh(); m=(np.asarray(q_.vert_properties)[:,:3],np.asarray(q_.tri_verts))
        V.append((m[0]+sh).astype(np.float32));F.append(m[1].astype(np.int64)+k);C.append(np.full(len(m[1]),c));k+=len(m[0])
V=np.concatenate(V);F=np.concatenate(F);C=np.concatenate(C); m=trimesh.Trimesh(V,F,process=False); fn=np.cross(V[F[:,1]]-V[F[:,0]],V[F[:,2]]-V[F[:,0]]); fn/=np.linalg.norm(fn,axis=1)[:,None]+1e-12
R=RI(m); f=tg-cam; f/=np.linalg.norm(f); up=np.array([0,1,0.]) if abs(f[2])>.98 else np.array([0,0,1.]); r=np.cross(f,up); r/=np.linalg.norm(r); u=np.cross(r,f)
t=np.tan(np.radians(fov)/2); sun=np.array([-.62,.5,.62]); sun/=np.linalg.norm(sun); rng=np.random.default_rng(1); acc=np.zeros((h*w,3))
SP=int(os.environ.get('SP',4)); AO=5
for s in range(SP):
    X,Y=np.meshgrid((np.arange(w)+rng.random((1,w))-w/2)/(h/2)*t,-(np.arange(h)[:,None]+rng.random((h,1))-h/2)/(h/2)*t); D=(f+X[...,None]*r+Y[...,None]*u).reshape(-1,3); D/=np.linalg.norm(D,axis=1)[:,None]
    tri=R.intersects_first(np.broadcast_to(cam,D.shape),D); ok=tri>=0; col=np.full((len(D),3),[.80,.79,.77])
    a=tri[ok]; n=fn[a]; p0=V[F[a,0]]; dist=((p0-cam)*n).sum(1)/((D[ok]*n).sum(1)); P=cam+D[ok]*dist[:,None]+n*.02
    ln=(n*(sun+rng.normal(0,.03,3))).sum(1); vis=~R.intersects_any(P,np.broadcast_to(sun,P.shape)); L=np.clip(ln,0,1)*vis*.78
    amb=0
    for _ in range(AO if SP<3 else 2):
        d=rng.normal(size=P.shape); d/=np.linalg.norm(d,axis=1)[:,None]; d+=n; d/=np.linalg.norm(d,axis=1)[:,None]+1e-9; amb=amb+~R.intersects_any(P,d)
    L=L[:,None]*[1,.97,.92]+(amb/(AO if SP<3 else 2)*.42)[:,None]*[.93,.97,1.04]
    col[ok]=L*PAL[C[a]]; acc+=col
im=np.clip(acc/SP,0,1)**(1/1.9); Image.fromarray((im.reshape(h,w,3)*255).astype(np.uint8)).save(o); print(o,len(F))
