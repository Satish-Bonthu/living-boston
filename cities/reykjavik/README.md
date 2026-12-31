# 64° North — Reykjavík Reimagined

An independent non-commercial creative digital city by Satish Bonthu,
built on [Living Boston](https://github.com/RealMithrandir/living-boston)
by Philip Anderson, part of [Living World](https://world.pja.fyi).

## Phase 1 — Run Reykjavík locally

From the repository root, on Linux, macOS, or Windows via WSL, with Node
22.12+ and uv installed:

```sh
npm ci
CITY=reykjavik npm run bake
CITY=reykjavik npm test
CITY=reykjavik npm run build
CITY=reykjavik npm run dev
```

Open http://localhost:5173. The bake needs internet access, several GB of
memory and disk space. It generates city-specific tiles rather than using
Boston's tiles. If the existing tiles or history belong to another city,
set TILES_DIR and DATA_DIR to separate directories or move the old data
first (do not delete it). See [the upstream guide](../../docs/NEW_CITY.md).
For an offline smoke test of the server without polling providers, use
`CITY=reykjavik DISABLE_ADAPTERS=. npm run dev`.

## Use the pre-baked Phase 1 archive

The city was successfully baked on 27 December 2026 from the Iceland OSM
extract, Overture release 2026-12-16.0, and Terrain Tiles. The optional
archive `living-reykjavik-city-8dad12b5af.tar` can be unpacked rather
than running the bake. It is a separate artifact (not checked into Git).
Use a fresh clone or a dedicated tile directory to avoid overwriting the
tiles of another city:

```sh
mkdir -p web/public
# Replace the path with the archive you downloaded.
tar -xf /path/to/living-reykjavik-city-8dad12b5af.tar -C web/public
CITY=reykjavik npm test
CITY=reykjavik npm run dev
```

The archive contains a `city/` directory, its attribution notice and the
compressed geometry. SHA-256:

```text
254b202c4ce1b70f5437f702a79fe0f1329947b9fbbb319854d5cfe5956a6b96
```

The bake processed 59,888 Overture building records (source inventory,
not a count of rendered buildings), 51,854 OSM building records before
deduplication, and a 3,800 × 3,800 terrain raster. It produced 865 near
ground tiles, 70 far ground tiles, 462 full building tiles, 462 mid-detail
building tiles, 44 far building tiles, and 560 vegetation/lighting tiles.
The complete test suite passed all 60 tests after baking, and the
production build passed. The local server served the correct city title
and tile metadata with adapters switched off. No public deployment or
GPU performance validation is implied. Headless software WebGL rendered the
downtown and Hallgrímskirkja camera views. The Church appears as a coarse
extrusion: OSM contains detailed building-part heights that the generic
bake currently ignores. The visual check also reported a resource 404;
optional overlays and fallback media are not bundled here. For the data terms see
[DATA_NOTICE.md](DATA_NOTICE.md).

## Initial extent and fidelity

The origin is 64.1466° N, 21.9426° W. The nominal 36 × 36 km extent
covers the central urban peninsula, the nearby capital area, Reykjavík
Domestic Airport and part of Esja; it does **not** cover Keflavík
International Airport. The broad aircraft query is not a guarantee of
complete coverage or display beyond the baked region.

The Places panel supplies 10 camera targets, including Hallgrímskirkja,
Harpa, Tjörnin, the Old Harbour, Sólfarið's waterfront, Perlan, Grótta,
the domestic airport and a regional overview. A saved view does not
imply an accurate bespoke landmark model. The generic bake uses real
footprints and known building heights where available, estimated heights
elsewhere, and representative procedural materials/vegetation. Material
rules are provisional until checked against the rendered geometry. The
north season preset is the engine's temperate calendar, not a calibrated
Icelandic climate model. Airport altitude uses the reference elevation;
the geoid correction is not yet calibrated.

## Data inventory

| Source | Intended use | Status |
| --- | --- | --- |
| [Geofabrik Iceland extract](https://download.geofabrik.de/europe/iceland.html) / [OpenStreetMap](https://www.openstreetmap.org/copyright) | Streets, land use, buildings, inland water | Configured for bake; ODbL attribution required |
| [Overture](https://overturemaps.org/) | Water, building footprints and attributes | Upstream worldwide bake; preserve source terms and attribution |
| [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Terrain elevation | Upstream worldwide bake; retain attribution |
| [OurAirports](https://ourairports.com/data/) | BIRK reference coordinates and open runways | Reference data, public domain; closed 06/24 excluded |
| [Reykjavík GIS (LUKR)](https://reykjavik.is/en/geospatial-information) | Future authoritative building geometry, height, and history | Candidate only; login and reuse terms must be checked |
| [Strætó open data](https://www.straeto.is/en/open-data) | Future bus routes and real-time positions | Static schedules publicly described; real-time approval required; not integrated |
| [Open-Meteo](https://open-meteo.com/) | Weather | Existing global adapter; coverage and conditions to be tested |
| [Icelandic Meteorological Office](https://en.vedur.is/) | Future local weather, aurora and seismic data | Candidate only; endpoints and terms to be verified |

Coordinates for saved views are approximate public map references:
[Hallgrímskirkja](https://www.latlong.net/place/hallgr-mskirkja-reykjav-k-iceland-21823.html),
[Harpa](https://musicbrainz.org/place/8447cc88-cee1-4891-aa65-c168c70ac408),
[Tjörnin](https://en.wikipedia.org/wiki/Tj%C3%B6rnin),
[Old Harbour](https://mapcarta.com/N5830610821),
[Sólfarið](https://mapcarta.com/N295480918),
[Perlan](https://mapcarta.com/26216526),
[Grótta](https://mapcarta.com/36021034).

The upstream [data licensing guide](../../DATA_LICENSES.md) distinguishes
the MIT source code from data licenses. Keep the original attribution
and OpenStreetMap credit visible. No local live feeds have been added
in this phase. Existing globally applicable feeds retain their own
terms and are not guaranteed to return data in Iceland.

## Next milestones

1. Refine terrain, materials, landmark geometry and camera compositions on a real GPU; inspect each saved view. Prioritize Hallgrímskirkja using its mapped OSM building parts (including the tower dimensions) rather than a generic extrusion.
2. Investigate LUKR data and higher-fidelity 3D models where reuse is allowed.
3. Verify local weather, transit, maritime, tide, aurora and seismic feeds.
4. Add an original cinematic Reykjavík experience and optionally
   simulation-informed wind and sound fields, explicitly distinguishing
   observation from estimation and simulation.

No public deployment is implied by this branch.

## Phase 2 — Northern experiences

The star-shaped **Northern experiences** button opens the new drawer:

- Hallgrímskirkja and Harpa now use mapped OSM building parts, with source
  heights and base offsets. Perlan's six tanks and dome are stylized, fitted to
  its mapped outline. Low-rise roofs have an Iceland-inspired artistic palette.
- Show scheduled Strætó buses (gold vehicles) using the included static GTFS
  timetable. The interface always labels these as estimates, not GPS reports.
  Actual aircraft, marine and weather feeds retain the existing source panel.
  [Strætó real-time access requires approval](https://www.straeto.is/en/open-data).
- Winter snow, summer midnight twilight and an artistic Northern Lights preview
  use the local solar calendar; solar altitude remains physically calculated.
- Guided six-stop flight and optional synthesized wind and surf ambience; move the camera
  or use Stop flight to interrupt.
- Physics lab: local 2D potential-flow vectors around circular footprint
  equivalents, and ideal relative sound pressure contours. No CFD, turbulence,
  3D obstacles, measurements, propagation barriers or validated noise model.

For a native Windows installation, stop the running server with Ctrl+C and
switch to the Phase 2 branch. Extract the new archive into a separate directory,
then set TILES_DIR to that parent directory (the directory containing city) (or replace the
existing city folder after backing it up). No WSL or local baking is required.
The old archive lacks scheduled.json and physics.json and cannot show the new
landmark geometry. The new timetable will stop displaying expired services;
refresh the static GTFS and rebuild to obtain later schedule dates.

The phase-2 tile archive name and checksum are in `tiles.env`. See
[DATA_NOTICE.md](DATA_NOTICE.md) for attribution and limitations.

### Verification, 27 December 2026

- 64 tests passed; TypeScript and Vite production build succeeded.
- A software-WebGL smoke test exercised the Northern experiences drawer,
  aurora state, 41 scheduled bus estimates, wind vectors, acoustic contours,
  and starting/stopping the tour. No JavaScript exception was reported; optional, intentionally absent historical/future/tour/overlay manifests
  returned HTTP 404. GPU performance and audio remain to
  be checked on a physical device.
- A separate provider probe returned two aircraft records, nine harbour
  vessel records (newest about 20 minutes old), and a modeled weather sample.
  AISStream and AISHub require credentials; availability is not guaranteed.

## Phase 3 — Sharp city, building-use lens & Physics Lab

Reykjavík now opens with a crisp, wider perspective and no depth-of-field
blur. Choose **Building use → Sharp city / Miniature** to switch styles.
Sharp mode uses additional edge smoothing when rendering without MSAA or below display resolution. Settings → High can improve antialiasing and rendering resolution on a
capable GPU. Near and intermediate meshes preserve detailed footprints
and fitted gabled roofs; far buildings retain their owning tile so
switching levels cannot bisect a building at a tile boundary.

The **Building use** toolbar button offers an optional Boston-inspired
categorical map. Select all categories or highlight just one. Colours
come from the mapped Overture class/subtype or OSM building tags; known
landmark parts inherit their building's classification. Unknown records
are shown in grey, not guessed. The inspector displays the category.
These categories describe mapped use, not verified contemporary occupancy.

The dedicated **Physics Lab** supports four 808 m × 808 m study windows:
Hallgrímskirkja, Old Harbour/Harpa, Hlemmur and Öskjuhlíð/Perlan.

- Wind: 8 m rasterized footprint obstacles, a two-dimensional
  velocity-potential Laplace solver with impermeable solid faces,
  controllable wind direction/speed, arrows, animated tracers and point
  probes. The residual/iteration count is displayed. A weather-model
  sample can initialize the wind inputs when available.
- Sound: place an ideal source, control reference level at 10 m, source
  and receiver heights, and frequency. The map combines spherical
  spreading with an optional approximate single-edge Fresnel screening
  term for mapped buildings/terrain. Click a receiver point to inspect
  modelled level and screening.

These are exploratory models, **not validated CFD or acoustic predictions**.
Wind is inviscid, steady and horizontal, with no turbulence, vertical flow,
thermal effects or surface drag. Acoustics omit reflections, multiple-edge
diffraction, ground impedance, atmospheric attenuation and calibrated source
measurements. Footprints and mapped or estimated heights are imperfect;
neither field should inform safety, engineering or planning decisions.

Use the **Phase 3 archive** identified by `tiles.env` with this branch.
Stop the old server first and extract the tar into a new parent directory.
Point TILES_DIR at that directory (containing `city/`), set CITY=reykjavik
and run `npm run dev`. No new Node dependencies or local bake are required.
The Phase 2 branch and data are independent and can still be used.

### Verification

The regenerated city has 1,492,749 detailed building vertices and 239,593
far vertices. All far vertices carry a valid owning-tile index and no
far horizontal positions saturate the quantizer. All four wind bases met
the numerical residual tolerance (0.001 grid units), and 69 tests plus
the production build passed. Convergence confirms the discretized solver,
not agreement with real measurements. Exact survey fidelity and performance
on a user's physical GPU remain unverified.

### Physics Lab troubleshooting update

Opening Physics Lab now automatically solves the first wind study area and
centres the city camera. The live north-up 2D plan view uses the same numerical
field as the 3D overlay, and supports point probes even when the 3D view is
occluded. Use Centre on study area to restore the view after moving the camera.
If the Web Worker fails, the same solver is run on the main thread; loading,
solver and display errors are reported. Retry loading physics data after
correcting a missing or incompatible archive.

The Phase 3 tile archive is unchanged. The lab requires version 2 of
`city/physics.json`, with four study grids. In development, check
http://localhost:5173/city/physics.json if the data is unavailable. Ensure
TILES_DIR points to the parent of the extracted city directory, then restart
both development processes. No new dependencies.

## Phase 4 — Urban Physics Studio

An original workbench for exploratory, reproducible urban environmental
analysis; it does not attempt to reproduce another product's interface.
The Phase 3 city archive remains compatible. No new npm dependency is needed.

- **Wind** retains the masked inviscid potential-flow solver and velocity
  arrows/tracers. It is not a 3D CFD or pedestrian-comfort calculation.
- **Exposure** combines the same two linear potential-flow bases with a
  16-sector frequency distribution from 43,824 hourly regional ERA5 10 m
  wind samples, 2021-01-01 to 2025-12-31. It reports the estimated percentage
  of hours above a user-selected speed threshold. This is a five-year
  screening analysis, not a Lawson classification. ERA5 returned grid
  coordinates 64.0° N, 22.0° W, rather than a station observation in the city.
  Uses 0.1 m/s histogram bins, sector-centre directions, and the modelled
  10 m speed as the reference. No local roughness/vertical profiles, gust
  criterion, or calibrated pedestrian-height transfer.
- **Solar** computes geometric shade at a specified UTC hour, daily direct
  sun hours, or a weighted representative-day estimate of annual direct
  sun hours. Ground receivers are 1.5 m above terrain; roof receivers use
  mapped/estimated building tops. Rays sample the footprint-height raster
  within the selected study window (10° azimuth bins). Daily evaluation uses
  half-hour midpoint samples; annual estimates weight the 15th of each
  month by its number of days. Sun position follows the approximate
  NOAA fractional-year equations. No cloud, atmospheric refraction,
  irradiance, roof slope, or out-of-window obstacles. The displayed sky
  still represents the city's own selected time rather than the solar
  analysis date.
- **Sound** retains the illustrative ideal-source spreading and approximate
  single-edge screening model. It is not a measured noise map.
- **CFD import** accepts externally computed velocity slices, including
  vertical velocity, at exact registered sampling coordinates. The
  importer checks the grid dimensions, origin, spacing, district and finite
  component values. It does not claim that an imported solution is validated,
  does not solve 3D CFD or perform parameter interpolation, and does not
  send imported data to a server. Imported fields exist only in the tab
  session.

The study map shows interpolated contour colours; the plan and point probes
represent the original 8 m cells. Exposure colours default to a 0–20% range with clipped hotspots; the adjustable range never changes the numerical values. Field metrics (mean, P95, maximum) exclude
masked cells. Acoustics summaries are descriptive statistics of modelled
dB values, not an energy-equivalent level. Solar instant-map metrics
represent fraction of sampled cells directly lit.

### CFD interchange

1. Select the study area and press **Grid CSV**. Columns are `i,j,x_east_m,z_south_m,ground_m,building_m,open`. Grid coordinates are metres in the city's local frame, with x east and z south; y is up.
2. Sample the external model at each open cell's local ground elevation
   plus the chosen receiver height. Convert vector components to east,
   south and up (m/s), in row-major order `k=j*n+i`. Use null at masked
   building cells. CFD geometry, datum and absolute velocities must be
   consistent with the exported grid.
3. Import a JSON file with the following structure (shown as a schema, not
   a complete result):

```json
{
  "v": 1, "districtId": "church", "label": "Your study", "solver": "Your solver",
  "heightM": 2, "n": 101, "step": 8, "x0": 377, "z0": 144,
  "cases": [
    {"fromDeg": 270, "referenceMps": 8,
     "east": [], "south": [], "up": []}
  ]
}
```

Fill each array with all 10,201 sampled values (or null at solid cells).
The empty arrays above are deliberately invalid. Switch between imported
cases using the selector; no velocity scaling is applied. The app displays
the three-component speed norm and the vertical component at probes.

**Export result** saves the active field, units, study grid and analysis
parameters as JSON for independent analysis and regression checks. No
synthetic CFD simulation is represented as an external result.

### Data and scientific limitations

The bundled `static/physics/wind-climate.json` is a derived histogram
from [Open-Meteo's Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api),
Copernicus ERA5 reanalysis, retrieved 27 December 2026, under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The retrieval
query and model-cell coordinates are included in the JSON; reproduce the
histogram using `python tools/bake/reykjavik_climate.py` (non-commercial
API use subject to [Open-Meteo terms](https://open-meteo.com/en/terms)).
The [NOAA approximate solar equations](https://www.gml.noaa.gov/grad/solcalc/solareqns.PDF)
are used for geometric solar position. No accuracy against real observations
or field measurements has yet been established. The next technical step is
to benchmark a genuine external 3D CFD dataset, then assess reference-height
and climate transfer assumptions before any formal wind-comfort application.

### Phase 5 — architectural daylight and visual studies

Reykjavík opens in the **Daylight model** with fixed illustrative sun,
muted roof materials, crisp silhouettes and calmer water. The appearance
switch beneath the city title (or within Building use) restores the
**Live atmosphere**; live data collection is unchanged. Seasonal and time
previews also restore live-atmosphere rendering. Roof and facade colours
are illustrative, not surveyed materials.

Physics Studio automatically uses a neutral fixed-light scene while a
field is active. Choose **3D** or **Plan** for the view, change the
colour range as before, and switch **Off** to return to the selected
city appearance. Colour interpolation is for display only: solid cells,
grid spacing, probes, computed values and exported data are unchanged.
Velocity arrows and tracers are opt-in to keep the scalar field legible.
Phase 5 uses the same Phase 3 city archive; no new dependencies or tiles
are required. Coarse mapped heights, simplified footprints and 8 m
receiver cells remain limitations. Higher graphics quality improves
raster fidelity, not the underlying geographical or simulation data.

### Phase 6 — close-range geometry, lighting and field guides

- At ground detail, road and sidewalk ribbons are clipped against the rendered
  land/pier triangles, including neighbouring tiles, and laid on that surface.
  Unsupported extensions into water are removed. Existing bridge decks remain
  separate. This repairs the display mesh rather than editing the source map.
- Traffic uses instanced 3D cars and vans, fitted to the modelled road lanes and
  slope, with wheels, glazing, shadows and emissive front/rear lamps. At greater
  distances a low-cost road-shader proxy remains. Traffic is representative,
  not a live individual-vehicle feed or a traffic engineering model.
- Stable shadow samples, no temporal film grain, softer lamp falloff and
  antialiased road markings reduce temporal shimmer. Actual performance
  and residual flicker still depend on GPU, camera angle and graphics settings.
- Physics Studio adds horizontal streamlines and isolines on valid receiver
  cells, with a graduated legend in both 3D and plan views. These are derived
  from the existing model/imported fields; the physical solver, probes and
  numerical exports are unchanged. Streamlines illustrate a horizontal slice,
  not fully three-dimensional particle trajectories.
- Phase 6 requires no new npm dependencies or city archives. The runtime
  road repair increases near-tile decoding time and memory. It does not
  correct incomplete source footprints, inaccurate elevations, or all
  geometric irregularities at complex junctions.

A higher-fidelity source-data upgrade should use a suitably licensed export
from the city's [geospatial information service](https://reykjavik.is/en/geospatial-information)
and [LUKR extraction site](https://reykjavik.is/en/lukr-extraction-website)
for street, coastline, contour and building geometry. No municipal replacement
dataset or surveyed façade/roof model is included in this release.

### Phase 7 — municipal geometry and geometry-aligned physics

The Phase 7 city archive is a non-destructive derivative of the Phase 3
archive (baseline version `62a91cae17`). It uses the public polygon layer
[Byggingar_upplysingar](https://lukrgatt.reykjavik.is/server/rest/services/OpinGognTolfraedi/Byggingar_upplysingar/MapServer/0)
published by Reykjavík's LUKR geospatial information service. Only footprint
geometry and the requested non-personal construction/floor/use attributes
are fetched. The 29 December 2026 snapshot contained 28,493 records; the
public floor, construction year and use fields returned null in this snapshot.
They are **not** inferred or presented as measurements.

An offline one-to-one matching pass reconstructs each candidate legacy roof
footprint from the triangle mesh and tests polygon intersection-over-union.
Matches require IoU ≥ 0.72, a margin over ambiguous alternatives, and no
significant new encroachment onto neighboring legacy roofs. Named and tinted
landmarks, unmatched/ambiguous features and complex buildings remain
unchanged. Matched outlines are rebuilt with a fitted flat or gable roof,
preserving the legacy modelled top and roof rise, not a measured elevation.
Close and intermediate tile meshes are updated; distant LOD and ground are
unchanged. The archive's report contains actual coverage and match statistics.

In City appearance → Geometry source, use **Footprint provenance** to
distinguish updated buildings from legacy ones. Click an updated building
for its matching overlap and (when available) recorded floor/year metadata.
Overlap is not a survey accuracy metric. For the scientific plots, 8 m and
optional 4 m grids are sampled from the rendered roof triangles and the
existing height field. Grid coordinates and solid masks differ from previous
archives; re-export the grid before importing numerical CFD samples.
The numerical models themselves remain approximate, unchanged in formulation.
4 m computations require working web workers and may be slower.

To use the supplied archive, extract it in a new directory and point
`TILES_DIR` to the parent of its `city` folder, leaving your other archive
untouched. No application dependencies changed. The previous archive remains
compatible, but municipal provenance and 4 m study grids require Phase 7 data.

Reproducible data workflow (Python with numpy, shapely >=2.1 and mapbox-earcut):

```sh
python tools/municipal/fetch.py municipal.geojson
python tools/municipal/upgrade.py path/to/old/city path/to/new/city municipal.geojson
python tools/municipal/physics_grids.py path/to/new/city
```

The official [LUKR information page](https://reykjavik.is/en/geospatial-information)
also describes login-protected downloadable data and separately available
3D models. No protected data or surveyed roof model is included here.

### Phase 8.5 — national high-resolution terrain pilot

See [implementation, source attribution, reproduction and independent audit](../../docs/phase-8-5-terrain-pilot.md).
This is a 2 × 2 km downtown experiment, not a surveyed city-wide ground
replacement. Install the separately supplied complete archive in a new
folder and preserve Phase 8.
