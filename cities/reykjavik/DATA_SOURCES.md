
## Phase 8: Urban Planning

The independent planning studio ships a dated snapshot of two separate Reykjavík municipal open-data polygon layers:
- [Aðalskipulag – land use](https://lukrgatt.reykjavik.is/server/rest/services/OpinGognAdalskipulag/ARlandnotkunFlaki/FeatureServer/0) ([reuse terms](https://lukrgatt.reykjavik.is/server/rest/services/OpinGognAdalskipulag/ARlandnotkunFlaki/MapServer/0/iteminfo))
- [Húsnæðisuppbygging – housing-development records](https://lukrgatt.reykjavik.is/server/rest/services/OpinGognHus/Husnaedisuppbygging/MapServer/1) ([reuse terms](https://lukrgatt.reykjavik.is/server/rest/services/OpinGognHus/Husnaedisuppbygging/MapServer/1/iteminfo))

© Reykjavíkurborg – LUKR. The layer item information permits reuse with attribution and respect for moral rights; verify terms and updates before refreshing. Data is separate from baked tiles. The studio uses a custom English/Icelandic palette, projects the source to the city metric frame, clips to the modeled extent and rasterizes by pixel center at 16 m region / 4 m inner-city resolution. Smaller overlapping polygons take precedence; narrow, tiny, or overlapping areas may be omitted from the displayed raster. Areas are approximate clipped polygon areas, and housing counts/status/completion are as reported, not verified current construction or a promise of development. The date is the retrieval date, not a source revision date. No individual owner/contact fields, photos, proposed building models, municipal DEM, I3S 3D scene, SketchUp models, or restricted LiDAR are redistributed. Use [the official planning viewer](https://borgarvefsja.reykjavik.is/skipulagssja/) for authoritative documents, not this visualization.

Refresh explicitly from the repository root with Python dependencies `numpy pillow shapely rasterio` installed:
```sh
python tools/municipal/planning.py
```
The generated PNGs and manifest are versioned under `cities/reykjavik/static/planning/`. No external planning API calls are made by browsers; a refresh does not happen automatically.

## Phase 8 terrain correction

The corrected city archive replaces the old problematic elevation grid with
[Copernicus GLO-30](https://registry.opendata.aws/copernicus-dem/) (four public
COGs, N63–64 W022–23), an edited 30 m-class digital surface model. The
31.25 m model grid is smoothed to approximate terrain, and the original
tile topology is retained. Pier deck levels, bridge clearance and bare-earth
heights are approximate; municipal DTM, LiDAR and authored city models are
not used.

Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.

[Licence for Copernicus DEM instance COP-DEM-GLO-30-F](https://docs.sentinel-hub.com/api/latest/static/files/data/dem/resources/license/License-COPDEM-30.pdf).
No endorsement is implied. See [reproduction and checks](../../docs/REYKJAVIK_PHASE_8_GROUND_FIX.md).
