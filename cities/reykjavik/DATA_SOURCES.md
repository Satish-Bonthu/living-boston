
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
