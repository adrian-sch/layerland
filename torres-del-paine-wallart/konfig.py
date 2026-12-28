"""Kartenrahmen und Einstellungen. karte.json ist die Vorgabe, persoenlich.json (nicht in Git) ersetzt einzelne Werte."""
import json,math,os,numpy as np
HIER=os.path.dirname(os.path.abspath(__file__)); pfad=lambda *a:os.path.join(HIER,*a)
E=json.load(open(pfad('karte.json'),encoding='utf8'))
if os.path.exists(pfad('persoenlich.json')) and not os.environ.get('NEUTRAL'): E.update(json.load(open(pfad('persoenlich.json'),encoding='utf8')))
AUS=pfad('ausgabe'); ARB=pfad('arbeit')
for q in(AUS,ARB): os.makedirs(q,exist_ok=True)
LAT,LON,W=E['lat'],E['lon'],float(E['breite_m'])
R=6378137;K=math.cos(math.radians(LAT)); Y=lambda a:R*math.asinh(math.tan(math.radians(a)))
c,s=math.cos(math.radians(-E['drehung'])),math.sin(math.radians(-E['drehung']))
def mm(lon,lat,S=200.):
    dx=(R*np.radians(lon)-R*math.radians(LON))*K*S/W; dy=(R*np.arcsinh(np.tan(np.radians(lat)))-Y(LAT))*K*S/W
    return dx*c+dy*s,-dx*s+dy*c
def ll(x,y,S=200.):
    dx=x*c-y*s; dy=x*s+y*c; k=W/S/K
    return np.degrees((dx*k)/R)+LON,np.degrees(np.arctan(np.sinh((dy*k+Y(LAT))/R)))
