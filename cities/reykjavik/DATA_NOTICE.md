# Reykjavík tile data — attribution and reproducibility

The tile database is offered under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Keep this notice and the visible OpenStreetMap attribution when using or
redistributing it. The engine software remains MIT-licensed; individual live
feeds and data sources retain their own terms.

- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
  (ODbL), Iceland extract from [Geofabrik](https://download.geofabrik.de/europe/iceland.html).
- [Overture Maps Foundation](https://overturemaps.org/), release 2026-12-16.0,
  Buildings and Base themes (ODbL); [full attribution and licenses](https://docs.overturemaps.org/attribution/).
  The clipped building records identify OpenStreetMap and Microsoft's Global
  ML Building Footprints (ODbL) as their primary sources.
- [Mapzen Terrain Tiles](https://registry.opendata.aws/terrain-tiles/), read
  27 December 2026; [underlying source attribution](https://github.com/tilezen/joerd/blob/master/docs/attribution.md).

This archive contains processed 3D geometry, not a survey-grade 3D model.
Derived attributes, materials, vegetation and height estimates may be stylized.
Built with the Living Boston engine by Philip Anderson (MIT), original project
https://github.com/RealMithrandir/living-boston. Reykjavík city configuration by
Satish Bonthu, https://github.com/Satish-Bonthu/living-boston/tree/reykjavik/phase-3.

Reproduction: from the branch above, run `CITY=reykjavik npm run bake`
with the upstream Python dependencies and public data access. Source versions
may change in a later bake. Do not use for navigation or safety decisions.

## Phase 2 additions

- Named building parts for Hallgrímskirkja and Harpa are from the same
  OpenStreetMap extract. Part roofs are simplified, and invalid or missing
  heights are not rendered as surveyed geometry. Perlan is an artistic fitted
  reconstruction based on the mapped outline and its six tanks and dome
  (https://perlan.is/about-perlan), with estimated dimensions.
- `physics.json`: circular equivalents of Overture building footprints
  for a local educational potential-flow experiment (ODbL).
- `scheduled.json`: **Based on data from ASHB** — static Strætó GTFS from
  https://opendata.straeto.is/data/gtfs/gtfs.zip, retrieved 27 December 2026,
  under the [ASHB open-data terms](https://www.straeto.is/en/open-data).
  The timetable calendar spans 17 December 2026–14 March 2027, subject to
  individual service calendars and exceptions. The derived estimates are
  not live vehicle locations. No official endorsement is implied.
  This dataset retains the ASHB licence separately from the map database.

## Phase 3 additions

- Refined footprint and roof triangulation, building-owner indexing for
  level-of-detail transitions and categorical building-use tags derived
  from the same Overture and OpenStreetMap source records. Unspecified
  use remains unknown; mapped tags are not occupancy verification.
- `physics.json` version 2 includes four 8 m study grids of rasterized
  building footprints, approximate obstacle heights and terrain, derived
  from the same source datasets. Heights missing from source are estimated.
  The wind and acoustic calculations are illustrative numerical models,
  not validated forecasts or measurements.

## Phase 7 municipal footprint supplement

Derived polygon geometry: Reykjavíkurborg, LUKR, public open-data layer
[Byggingar_upplysingar](https://lukrgatt.reykjavik.is/server/rest/services/OpinGognTolfraedi/Byggingar_upplysingar/MapServer/0),
retrieved 29 December 2026. The municipal data portal describes its city
centre dataset as open. Only building geometry and non-personal attributes
were requested. The package retains baseline OpenStreetMap/Overture data
and their existing notices. No official roof heights, colors, ownership,
valuation, address or resident data are included in this municipal supplement.

## Terrain correction in the Phase 8 ground-fix archive

Produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.

The organisations in charge of the Copernicus programme by law or by delegation do not incur any liability for any use of the Copernicus WorldDEM-30.

[Copernicus WorldDEM-30 licence](https://docs.sentinel-hub.com/api/latest/static/files/data/dem/resources/license/License-COPDEM-30.pdf).
GLO-30 is an edited surface model, smoothed as an approximation of bare-earth
elevation. No municipal LiDAR or surveyed pier heights were used.

## Phase 8.5 — national terrain pilot

Natural Science Institute of Iceland (Náttúrufræðistofnun), ÍslandsDEM
elevation data, CC BY 4.0 ([open data](https://www.natt.is/en/resources/open-data/data-download)).
Source service: https://gis.natt.is/gisdata/public/cesium_terrain_2m .
The pilot samples the publicly served adaptive quantized-mesh derivative
at 2 m spacing. It is not the raw 2 m raster or a surveyed bare-earth DTM.
Downloaded 31 December 2026. The tile URLs, hashes and coverage appear in
`terrain-pilot-source.json`. Processed by footprint masking, bounded
surface-object filtering, terrain interpolation, and triangulation.
Outside the downtown pilot the previous terrain source still applies.
No municipal contour geometries are included; municipal contours were used
only for a non-distributive numerical comparison. Independently surveyed
quay, bridge, shoreline, and building heights are not established.
