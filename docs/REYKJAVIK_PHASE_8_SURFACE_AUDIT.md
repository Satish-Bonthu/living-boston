# 64° North — Phase 8 citywide surface audit

This is a corrective geometry release rather than Phase 9. It starts from
the verified Copernicus-based Phase 8 archive **13baec987d**, and retains
that height field, building geometry, planning data and physics inputs.
The replacement archive version is **6e65b19129**.

## What's changed

- Replace the legacy coastal walls with vertical walls derived from exposed
  edges of the actual triangulated solid ground; never create walls along
  tile ownership boundaries. Infer one local elevation for each connected
  platform (41 groups, including three inland platforms).
- Assign a single surface elevation to 201 connected water mesh components
  with low local height variation. Grade 16 components with high local height
  variation rather than assigning an implausible region-wide lake level.
- Reconstruct 570 individual bridge/overpass station strips as continuous
  deck profiles, retaining deck width and matching the side walls to the
  reconstructed stations. Clip 415 deck/side faces that spilled across
  owner-tile boundaries and rebuild Far LOD structures from the same geometry.
- Reconstruct road strips from their centerlines and specified widths, with
  bounded round joins where old miter vertices are distorted. Clip **all**
  road, pavement, landscape and other overlay polygons to actual land and
  pier triangles in their owning tiles, at both LODs, with a 0.125 m
  stand-off to avoid depth fighting on a 0.0625 m quantized mesh.
- Pre-bake traffic lane records and reuse the existing simulated vehicle
  models. Re-anchor tree and lamp records to physical land; remove 56
  unsupported records. No changes to building footprints, heights or
  physics datasets.
- Correct distant geometry masking, bridge rendering and tile visibility
  bounds. Preserve the pre-existing legacy repair for older archives.
- Weld identical quantized vertices without altering any triangle/attribute
  values or rendering order. Reduces overlay vertices from 34,609,408 to
  9,653,241 (72.1% reduction relative to the unwelded bake).

## Numerical validation

The original archive's raw overlays had maximum centroid discrepancies
of 31.94 m (near) and 32.21 m (far) against their own tile's supporting
land mesh; some near strips were already partially repaired at runtime.
The raw near water vertices differed from the local height grid by up to
86.13 m (this diagnostic compares against the smoothed DSM, not a water
surface survey).

| Measure | Rebuilt near | Rebuilt far |
|---|---:|---:|
| Ground tiles | 865 | 71 |
| Overlay triangles | 8,979,955 | 3,874,467 |
| Unsupported overlay centroids | 0 | 0 |
| Overlay clearance residual p99 (after subtracting deliberate 0.125 m stand-off) | 0.0248 m | 0.0221 m |
| Maximum overlay clearance residual | 0.125 m | 0.1027 m |
| Maximum water elevation disagreement with local DSM | 6.995 m | 6.995 m |
| Flat platform top triangles | 522 | 522 |

The near and far face sets match exactly for **1,715,830 solid-ground
triangles, 60,961 water triangles, and 17,070 bridge triangles**. All 968
near/mid/far building tile files are byte-identical with the previous
archive. Heightfield and physics files are also unchanged. The delivered
archive contains 2,464 tile files and its `city/surface-audit.json` has
the machine-readable audit. Vertex welding was verified face-for-face.

The source remains the corrected 31.25 m DSM and existing map geometry:
neither measured roadway profiles, bathymetry, municipal terrain/LiDAR
nor surveyed bridge/deck levels are available in this release. Smaller
topographical discrepancies, source-map errors, local visual artifacts
and laptop-dependent performance remain possible. No navigational or
engineering accuracy is implied. The archive is larger due to shared
detailed surfaces and pre-baked overlays; it trades download/storage
for geometric fidelity and eliminates runtime clipping for this version.

## Windows installation

Stop the running server (Ctrl+C). Download the replacement tar from the
project Library. From the existing repository in PowerShell:

```powershell
git fetch origin
git switch reykjavik/phase-8-surface-audit
$tileRoot = "web\public" # replace with your actual TILES_DIR if configured
$archive = "$env:USERPROFILE\Downloads\living-reykjavik-city-6e65b19129.tar"
Get-FileHash $archive -Algorithm SHA256
if (Test-Path "$tileRoot\city") {
  Rename-Item "$tileRoot\city" ("city-backup-" + (Get-Date -Format yyyyMMddHHmmss))
}
New-Item -ItemType Directory -Force $tileRoot | Out-Null
tar -xf $archive -C $tileRoot
$env:CITY = "reykjavik"
npm run dev
```

Compare the digest with `cities/reykjavik/tiles.env` before extraction.
If switching branches is blocked by local changes, preserve those
changes before continuing. Do not discard the old city data. A fresh
reload uses the new manifest version to invalidate cached tile URLs.
Both the branch and the new data archive are required.

## Reproduce

Run on an extracted Phase 8 corrected archive:

```sh
python tools/municipal/rebuild_surfaces.py /path/to/old/city /path/to/fixed/city
node --experimental-strip-types tools/municipal/conform_overlays.mts /path/to/fixed/city /path/to/old/city
python tools/municipal/audit_scene.py /path/to/fixed/city /path/to/old/city
python tools/municipal/compact_surfaces.py /path/to/fixed/city
python -m unittest discover -s tools/municipal -p 'test_surface_audit.py'
CITY=reykjavik npm test
CITY=reykjavik npm run build
CITY=reykjavik TILES_DIR=/path/to/fixed sh tools/pack-city.sh
```

NumPy and SciPy are required. The offline TypeScript tool needs a Node
version which supports TypeScript type stripping (tested on Node 24).
The content version depends on encoded compressed bytes; codec/runtime
version differences can change the hash without changing geometry.
