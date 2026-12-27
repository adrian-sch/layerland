import sys; sys.path.insert(0,'.')
from st import *
import scipy.sparse as sp,pyamg
import matplotlib; matplotlib.use('Agg'); import matplotlib.pyplot as plt
s=np.load('st1.npz'); h90=nd.gaussian_filter(dem,3.5)
idx=np.arange(M*M).reshape(M,M)
def dif(ax):
    a=idx[:,:-1] if ax else idx[:-1]; b=idx[:,1:] if ax else idx[1:]; n=a.size; r=np.arange(n)
    return sp.csr_matrix((np.r_[-np.ones(n),np.ones(n)],(np.r_[r,r],np.r_[a.ravel(),b.ravel()])),shape=(n,M*M))
Dx,Dy=dif(1),dif(0); ex=lambda w:np.minimum(w[:,:-1],w[:,1:]).ravel(); ey=lambda w:np.minimum(w[:-1],w[1:]).ravel()
def solve(zt,wt,gx,gy,wg,it=1,x0=None,eps=8.):
    """min wt|z-zt| (robust) + wg|grad z - g| (robust, Kanten erlaubt)"""
    x=(zt if x0 is None else x0).ravel().astype('f8'); gxe=((gx[:,:-1]+gx[:,1:])/2).ravel()*10; gye=((gy[:-1]+gy[1:])/2).ravel()*10; wx,wy=ex(wg),ey(wg)
    for _ in range(it):
        rx,ry,rt=Dx@x-gxe,Dy@x-gye,x-zt.ravel(); ax=wx/np.sqrt(rx**2+eps**2)*eps; ay=wy/np.sqrt(ry**2+eps**2)*eps; at=wt.ravel()/np.sqrt(rt**2+400)*20
        A=(Dx.T@sp.diags(ax)@Dx+Dy.T@sp.diags(ay)@Dy+sp.diags(at+1e-5)).tocsr(); b=Dx.T@(ax*gxe)+Dy.T@(ay*gye)+at*zt.ravel()+1e-5*x
        x=pyamg.ruge_stuben_solver(A,max_coarse=500).solve(b,x0=x,tol=1e-4,maxiter=20)
    return x.reshape(M,M).astype('f4')
grad=lambda z:(np.gradient(z,axis=1)/10,np.gradient(z,axis=0)/10)
df=abs(s['za']-s['zb']); good=np.clip((s['c']-.45)/.35,0,1)*np.exp(-(df/25)**2); good[abs(s['z'])<6]=np.maximum(good[abs(s['z'])<6],.5)
s=dict(s); med=cv2.medianBlur(s['z'].astype('f4'),5); s['z']=np.where(abs(s['z']-med)>40,med,s['z']); zs=D0+s['z']; quiet=nd.binary_opening(nd.gaussian_filter((abs(s['z'])>45).astype('f4'),3)<.12,iterations=2)  # hier war das DEM in Ordnung
zt=np.where(quiet,D0+nd.gaussian_filter(np.clip(s['z'],-25,25),2.5),zs); wt=np.where(quiet,.6,good*.5)
sm=nd.gaussian_filter(D0,3); g0=grad(np.where(quiet,D0,sm))
z1=solve(zt,wt,*[np.where(quiet,g,0) for g in g0],np.where(quiet,1.,.12),it=8); print('Stufe 1'); report(z1-D0)
def shadow(z,az,el):
    a,t=np.radians(az),np.tan(np.radians(el)); m=np.full(z.shape,-1e9,'f4')
    for k in range(1,260):
        q=k*1.0; sh=cv2.warpAffine(z,np.float32([[1,0,np.sin(a)*q],[0,1,-np.cos(a)*q]]),(M,M),flags=cv2.INTER_LINEAR|cv2.WARP_INVERSE_MAP,borderMode=cv2.BORDER_REPLICATE); m=np.maximum(m,sh-q*10*t)
    return m-z  # >0: im Schatten
def normals(z):
    gx,gy=grad(z); n=np.stack([-gx,gy,np.ones_like(gx)],-1); return n/np.linalg.norm(n,axis=-1,keepdims=True)
L=np.load('l1c.npy',allow_pickle=True).item(); L={k:v for k,v in L.items() if v['n'].mean()>0 and v['snow']<.29}
sv=lambda v:np.array([np.sin(np.radians(v['saz']))*np.cos(np.radians(v['sel'])),np.cos(np.radians(v['saz']))*np.cos(np.radians(v['sel'])),np.sin(np.radians(v['sel']))])
refs={}
def register(v):
    b=nd.gaussian_filter(np.log(np.maximum(v['n'],100)),0); return b
MU=float(sys.argv[1]) if len(sys.argv)>1 else 1.5; CAP=float(sys.argv[2]) if len(sys.argv)>2 else .45
water=nd.binary_dilation(nd.binary_opening(np.median([rm(v['n'],yy,xx) for v in L.values() if v['sel']>28],0)<330,iterations=3),iterations=3); print('Wasser px',water.sum())
def ps(z):
    n0=normals(nd.gaussian_filter(z,1.0)); I=[];S=[];W=[]; dz=z-D0
    for k,v in L.items():
        kk=d(v); y,x=yy,xx
        for _ in range(4): e=z-rm(h90,y,x); y,x=yy+kk[0]*e,xx+kk[1]*e
        i=rm(np.maximum(v['n'],0),y,x)*np.sin(np.radians(v['sel'])); sh=shadow(z,v['saz'],v['sel']); dark=np.median(i[sh>40]) if (sh>40).sum()>500 else 200
        scl=nd.zoom(v['scl'],2,order=0)[o:o+M,o:o+M]; w=np.where(np.isin(scl,[8,9,10,1,0]),0,1.)*np.where(sh>15,0,np.where(sh>-10,.3,1.)); I.append(np.maximum(i-dark,0)/1e3); S.append(sv(v)); W.append(w)
    I,S,W=np.array(I),np.array(S),np.array(W); R=W.copy()
    for it in range(4):
        A=np.einsum('kyx,ki,kj->yxij',R,S,S); b=np.einsum('kyx,kyx,ki->yxi',R,I,S)
        pr=np.einsum('yxi,ki->kyx',n0,S); rho=(R*I*pr).sum(0)/((R*pr*pr).sum(0)+1e-3)
        mu=MU; m=np.linalg.solve(A+mu*np.eye(3),(b+mu*(rho[...,None]*n0))[...,None])[...,0]
        r=I-np.einsum('yxi,ki->kyx',m,S); sg=1.5*np.median(abs(r)[W>0])+.03*0+.15*rho+1e-3; R=W/(1+(r/sg)**2)
    nn=m/np.maximum(np.linalg.norm(m,axis=-1,keepdims=True),1e-4); nz=np.maximum(nn[...,2],.12); return -nn[...,0]/nz, nn[...,1]/nz, R.sum(0), rho
z=z1
for it in range(2):
    gx,gy,wn,rho=ps(z); ax,ay=grad(nd.gaussian_filter(z,6)); bx,by=nd.gaussian_filter(gx,6),nd.gaussian_filter(gy,6)
    t=lambda q:CAP*np.tanh(q/CAP); zx,zy=grad(nd.gaussian_filter(z,1.2)); gx=zx+np.where(water,0,t(gx-bx+ax-zx)); gy=zy+np.where(water,0,t(gy-by+ay-zy))   # nur das Feine aus der Beleuchtung, das Grobe aus dem Stereo
    cl=lambda g:np.clip(g,-5,5); conf=np.clip(wn/5,0.05,1); z=solve(np.where(quiet,zt,z1),np.where(quiet,.12,.03+good*.12),cl(gx),cl(gy),conf,it=5,x0=z); print('Stufe',it+2); report(z-D0)
np.save('z_final%s.npy'%(sys.argv[3] if len(sys.argv)>3 else ''),z); np.save('z1.npy',z1)
def hs(z,az=48,el=28):
    n=normals(z); a,e=np.radians(az),np.radians(el); return np.where(shadow(z,az,el)>5,.05,np.clip(n@np.array([np.sin(a)*np.cos(e),np.cos(a)*np.cos(e),np.sin(e)]),0,1))
v=L['20260322R010']; w=np.s_[60:480,170:590]; fig,ax=plt.subplots(2,2,figsize=(16,16)); q=np.sqrt(np.maximum(v['n'],0))[o:o+M,o:o+M]
for a_,(t_,i) in zip(ax.flat,(('30-m-DEM',hs(D0,v['saz'],v['sel'])),('Stereo',hs(z1,v['saz'],v['sel'])),('Stereo + Beleuchtung',hs(z,v['saz'],v['sel'])),('Sentinel-2 (gleiche Sonne)',np.clip(q/np.percentile(q,97),0,1)))): a_.imshow(i[w],cmap='gray'); a_.set_title(t_); a_.axis('off')
plt.tight_layout(); plt.savefig('cmp%s.png'%(sys.argv[3] if len(sys.argv)>3 else '2'),dpi=75)

def score(z,v):
    kk=d(v); y,x=yy,xx
    for _ in range(4): e=z-rm(h90,y,x); y,x=yy+kk[0]*e,xx+kk[1]*e
    i=np.log(np.maximum(rm(v['n'],y,x),60)); p=np.log(hs(z,v['saz'],v['sel'])+.08); hp=lambda q:q-nd.gaussian_filter(q,10); a,b=hp(i),hp(p); ok=np.zeros((M,M),bool); ok[60:480,170:590]=1; T=ok&~quiet
    return [round(float(np.corrcoef(a[m],b[m])[0,1]),3) for m in (ok,T)]
A=np.load('l1c.npy',allow_pickle=True).item()
for k in ('20250725R010','20210510R053','20240421R010'): print('Prüfbild',k,'[alles, Türme]  DEM',score(D0,A[k]),'Stereo',score(z1,A[k]),'+Licht',score(z,A[k]))
