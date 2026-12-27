import sys; sys.path.insert(0,'.')
from st import *
h90=nd.gaussian_filter(dem,3.5); H=np.arange(-650,851,12.5); o_=[]
V=[run(h90,H,1.5,use[i::2]) for i in (0,1)]
for v in V: o_.append(pick(v,H,.10,1.3))
z,c=pick((V[0]+V[1])/2,H,.10,1.3)
np.savez('st1.npz',z=z,c=c,za=o_[0][0],zb=o_[1][0])
df=abs(o_[0][0]-o_[1][0]); print('Hälften: Median-Abw.',np.median(df),'<25 m:',(df<25).mean()); T=(abs(z)>80); print('Turmzone <25 m:',(df[T]<25).mean(),T.mean())
