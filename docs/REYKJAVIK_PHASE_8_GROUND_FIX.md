# 64° North — Phase 8 terrain correction

This is a corrective data release, not Phase 9. The original Phase 7/8 archive
`53ccb0a2da` carried extreme elevations around the Old Harbour and Harpa. The
terrain mesh, piers, roads and building placements inherited that height grid.
In a sampled harbour region (x = −1000…1600 m, z = −1700…200 m), the maximum
rise across an existing nonvertical ground triangle was 66.312 m.

The new archive, `living-reykjavik-city-13baec987d.tar`, uses Copernicus GLO-30
instead of the legacy height samples. The model grid remains 31.25 m; median
and Gaussian smoothing reduce isolated DSM returns, not real broad hill
relief. Land is kept slightly above the model's mean sea level, exposed pier
decks are assigned an illustrative 2.5 m elevation and their side walls retain
depth, inland surface elevations are level by connected mapped water sheet,
and bridges keep bounded relative clearance. No high land is propagated
across open sea. Base and overlay meshes at both LODs, vegetation, lamps,
building meshes and metadata, plus all eight Physics Studio receiver grids,
are rebased together. The original building sem/roof/footprint attributes,
planning datasets and schedules are retained.

## Install on Windows

Stop the development server with Ctrl+C, then use PowerShell in the existing
repository. Download the replacement tar from the project Library.

```powershell
git fetch origin
git switch reykjavik/phase-8-ground-fix
$tileRoot = "web\public" # replace with your current TILES_DIR if configured
$archive = "$env:USERPROFILE\Downloads\living-reykjavik-city-13baec987d.tar"
Get-FileHash $archive -Algorithm SHA256
if (Test-Path "$tileRoot\city") {
  Rename-Item "$tileRoot\city" ("city-backup-" + (Get-Date -Format yyyyMMddHHmmss))
}
New-Item -ItemType Directory -Force $tileRoot | Out-Null
tar -xf $archive -C $tileRoot
$env:CITY = "reykjavik"
npm run dev
```

The SHA256 in `cities/reykjavik/tiles.env` is the expected hash. If switching
to a new branch fails because of uncommitted local work, stop and preserve the
local work first. Do not delete the backup. A fresh reload reads the new
`meta.json` version and invalidates the renderer's versioned tile URLs.

## Audit

| Measure | Before | Corrected |
|---|---:|---:|
| Terrain sample near Harpa (model x=482, n=416) | 90.82 m | 1.14 m |
| Harbour ground triangle rise, 99th percentile | 37.12 m | 4.25 m |
| Harbour ground triangle rise, maximum | 66.31 m | 6.44 m |
| Harbour pier triangle rise, maximum | 54.75 m | 0.00 m |

Full archive validation decoded **2,463** tiles; all horizontal coordinates,
indices, material/semantic values and footprint/roof-relative heights were
unchanged. All **2,998,637** building triangles have rigid vertical
translations; the eight physics grids match the corrected heightfield.
These values are geometry diagnostics, not surveyed ground truth.

## Reproduce

Start with an extracted Phase 7/8 city directory. Install the existing
municipal tool dependencies plus `numpy scipy rasterio` (Shapely and
mapbox-earcut are used by the common decoder/physics helper).
Download the four public GLO-30 COGs from
[the open AWS dataset](https://registry.opendata.aws/copernicus-dem/), using
`Copernicus_DSM_COG_10_N{63,64}_00_W{022,023}_00_DEM` as both object folder
and TIFF basename under `https://copernicus-dem-30m.s3.amazonaws.com/`.
The archive's metadata contains the source raster checksums.

```sh
python tools/municipal/repair_terrain.py /path/to/old/city /path/to/fixed/city /path/to/dem/*.tif
python tools/municipal/verify_terrain.py /path/to/old/city /path/to/fixed/city
python -m unittest discover -s tools/municipal -p 'test_*.py'
CITY=reykjavik TILES_DIR=/path/to/fixed sh tools/pack-city.sh
```

GLO-30 is a digital **surface** model and includes structures and vegetation.
This corrected terrain is an approximation, not a municipal DTM or LiDAR
survey, not a measured pier/bridge model, and not for engineering,
navigation or safety decisions. Small local grade, shoreline and near/far
LOD discrepancies remain possible. The correction is explicit; running the
older generic bake without the repair step can restore the old source.
Keep the attribution in the archive and UI. See
[Reykjavík source notes](../cities/reykjavik/DATA_SOURCES.md).
