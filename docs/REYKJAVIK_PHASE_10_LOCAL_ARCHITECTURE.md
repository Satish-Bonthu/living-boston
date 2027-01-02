# 64° North — Architecture Lab (local development only)

Phase 10 prototype based on the private Cloudflare viewer source and city release `16ca8093d8`. It is a **local, single-model visual alignment tool**, not an asset library and not a release of third-party models. No Warehouse models, images, textures or downloaded files are included in this branch. The current Cloudflare deployment is unchanged.

The 3D Warehouse [terms FAQ](https://help.sketchup.com/en/3d-warehouse/3d-warehouse-terms-use-faq) distinguishes permitted use in designs from aggregating models on websites or publishing research collections. A password-protected website is not equivalent to personal local testing. Obtain the appropriate model-creator and platform permissions (including textures and redistribution) before copying any third-party model to Cloudflare or Git. Only select a model you are authorised to use locally. No scraping, automatic downloads, account sign-in or licence acceptance are performed by this tool.

## Launch on Windows PowerShell (no WSL or server required)

Use a new checkout so your existing city installation stays untouched. Node must satisfy the root package's `engines` requirement.

```powershell
git clone --branch reykjavik/phase-10-local-architecture https://github.com/Satish-Bonthu/living-boston.git reykjavik-architecture
cd reykjavik-architecture
npm ci --ignore-scripts
```

Use `TILES_DIR` to point to an existing directory containing `city/meta.json` and the rest of the baked files, e.g. if the older checkout has `web/public/city`:

```powershell
$env:TILES_DIR = 'C:\path\to\existing\living-boston\web\public'
```

Alternatively extract the existing verified `living-reykjavik-city-16ca8093d8.tar` into `web/public` (not into `web/public/city`):

```powershell
New-Item -ItemType Directory -Force web/public
tar -xf 'C:\path\to\living-reykjavik-city-16ca8093d8.tar' -C web/public
```

Start the local-only Vite frontend from the new checkout:

```powershell
$env:CITY = 'reykjavik'
$env:CITY_LOCAL_ARCHITECTURE = '1'
npm run dev:web -- --strictPort
```

Open `http://127.0.0.1:5173`. Do not pass `--host 0.0.0.0`, expose the local port, or copy unapproved assets into any static directory. The dev-only feature requires the environment flag, loopback host, and a Reykjavík Vite **serve** invocation. The production bundle excludes the importer. Live network feeds are disabled in this mode. The browser reads the file via a local picker, not an HTTP upload. 

## Usage

1. Open **Architecture Lab** at the lower right and zoom close to a building. Select the target on the map. The lab records the existing model's coordinates and base height and checks the baked geometry run against the exact selected record.
2. Start with **Use synthetic test model** to exercise placement. It is invented test geometry, not a real building. For your own/authorised third-party model, prepare a self-contained glTF 2.0 `.glb`, in metres and Y-up, with textures embedded; no external resources or Draco/KTX2/meshopt decoder extensions. Check the local-use permission box and choose the file. SKP itself is not a browser format. Export/convert locally using a legally obtained application; the lab does not perform that conversion. For example, the MIT-licensed [OpenSKP](https://pypi.org/project/openskp/) Python library supports local textured GLB export with explicit metre units. Exclude embedded context terrain and aerial imagery from geolocated building models before alignment; retain the existing city terrain. Do not assume the original model or textures are licensed for hosting.
3. Use **Alignment wireframe** to compare the footprint, **Fit reference width** only as a first estimate, and the rotation/scale/east/south/height controls for adjustment. The target model height is an estimate, not survey ground truth. The imported model is centred on its bounding box and based on its lowest point; georeferencing metadata is not interpreted automatically.
4. **Textured model · lifted** shows the full model above the original so both can be inspected without z-fighting.
5. Choose **Replace if verified** only after aligning. If the target's near-detail geometry has exactly one matching intact run (and no other record with the same bounds), the lab temporarily removes only those triangles. This verifies the *original mesh identity*, not the accuracy or licensing of the imported model. The original indices return on close, remove, zoom-out or selecting another building. A multipart/ambiguous target remains unchanged. Mid/far detail uses the original city. Shaders for terrain, reflections, traffic, planning and physics are not recalculated from imported architecture. Import lighting is preliminary; custom city shadows and water reflections are not yet integrated.

### Budgets and security

- Single GLB, maximum 30 MiB, 200,000 static triangles, up to 48 embedded images, 4096 px per image side and 24 million total decoded texture pixels. Animation/skinning and decoder extensions rejected. Files stay in memory; no persistence or model upload. Remove the model or reload the tab to release it.
- No external resource URIs; loader rejects URL dependencies. Validate locally before loading. Avoid untrusted or malformed models.
- Source code can be versioned; **unapproved assets cannot**. Do not put them in `web/public`, `cities/*/static`, R2, or GitHub. A private R2 bucket behind a Worker is still hosted distribution when the browser receives assets.
- For public deployment, separately record signed permissions and per-model source/author, licence and texture rights, then implement reproducible GLB optimisation, validated asset-to-building georeferencing, multi-model LOD, proper materials/shadows, and physics-geometry review.

## Verification

`CITY=reykjavik npm run typecheck` and `CITY=reykjavik npx vitest run cities/reykjavik/tests/architecture-import.test.ts` (POSIX shell). Unit coverage includes GLB header, embedded resources, rejection of external URIs, unsupported extension and excess complexity, cyclic hierarchy and exact run filtering / failure-safe ambiguous records. Production build inspection must contain no Architecture Lab UI or GLB loader chunk, including when `CITY_LOCAL_ARCHITECTURE=1` is set during the build.

Verified against the checksum-pinned `16ca8093d8` archive: 95 of 96 sampled records across the four central near-building tiles matched exactly one complete geometry run; one ambiguous record was deliberately rejected. All 100 repository tests passed. A local Chromium/Three.js smoke test selected Ráðhús Reykjavíkur, removed exactly 58 original triangles while a synthetic model was active, then restored the full index count on closing the lab (no page errors). No Warehouse model was downloaded or tested. The actual visual quality of third-party models and their placement remain to be checked individually.
