"""Reproduce the 2021–2025 Reykjavík regional ERA5 wind histogram.
Supply a saved Open-Meteo /v1/archive response as argv[1], or fetch it.
Derived data, not station measurements. 16 wind-from sectors, 0.1 m/s bins.
"""
import json, sys, urllib.request, pathlib, math
URL = "https://archive-api.open-meteo.com/v1/archive?latitude=64.1466&longitude=-21.9426&start_date=2021-01-01&end_date=2025-12-31&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=ms&timezone=GMT&models=era5"
d = json.load(open(sys.argv[1])) if len(sys.argv)>1 else json.load(urllib.request.urlopen(URL,timeout=60))
h=d["hourly"]
assert d["hourly_units"]["wind_speed_10m"]=="m/s"
samples=[(float(s),float(a)) for s,a in zip(h["wind_speed_10m"],h["wind_direction_10m"]) if s is not None and a is not None and math.isfinite(s) and math.isfinite(a) and s>=0]
n=max(round(s*10) for s,a in samples)+1
counts=[[0]*n for _ in range(16)]
for s,a in samples: counts[int(math.floor((a%360)/22.5+.5))%16][round(s*10)]+=1
o=dict(v=1,source="Open-Meteo historical weather API / Copernicus ERA5 reanalysis",sourceUrl=URL,requested=[64.1466,-21.9426],modelCell=[d["latitude"],d["longitude"]],period=[h["time"][0],h["time"][-1]],samples=len(samples),hours=len(h["time"]),step=.1,sectors=16,counts=counts)
p=pathlib.Path(__file__).resolve().parents[2]/"cities/reykjavik/static/physics/wind-climate.json"
p.parent.mkdir(parents=True,exist_ok=True);p.write_text(json.dumps(o,separators=(",",":"))+"\n")
print(f"{p.name}: {len(samples)} samples; model cell {o['modelCell']}")
