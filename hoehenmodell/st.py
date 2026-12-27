import numpy as np,cv2,itertools,datetime as dt,concurrent.futures as cf,numba as nb,sys
from scipy import ndimage as nd
from skimage.registration import phase_cross_correlation as pcc
from pyproj import Transformer
cv2.setNumThreads(1); X0,Y1,N=637000,4358500,900; dem=np.load('dem30.npy')
G={}
for g in np.load('scenes.npy',allow_pickle=True):
    if g['id'][10:18]>='20210401': G[g['id'][10:18]+g['orb']]=g
G=list(G.values()); date=lambda g: dt.date(int(g['id'][10:14]),int(g['id'][14:16]),int(g['id'][16:18]))
c=[]
for a,b in itertools.product([g for g in G if g['orb']=='R010'],[g for g in G if g['orb']=='R053']):
    dd=abs((date(a)-date(b)).days)
    if abs(a['sel']-b['sel'])<4 and abs(a['saz']-b['saz'])<5 and dd<=18: c.append((dd,a,b))
c.sort(key=lambda q:q[0]); cnt={}; use=[]
im=lambda g:np.log(np.maximum(g['n'].astype('f4'),150)); hp=lambda x:x-nd.gaussian_filter(x,12)
for dd,a,b in c:
    if cnt.get(a['id'],0)<2 and cnt.get(b['id'],0)<2:
        A,B=im(a),im(b); s=pcc(hp(A),hp(B),upsample_factor=20)[0]
        if abs(s).max()<1.5: use.append((a,b,A,B,s)); cnt[a['id']]=cnt.get(a['id'],0)+1; cnt[b['id']]=cnt.get(b['id'],0)+1
M=640; o=130; yy,xx=np.mgrid[o:o+M,o:o+M].astype('f4'); D0=dem[o:o+M,o:o+M]
d=lambda g:-np.tan(np.radians(g['vin']))*np.array([-np.cos(np.radians(g['vaz'])),np.sin(np.radians(g['vaz']))])/10
rm=lambda A,y,x:cv2.remap(A,x.astype('f4'),y.astype('f4'),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)
def run(h0,H,S,use=use):
    gf=lambda x:cv2.GaussianBlur(x,(0,0),S)
    def pos(g,h):
        k=d(g); y,x=yy,xx
        for _ in range(4): e=D0+h-rm(h0,y,x); y,x=yy+k[0]*e,xx+k[1]*e
        return y,x
    def one(h):
        acc=np.zeros((M,M),'f4'); pa={}
        for a,b,A,B,s in use:
            for g in (a,b):
                if g['orb'] not in pa: pa[g['orb']]=pos(g,h)
            y,x=pa['R010']; P=rm(A,y,x); y,x=pa['R053']; Q=rm(B,y-s[0],x-s[1])
            mp,mq=gf(P),gf(Q); acc+=(gf(P*Q)-mp*mq)/np.sqrt((gf(P*P)-mp**2+.002)*(gf(Q*Q)-mq**2+.002))
        return acc/len(use)
    with cf.ThreadPoolExecutor(4) as ex: return np.stack(list(ex.map(one,H)),-1)
@nb.njit(parallel=True,fastmath=True,cache=True)
def sgm(C,a,b):
    n,m,K=C.shape; out=np.zeros_like(C)
    for dy,dx in ((0,1),(0,-1),(1,0),(-1,0),(1,1),(-1,-1),(1,-1),(-1,1)):
        L=np.empty_like(C)
        for q in range(n if dy else 1):
            i0=(q if dy>=0 else n-1-q)
            rng=1 if dy else n
            for r in nb.prange(m if dy else n):
                if dy: cells=((i0,r),)
                for t in range(1 if dy else m):
                    i=i0 if dy else r; j=r if dy else (t if dx>0 else m-1-t)
                    pi=i-dy; pj=j-dx
                    if pi<0 or pi>=n or pj<0 or pj>=m:
                        for k in range(K): L[i,j,k]=C[i,j,k]
                    else:
                        mn=1e9
                        for k in range(K): mn=min(mn,L[pi,pj,k])
                        v=np.empty(K,C.dtype)
                        for k in range(K): v[k]=min(L[pi,pj,k]-mn,b)
                        for k in range(1,K): v[k]=min(v[k],v[k-1]+a)
                        for k in range(K-2,-1,-1): v[k]=min(v[k],v[k+1]+a)
                        for k in range(K): L[i,j,k]=C[i,j,k]+v[k]
        out+=L
    return out
def pick(V,H,a,b):
    S=sgm((1-V).astype('f4'),a,b); k=np.clip(S.argmin(-1),1,len(H)-2); g=lambda q:np.take_along_axis(S,(k+q)[...,None],-1)[...,0]
    l,m,r=g(-1),g(0),g(1); return H[k]+(H[1]-H[0])*np.clip((l-r)/(2*(l+r-2*m)+1e-6),-.5,.5), np.take_along_axis(V,k[...,None],-1)[...,0]
t=Transformer.from_crs(4326,32718,always_xy=True)
P=(('Sur',2501,-50.9529588,-72.9892954),('Central',2450,-50.9497036,-72.9874695),('Norte',2237,-50.945024,-72.9850267),('Nido',2243,-50.9403186,-72.9814209),('Alm.Nieto',2697,-50.9725033,-72.9638005),('Fortaleza',2679,-50.9553778,-73.0198235),('Escudo',2240,-50.9456319,-73.0252083),('Tridente',1878,-50.9310395,-73.0149882),('Oggioni',1662,-50.9131191,-72.9914115))
def report(z):
    for n,e,la,lo in P:
        x,y=t.transform(lo,la); r,c=int((Y1-y)/10)-o,int((x-X0)/10)-o
        if 8<r<M-8 and 8<c<M-8: w=np.s_[r-7:r+8,c-7:c+8]; print(f'   {n:10s} soll {e}  30-m-DEM {D0[w].max():.0f}  Stereo {(D0+z)[w].max():.0f}')
if __name__=='__main__':
    print(len(G),'Szenen',len(use),'Paare')
    d90=nd.gaussian_filter(dem,3.5)
    H=np.arange(-200,801,25.)
    for nm,h0 in (('GLO30',dem),('GLO90',d90)): V=run(h0,H,1.8); print(nm,'NCC max',V.max(-1).mean(),'flach',V[...,8].mean())
