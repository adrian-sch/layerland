import sys; sys.path.insert(0,'.')
from st import *; import rasterio; from rasterio.transform import from_origin; from rasterio.warp import reproject,Resampling
z=np.load('z_finalB.npy').astype('f4')
K=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(5,5)); op=cv2.morphologyEx(z,cv2.MORPH_OPEN,K); cl=cv2.morphologyEx(z,cv2.MORPH_CLOSE,K); z=np.where(z-op>45,op+20,np.where(cl-z>60,cl-20,z)).astype('f4')
L=np.load('l1c.npy',allow_pickle=True).item(); nir=np.median([v['n'] for v in L.values() if v['sel']>38],0)[o:o+M,o:o+M]; lb,_=nd.label(nd.binary_opening(nir<450,iterations=2)); lake=nd.binary_fill_holes(lb==lb[300,500]); print('See ha',lake.sum()/100,'NIR',nir[300,500])
lake&=D0<float(np.percentile(D0[lake],10))+22; lb,_=nd.label(nd.binary_opening(lake,iterations=1)); lake=nd.binary_fill_holes(lb==np.bincount(lb[lb>0]).argmax()); print('See ohne Wand ha',lake.sum()/100)
ring=nd.binary_dilation(lake,iterations=2)&~lake; lv=np.percentile(D0[ring],15); z[lake]=lv; print('Seespiegel',lv)
z=np.where(nd.binary_dilation(lake,iterations=2)&~lake,np.maximum(z,lv+1),z).astype('f4')
for n,e,la,lo in P:
    if n not in('Sur','Central','Norte','Fortaleza'): continue
    x,y=t.transform(lo,la); r,c=(Y1-y)/10-o,(x-X0)/10-o; R=np.hypot(yy-o-r,xx-o-c); q=R<13; top=z[q].max(); k=np.argmax(np.where(q,z,-1)); r0,c0=divmod(k,M)
    R=np.hypot(yy-o-r0,xx-o-c0); f=np.where(R<28,np.cos(np.pi*R/56)**2,0)
    # Höhe über dem Fuß strecken oder stauchen, damit die Form bleibt
    foot=np.percentile(z[R<28],25); z+=f*np.maximum(z-foot,0)*((e-foot)/(top-foot)-1); print(n,round(float(top)),'->',round(float(z[q].max())))
z=nd.gaussian_filter(z,.6);
E_=300; m=np.minimum.reduce([yy-o,xx-o,M-1-yy+o,M-1-xx+o]); w=np.clip(m/20,0,1); z=z*w+D0*(1-w)
T=from_origin(X0+o*10,Y1-o*10,10,10); la0,la1,lo0,lo1=-50.9790,-50.9175,-73.0320,-72.9385
s=.0001; W,Hh=round((lo1-lo0)/s),round((la1-la0)/s); G4=from_origin(lo0,la1,s,s)
for nm,a in (('base_neu',z),('base_alt',D0.astype('f4'))):
    out=np.full((Hh,W),np.nan,'f4'); reproject(a,out,src_transform=T,src_crs='EPSG:32718',dst_transform=G4,dst_crs='EPSG:4326',resampling=Resampling.cubic,src_nodata=None,dst_nodata=np.nan)
    print(nm,out.shape,'NaN',np.isnan(out).mean(),np.nanmin(out),np.nanmax(out)); rasterio.open(nm+'.tif','w',driver='GTiff',width=W,height=Hh,count=1,dtype='float32',crs='EPSG:4326',transform=G4).write(out,1)

import json; from rasterio.features import shapes; from pyproj import Transformer as TT
gx,gy=np.gradient(nd.gaussian_filter(z,1)); steep=np.hypot(gx,gy)/10>1.15; steep=nd.binary_opening(nd.binary_closing(steep,iterations=2),iterations=1); steep=nd.gaussian_filter(steep.astype('f4'),1.2)>.5
up=nd.zoom(nd.gaussian_filter(steep.astype('f4'),1),3,order=1)>.5; inv=TT.from_crs(32718,4326,always_xy=True); k=10*M/up.shape[0]; T3=from_origin(X0+o*10,Y1-o*10,k,k); R_=[]
for g,v in shapes(up.astype('u1'),transform=T3):
    if v:
        for r in g['coordinates']: R_.append([inv.transform(*p) for p in r])
json.dump(R_,open('steep.json','w')); print('Steilflächen',len(R_))
