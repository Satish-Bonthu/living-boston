# 64° North — Precious Labs private preview
This is an isolated Cloudflare deployment of the **validated Phase 8.5 terrain pilot** (city release `16ca8093d8`). It uses a browser GPU for interactive rendering, not a rented server GPU. The existing Precious Labs deployment is not changed. The public domain proposed for a later release is `reykjavik.preciouscompute.com`; it is not required for the private preview.

## Origin and data
The source stays in the Reykjavík branch of `living-boston`. Only source and deployment scripts belong in Git. The release TAR and its generated index belong in a **private R2 bucket**, never in a public GitHub release, a static assets folder, or a public R2 URL. The TAR is the same one tested on the laptop; no terrain rebake is needed.

The Worker requires HTTP Basic authentication for everything, including the application shell and each city asset. It streams the exact member from the TAR through an R2 range read and preserves existing gzip encoding. There is no shared cache for restricted content. The indexer validates the SHA-256, release version, manifest, and pilot status. Keep the public access setting on the bucket disabled. A future production rollout should use access control appropriate for its audience, approved data rights, and rate limits.

**Live feeds, history and scheduled live ingestion are not connected to the edge preview.** The existing local Node/SQLite server remains available; do not assume its stateful adapters or APIs run in Workers. The preview exposes an explicit capabilities API. A later phase will port ingest to scheduled Workers/Queues and vetted storage as appropriate.

## One-time provisioning (Windows PowerShell)
Prerequisites: Git, Node 24 (or compatible Node version), Python 3.11+, the already downloaded exact Phase 8.5 TAR, and access to your Precious Compute Cloudflare account. R2 may require enabling billing; review its terms and pricing in your account before proceeding. No GPU subscription is needed.

From your existing local repository:
```powershell
git fetch origin
git switch reykjavik/phase-9-precious-cloudflare
npm ci
$env:CITY = "reykjavik"
$env:CITY_EDGE_PREVIEW = "1"
npm run build
npm test
node --test deploy/reykjavik/worker.test.mjs
```
If npm blocks install scripts, review the exact esbuild and better-sqlite3 packages before approving them; they are needed by this project.
Set the path to your exact downloaded release (adjust if necessary):
```powershell
$archive = "$HOME\Downloads\living-reykjavik-city-16ca8093d8.tar"
$index = "$HOME\Downloads\reykjavik-index.json"
python deploy/reykjavik/index-release.py "$archive" "$index"
npx --yes wrangler@4.166.0 login
npx --yes wrangler@4.166.0 r2 bucket create precious-reykjavik-private
```
Select the Precious Compute Cloudflare account during login. If the bucket already exists, confirm it is private and skip creation. If licensing is not confirmed for an authenticated external preview, stop before uploading (a local-only preview is possible with the same commands using `--local` instead of `--remote`).
```powershell
npx --yes wrangler@4.166.0 r2 object put "precious-reykjavik-private/releases/16ca8093d8/city.tar" --file "$archive" --remote --config deploy/reykjavik/wrangler.toml
npx --yes wrangler@4.166.0 r2 object put "precious-reykjavik-private/releases/16ca8093d8/index.json" --file "$index" --remote --config deploy/reykjavik/wrangler.toml
npx --yes wrangler@4.166.0 deploy --config deploy/reykjavik/wrangler.toml
npx --yes wrangler@4.166.0 secret put PREVIEW_PASSWORD --config deploy/reykjavik/wrangler.toml
```
Choose a strong, unique password of at least 24 ASCII characters and enter it directly at the secret prompt. Never commit it, paste it in chat, or put it in a URL. The Worker fails closed until this secret exists. Wrangler prints the actual workers.dev URL; open it in your browser and sign in as username **preview**. The authenticated URL at `/api/health` should return `status: ready`; an unauthenticated request to any route must return 401. Validate the harbour and roads against the local build before linking elsewhere. Do not add a public bucket domain.

## Rendering acceptance check
On the same laptop and browser, close background tabs, plug in the laptop, and choose a fixed quality setting or keep Auto for both tests. Navigate to Settings → Rendering benchmark. Run a 20-second test while moving through a consistent camera route, then export JSON. Repeat at street level, the harbour, and Physics Studio; compare identical routes before/after (median and p95 frame interval, FPS, draw calls, triangle count, resident tiles and decoded tile memory estimates). Keep the tab foregrounded. Aim for stable 30 FPS on the laptop and 60 FPS on a capable desktop; these are targets, not measured results. RAF frame intervals are end-to-end, not GPU timestamps, and decoded tile bytes are not VRAM. No remote device telemetry is collected.

## Promotion and rollback
- Use the existing Precious Labs private deployment repository for CI staging, with the Reykjavík source commit explicitly pinned.
- Do not alter the existing production Worker, deploy route or DNS.
- Keep future GitHub CI deployment separate and gated until the R2 objects and access control are verified. Never store preview secrets in GitHub source.
- After data rights are confirmed, add the dedicated custom domain to the **new** Worker from the Cloudflare dashboard; then update the public showcase. Remove authentication only after an explicit release decision.
- For rollback, redeploy the prior verified code/asset version and keep immutable release objects. Do not overwrite an already published release key. Disable the new Worker or rotate its preview secret if access needs to be revoked.

## Data rights
The city archive contains source-specific attribution and licensing notes in `city/DATA_NOTICE.md`. The public open-building layer and municipal data-download/extraction service have distinct terms; do not infer redistribution rights for every source from the building layer alone. Confirm the municipal answer and any required NATT attribution before public distribution. A private preview is not a blanket exception to licensing restrictions.

## Phase 9.2 initial loading

The edge preview opens directly at the requested camera instead of first loading the pulled-back camera and playing a seven-second flight. The base height, national terrain pilot and optional shore raster transfer concurrently after the manifest; their geometry and height data are unchanged. Optional overlay, history-map and transit metadata starts after the first scene reveal. Only content-hashed app assets and versioned city members use a private browser cache that varies by Authorization; HTML, mutable paths and unauthorized responses remain no-store. There is no shared edge caching of private city data.

Settings shows navigation-to-first-reveal time, terrain transfer time and tiles then resident; the 20-second rendering benchmark export includes these startup metrics (and the elapsed time to initial visible tile settling, when reached). These are browser-local timings, not proof of GPU throughput or a guaranteed network speedup. Run the same camera, browser and quality on a cold visit and repeat after a normal refresh.
