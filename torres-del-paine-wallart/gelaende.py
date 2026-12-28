"""Gelände aus mehreren Stereomessungen: Median, Nadeln kappen, Hauptgipfel auf bekannte Höhe. Schreibt daten/gelaende.npz.

Nur nötig, um das Gelände neu zu erzeugen. Eingaben:
  arbeit/stereo/*_stereo.tif und .unsicher   Messungen mit ../stereo (hier zwei 13-km-Felder, je NIR, Rot, Grün)
  arbeit/cop/S51W073.tif usw.                Copernicus GLO-30, vier Kacheln
"""
import numpy as np,rasterio,cv2,glob
from pyproj import Transformer
from scipy import ndimage as nd
from konfig import *
n=2001; g=np.linspace(-100,100,n); x,y=np.meshgrid(g,g); lo,la=ll(x,y); px=W/200*.1
def cop():
    z=np.full((n,n),np.nan,'f4')
    for f in('S51W073','S51W074','S52W073','S52W074'):
        with rasterio.open(pfad('arbeit','cop',f+'.tif')) as d: a=d.read(1); T=d.transform; r=(la-T.f)/T.e-.5; q=(lo-T.c)/T.a-.5; m=(r>-1)&(q>-1)&(r<d.height)&(q<d.width); z[m]=nd.map_coordinates(a,[r[m],q[m]],order=1,mode='nearest')
    return z
C=cop(); V=[];A=[];UU=[]
FS=sorted(glob.glob(pfad('arbeit','stereo','*_stereo.tif')))+[pfad('..','server','daten',q+'_stereo.tif') for q in('Base_Torres','Torres_del_Paine')]
for f in FS:
    with rasterio.open(f) as d, rasterio.open(f.replace('.tif','.unsicher')) as u:
        X,Y_=Transformer.from_crs(4326,d.crs,always_xy=True).transform(lo,la); T=d.transform; r=(Y_-T.f)/T.e-.5;q=(X-T.c)/T.a-.5; e=np.minimum.reduce([r,q,d.height-1-r,d.width-1-q])
        v=nd.map_coordinates(d.read(1),[r,q],order=1,mode='nearest').astype('f4'); V.append(np.where(e>2,v,np.nan)); A.append(np.clip(e/60,0,1).astype('f4')); UU.append(np.where(e>2,nd.map_coordinates(u.read(1),[r,q],order=1,mode='nearest'),np.nan).astype('f4'))
V=np.stack(V);A=np.stack(A);UU=np.stack(UU); print(FS,V.shape)
VV=np.where(UU>40,np.nan,V); VV=np.where(np.isnan(VV).all(0),V,VV)
import warnings; warnings.simplefilter('ignore')
med=np.nanmedian(VV,0); mad=np.nanmedian(np.abs(VV-med),0); z=med; m=~np.isnan(med); a=A.max(0); a=a*a*(3-2*a)
z=np.where(m,np.nan_to_num(med)*a+C*(1-a),C); st=np.where(m,mad,0)
print('Streuung Median/90/99 %',np.percentile(st[m],[50,90,99]).round(1))
# unruhige Stellen vertrauensgewichtet glätten
w=np.exp(-(nd.gaussian_filter(st,2)/12)**2)+.02; s=2.6; zg=nd.gaussian_filter(z*w,s)/nd.gaussian_filter(w,s); u=np.clip(1-w,0,1); u=nd.gaussian_filter(u,1.5); z=z*(1-u)+zg*u
# schmale Restspitzen/Löcher (< ca. 150 m breit, > 90 m hoch)
KE=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(9,9)); z=z.astype('f4'); schutz=np.zeros((n,n),bool)
GP={'Torre Sur':(25,38,2501),'Torre Central':(26,40.5,2450),'Torre Norte':(29.5,43,2237),'Paine Grande':(-47,24.8,2884),'Cuerno Principal':(-5.6,2,2110),'Fortaleza':(6,43,2679),'Almirante Nieto':(30,16,2670)}
for a_,b_,_ in GP.values(): schutz|=np.hypot(x-a_,y-b_)<1.6
for sg in(1,-1):
    q=sg*z; o=cv2.morphologyEx(q,cv2.MORPH_OPEN,KE); t=q-o; t2=np.where(t>90,90+60*np.tanh((t-90)/60*.5),t); t2=np.where(schutz&(sg>0),t,t2); print('gekappt',(t>120).sum()); z=(sg*(o+t2)).astype('f4')
# Westen (Eiswände, unsicherer): einzelne Nadeln schmaler als ca. 250 m auf 60-110 m über Umgebung begrenzen
K2=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(21,21)); o=cv2.morphologyEx(z,cv2.MORPH_OPEN,K2); t=z-o; ws=np.clip((-12-x)/6,0,1)*(1-np.clip(1.6-np.hypot(x+47,y-24.8)/2,0,1)); t2=np.where(t>60,60+50*np.tanh((t-60)/120),t); print('Nadeln West',((t>150)&(ws>.5)).sum()); z=(o+t*(1-ws)+t2*ws).astype('f4')
# Gipfelhöhen
z0=z.copy()
for nm,(a_,b_,h) in GP.items():
    D=np.hypot(x-a_,y-b_); q=np.where(D<1.6,z0,-1); i=np.unravel_index(q.argmax(),q.shape); d=h-z0[i]; Dm=np.hypot(x-x[i],y-y[i]); R=1.7 if 'Torre' in nm else 4.
    f=np.clip(1-(Dm/R)**2,0,1)**2; 
    if d<0:
        f=np.where(z0>h-900,np.clip((z0-(h-900))/(z0[i]-(h-900)),0,1)*np.clip((R*1.2-Dm)/(R*.4),0,1),0)
    z=np.where(True,z+d*f,z); print('%-18s gemessen %.0f  bekannt %d bei %.1f,%.1f'%(nm,z0[i],h,x[i],y[i]))
np.savez_compressed(pfad('daten','gelaende.npz'),dm=np.round(z*10).astype('i2')); print('max',z.max(),np.argwhere(z>2720)[:1])
