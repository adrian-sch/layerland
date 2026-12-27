import numpy as np,numba as nb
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
