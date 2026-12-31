# Phase 8.5 — Reykjavík elevation pilot

**Test build, not a city-wide replacement.** The verified Phase 8 archive
`6e65b19129` is the baseline. The new city archive is `16ca8093d8`.

The 2 × 2 km area includes four central 1 km tiles, from downtown to the
Old Harbour and Harpa. The padded 2.24 × 2.24 km input was fetched from the
Natural Science Institute of Iceland's public ÍslandsDEM adaptive terrain
service, zoom 17. We decoded 544 real tiles (96,657 source vertices,
172,710 source triangles) and sampled at 2 m with 100% grid coverage. Source
density varies: 2 m sampling is not equivalent to a surveyed 2 m DTM.
The 31.25 m baseline land mesh was subdivided into 121,930 land/platform
top triangles (from 7,639); the 160 m transition makes outer edges meet
old ground within the codec's quantization tolerance. Existing shore
outlines, flat platform heights and bridge decks were retained.
The filter excludes mapped roofs (plus a small buffer) and suspect positive
height residuals, filling from nearby plausible ground. It is approximate,
especially beneath structures, at the waterline and on narrow quays.

## Numerical audit

- 876,843 near and 429,705 far overlay faces checked against the actual
  refined land/platform mesh, including areas of the four far parents
  beyond the pilot. 99th-percentile deviation from the intended 0.125 m
  offset: 0.0242 m near and 0.0218 m far. Max 0.3125 m / 0.1329 m.
- 2,878 near platform faces are flat; old water and deck geometry unchanged.
- Far ground topology exactly matches its 1 km owner tiles.
- 740 outer-edge vertices sampled: maximum discrepancy 0.0337 m.
  Inner-edge checks revealed one 0.5 m step between an existing pier and
  neighbouring surface; this remains a separate quay-height issue.
- 278,920 changed building triangles kept their original shape; no
  horizontal displacement. 4,452 props aligned to rendered ground.
- Eight Physics Studio receiver grids packaged; overlapping districts
  resampled against rendered roofs and the new local terrain. Numerical
  wind/solar solver formulations were not changed.

## Independent contour comparison

600 records queried from Reykjavík's publicly exposed contour service for
private numerical checks only. The 0.5 m contour class (field FLOKKUR=1441,
elevation field Z) supplied 3,901 eligible vertices on mapped unroofed
land in the untapered pilot. The RMSE against these contour elevations was
1.293 m for the Phase 8 height field, 2.214 m for the filtered pilot field
before mesh sampling, and 2.261 m for the national 10 m TIFF. In the 1 m
contour class (144:Z), the equivalent figures for 2,837 vertices were
1.470, 1.935 and 1.960 m. The comparison is spatially correlated and
not an independent accuracy certification or vertical-datum reconciliation.
The new source's higher detail did **not** improve absolute agreement in
this sample. Retain Phase 8 as the verified city-wide default; seek a
municipal bare-earth survey, shoreline/quay breaklines, bridge elevations,
and documented vertical datum/epoch before city-wide rollout. No municipal
source geometry is distributed in this archive.

## Reproduce

Python 3 with NumPy, SciPy, rasterio and matplotlib; Node 22+.
The original pre-audit raw city archive (road polygons/lane station strips)
and verified Phase 8 archive are both required.

```sh
python tools/terrain/fetch_natt_terrain.py --meta BASE/city/meta.json --out terrain.npz --cache terrain-cache --bounds -1120 -1120 1120 1120 --step 2 --level 17
python tools/terrain/build_pilot.py BASE/city terrain.npz PILOT/city
node --experimental-strip-types tools/municipal/conform_overlays.mts PILOT/city RAW/city --pilot
python tools/terrain/audit_pilot.py BASE/city PILOT/city PILOT/pilot-fields.npz
CITY=reykjavik TILES_DIR=PILOT sh tools/pack-city.sh
```

The archive is a complete replacement city asset folder, not an overlay on
an arbitrary version. Extract in a new directory and set `TILES_DIR` to
that folder's parent of `city`. Switch back to the existing Phase 8 branch
and archive at any time. No new npm packages required. The pilot also
works with existing city assets in this branch (local height field is only
loaded when specifically declared in the manifest).
