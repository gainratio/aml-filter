# Host your own copy

This page shows you how to build the app, sign the sanctions lists with your own key, and put
both on your own web address. The result is a folder of files, so there is no server program or
database to run. The second half of the page is about aml-filter.com itself:
[how it is released](#how-aml-filtercom-is-released).

> AML-Filter is **not** a compliance product. Do not deploy it as a production
> sanctions-screening control. See [`../NOTICE`](../NOTICE).

## What your web host has to do

- **Serve the folder over `https://`.** Browsers only check signatures and keep private files on
  such an address. For a try on your own computer, `http://localhost` works too. An address like
  `http://192.168.x.x` doesn't.
- **Answer `/screen` with `screen.html`**, and the same for `/customers`, `/review` and
  `/settings`. Each page is its own file, and there is no fallback. Cloudflare Pages does this by
  itself; another host may need a setting.
- **Serve it at the top of an address**, such as `https://check.example.com/`. In a subfolder the
  app doesn't find its files.

## Build your copy

The code comes with a made-up list, and a finished app refuses that list. It only accepts lists
that are signed with the key it was built for. So you make your own key pair, sign the real lists
with it, and then build the app.

You need Node, pnpm and uv, as in [Getting started](GETTING_STARTED.md#1-what-you-need), and about
3 GB of disk space. We last ran steps 1 to 5 on a Mac, from an empty folder, on 2 January 2027.

**1. Get the code.** edge-proc is the tool that cuts a list into signed files.

```bash
git clone https://github.com/gainratio/aml-filter
git clone https://github.com/gainratio/edge-proc
uv sync --project edge-proc --extra bundles
cd aml-filter/frontend
pnpm install
```

**2. Make your key pair.** The secret half goes into your home folder, the public half into the app.

```bash
node -e '
const { generateKeyPairSync } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const raw = (key, type) => key.export({ type, format: "der" }).subarray(-32);
writeFileSync(process.env.HOME + "/aml-filter-signing.key", raw(privateKey, "pkcs8"), { mode: 0o600, flag: "wx" });
writeFileSync("app/public/public.key", raw(publicKey, "spki"));
'
```

Keep `aml-filter-signing.key` to yourself and make a copy of it: you need the same key every time
you refresh the lists.

**3. Build the lists.** This removes the made-up list, reads the four official ones and signs them.
It takes a few minutes. If one of the four can't be read, it stops with an error; try again later.

```bash
rm -r app/public/bundle/origin
pnpm --filter aml-filter-app run download-model
EDGEPROC_DIR="$PWD/../../edge-proc" pnpm --filter @amlfilter/publisher run build-real-bundle -- \
  --version "$(date -u +%Y-%m-%d)" --sequence 1 \
  --key "$HOME/aml-filter-signing.key" \
  --out "$PWD/app/public/bundle/origin"
```

Write the whole path after `--out`, as above. The command runs in its own folder, so a short path
puts the lists somewhere else, and your app has none.

**4. Build the app**, and check that your key and your lists belong together.

```bash
pnpm --filter aml-filter-app build
pnpm --filter aml-filter-app run verify:bundle
```

The last line has to say `verifies against`. If it doesn't, don't upload the folder: nobody could
search.

**5. Look at it** on your own computer.

```bash
pnpm --filter aml-filter-app exec vite preview --mode live
```

Open http://localhost:4173/screen and type `Vladimir Putin`. `--mode live` makes the preview use
your public key. Without it you get the made-up list's key, and the app refuses your lists.

**6. Upload everything in `app/dist/`** to your web host. That folder holds the app, the signed
lists (`bundle/origin/`), your public key (`public.key`) and the program that compares names
(`models/`). `_headers`, `_redirects` and `_worker.js` in it are for Cloudflare Pages, where the
upload looks like this:

```bash
npx wrangler pages project create my-project --production-branch=main     # once
npx wrangler pages deploy app/dist --project-name=my-project --branch=main
```

**Refresh the lists every day.** Your copy doesn't do it by itself. After two days the app says "Not
up to date", and no customer shows as clear. Do steps 3, 4 and 6 again, with a higher `--sequence`
each time. A browser that has your lists refuses new ones with the same number or a lower one.

## How aml-filter.com is released

The rest of this page is about the live site. You don't need it to host your own copy.

> **A release of aml-filter.com must go through Dagger.** It replaces `bundle/origin/` with lists
> signed with the real key, and runs `node app/scripts/assert-bundle-key.mjs` before it stamps or
> uploads anything. A plain `pnpm build` holds the made-up list, which doesn't fit the real
> `public.key`. Never upload that `dist/` to aml-filter.com: in November 2026 exactly that broke
> `/screen`.

### How the lists are refreshed

The lists change often, and an old copy misses the people who were added since. The GitHub Action
[`publish-watchlist.yml`](../.github/workflows/publish-watchlist.yml) builds the real lists again,
signs them, deploys them and checks them on the live site. The made-up list in this repository is
built by hand, with `build-demo-bundle`.

**Trigger.** It runs **nightly on a cron** (`0 6 * * *`, 06:00 UTC), **after every green
`Dagger` CI run on `main`**, and on manual **`workflow_dispatch`** from `main`. The
after-CI trigger means a merged publisher change goes live without waiting for the nightly
run. It uses the same guarded `workflow_run` pattern as `deploy.yml`: the job only runs
when the CI run succeeded, came from a same-repository `push` to `main`, and it publishes
that run's exact head SHA. Publishes are content-addressed, so a run with no list changes
is harmless.

**A daily run is not a daily refresh.** Each of the four lists is refreshed
independently; when one upstream is unreachable that list is re-served from the bundle
already published — re-verified end to end, keeping its own version, stamped `stale` with
its real age — while the others refresh normally. So the run can be green while one list
is older than a day. The workflow summary names any list it could not refresh, and
[`watchlist-freshness.yml`](../.github/workflows/watchlist-freshness.yml) checks the live
bundle on its own schedule and opens an issue when a list goes stale. That guard exists
because this cron failed for 22 consecutive days (2026-06-21 → 07-12, a missing signing
secret) and the only signal was a red dot nobody was watching.

**What the nightly run needs to be green.** Every publish and deploy needs the `Dagger`
check green on the exact `main` head: the full quality gate (publisher tests included),
the audit of the dependencies that ship (`pnpm audit --prod`), and the secret scan. The
build then signs the bundle, verifies it, verifies it again live, and runs the live smoke,
rolling back if the smoke fails. Advisories in build and deploy tooling (`pnpm audit
--dev`: vite, vitest, wrangler) are checked by a separate workflow,
[`dev-tool-audit.yml`](../.github/workflows/dev-tool-audit.yml). A red dev-tool audit fails
the PR and `main`, and **every code release** re-runs it and refuses to ship: `deploy.yml`,
the publish that follows a merge, and a manual publish. Only the **scheduled** nightly
refresh skips it, and Dagger reads the trigger from GitHub's record of the run, not from
an argument. The rule exists because on 2026-09-29 an undici advisory under wrangler
turned the whole CI red, and the nightly refresh stopped for two days while nothing that
ships to visitors had changed. The nightly still deploys the app built from `main`, so
while a dev-tool advisory is open that build comes from tooling with a known advisory.
That is the accepted trade-off; fix the advisory quickly.

**When a production run fails.** `deploy.yml`, `publish-watchlist.yml`, `live-smoke.yml`,
and `watchlist-freshness.yml` each end with a `Report production failure` job. It runs the
`production-alert` Dagger function with a token that can only read the checkout and write
issues. A failure opens one issue, **"Production deploy/publish failed"** (label
`production-alert`, so GitHub emails the owner), or adds the run to it if it is already
open. The body lists every workflow that is still failing. When that workflow's next run
is green it comes off the list, and the issue closes itself once the list is empty.

**What it does.** Install workspace deps and pinned edge-proc → resolve the version
stamp → fetch and embed the live source lists → fetch and signature-verify the live
`latest` pointer, deriving the next `sequence` by incrementing it (a pre-sequence
legacy pointer is treated as the zero baseline for this one-way migration) → publish
the signed bundle → verify it against the pinned public key → build and deploy the
same-origin SPA → re-fetch and verify the live pointer, manifest, and every chunk
through the browser-compatible decode path.

**The signing key.** The `WATCHLIST_SIGNING_KEY` repository secret holds the **raw
32-byte Ed25519 seed, base64-encoded** (so it round-trips cleanly through a GitHub
secret). The job decodes it back to 32 raw bytes before signing and **fails if it is not
exactly 32 bytes**. The key's public half is the `public.key` pinned in the app build —
that pairing is what makes in-tab verification meaningful, so never rotate one without
the other.

**The signed artifact.** The real and demo builders emit the same signed,
content-addressed distribution the app loads at runtime:
a signed `latest` pointer → a content-hashed `manifest` → a `chunk/` CAS, under
`frontend/app/public/bundle/origin/`. See [`WATCHLIST_FORMAT.md`](WATCHLIST_FORMAT.md).

An older command, `pnpm publish-list`, writes one list in the format we used before. Nothing in our
release uses it any more, and the app can't read what it makes. See
[the retired format](WATCHLIST_FORMAT.md#legacy-the-flat-json-wire-retired).

### How browsers get a refresh

The app reads the signed `latest` file again each time somebody opens it, and every 30 minutes while
Customers is open. It checks the signature against `public.key`, refuses a lower `sequence` than it
has seen, downloads only the parts that changed, and checks the hash of each one. On Customers and
Review it then checks the customers again. So a refresh needs nothing but the new `latest`,
`manifest` and `chunk` files on the host.

### Cloudflare Pages, which hosts everything

**TL;DR.** **Cloudflare Pages** hosts *everything* at **`aml-filter.com`** (apex is canonical;
`www` redirects to it) — both the SPA **and** the signed watchlist bundle, served **same-origin**
from `/bundle/origin`. There is no separate object store: Pages is already CDN-fronted, so the
edgeproc model (local-first processing over CDN-delivered signed artifacts) needs nothing extra
to provision. The GitHub Actions rebuild the REAL bundle from the live source lists (OFAC + UN +
EU + UK), sign it with `WATCHLIST_SIGNING_KEY`, and write it into
`frontend/app/public/bundle/origin/` so the Vite build copies it into `dist/` and Pages serves
it. **Cloudflare** is also the registrar and does DNS + hosting + CDN. Two files in
`frontend/app/public/` are copied into `dist/` as they are: `_headers` sets the security headers,
and `_redirects` sends `/screen/` to `/screen`, and the same for the other three pages. Each page has
its own HTML file, so there is no SPA fallback.

> The committed `frontend/app/public/bundle/origin/` is the small **demo** bundle — the
> cold-clone / test artifact (a fresh clone screens against it with zero setup). **Production
> always serves the real bundle:** `deploy.yml` (after CI on `main`) and
> `publish-watchlist.yml` (nightly and after CI on `main`) overwrite `public/bundle/origin/` with the real list before building,
> so a routine code deploy never reverts the live site to the demo. "Real" is not the same as
> "rebuilt this run": a list whose upstream was down is re-served from the last published copy,
> marked stale with its real age, and the app displays that age.
>
> To run locally against the real lists, `pnpm --filter aml-filter-app dev:live` (or
> `build:live`) mirrors the live signed bundle into the gitignored `app/public/bundle/live/`
> through the same fail-closed verifier the deploy uses, pinned to `public.key`.

Create the Pages project once and attach the domain; the GitHub Actions in this repo do the
builds + deploys (the Pages Git integration is **not** used — the build needs the signing key +
the Node embedder, which run in Actions):

```bash
npx wrangler pages project create aml-filter --production-branch=main
```

| Setting | Value |
| --- | --- |
| Deployer | `.github/workflows/deploy.yml` (after CI on `main`) + `publish-watchlist.yml` (nightly + after every green `main` CI) |
| Build output directory | `frontend/app/dist` |
| Build env: `VITE_BUNDLE_BASE_URL` | *(unset — runtime defaults to same-origin `/bundle/origin`)* |
| Build env: `NODE_VERSION` | from `frontend/.nvmrc` |

`VITE_BUNDLE_BASE_URL` is now an **optional override** only (e.g. to point the app at a separate
CDN host); leave it unset for the same-origin production default.

Don't deploy aml-filter.com by hand. For a copy of your own, follow
[Build your copy](#build-your-copy).

**Custom domains.** In the Pages project → *Custom domains*, add both `aml-filter.com` and
`www.aml-filter.com`. The checked-in advanced-mode worker (`frontend/app/public/_worker.js`)
makes the apex canonical and redirects every `www` request with status 308 while preserving
path and query. This is code-reviewed and covered by the contract gate, so it does not depend
on a separate host-level Redirect Rule.

> Pages serves over HTTPS automatically, which is the secure context the app needs for
> WebCrypto signature verification and private browser storage — nothing extra to configure. Because the bundle is
> same-origin, **no CORS policy is required** (the former `deploy/r2-cors.json` is obsolete).
> The advanced-mode worker also strips any permissive CORS headers that the static host adds
> before returning an asset to a browser.

### CI secrets for the deploy + publish workflows

Both `deploy.yml` and `publish-watchlist.yml` need these repository secrets:

| Name | What it is |
| --- | --- |
| `WATCHLIST_SIGNING_KEY` | base64 of the raw 32-byte Ed25519 signing seed (pairs with the pinned `public.key`) |
| `CLOUDFLARE_API_TOKEN` | Pages:Edit-scoped API token |
| `CLOUDFLARE_ACCOUNT_ID` | the Cloudflare account that owns the `aml-filter` Pages project |

Never rotate the signing key without re-pinning `public.key` in the app build — the pairing is
what makes in-tab verification meaningful. (The former `R2_*` secrets are no longer used —
same-origin delivery retires them.)

### Validation (drive it in a real browser)

After a deploy, confirm it actually works — green CI is not enough:

- Open **`https://aml-filter.com/screen`**, watch it boot, type a query, read the rendered
  result, and confirm a **clean console**.
- In the Network tab, confirm the bundle (`latest` / `manifest` / `chunk/...`) loaded
  **same-origin** from `https://aml-filter.com/bundle/origin/…`.
- Open **`/customers`**, **`/review`** and **`/settings`** directly and reload each one. Each is its
  own HTML file, so none of them may answer with 404.
- Confirm `https://www.aml-filter.com/<path>?<query>` returns a permanent redirect to
  the same path and query on `https://aml-filter.com`.
- Confirm the response carries the repository's CSP, `public.key` has
  `application/octet-stream` plus revalidation, `latest` is `no-store`, and immutable
  manifests/chunks have a one-year cache lifetime.
- Fetch `/build.json` and confirm its `git_sha` is the exact reviewed commit and its
  `github_run_id` is the deploying workflow run. Both workflows enforce this after
  upload so a successful no-op cannot pass.

### The live smoke (automated, after every deploy and publish)

Both delivery workflows now finish by driving the deployed site in a real Chromium, so
"deployed" means "a browser used it", not "the upload returned 200". It exists because
prod served a weeks-stale UK list behind green publishes (2026-09), and a sister app broke
for returning visitors because nothing opened the live site after a deploy.

- **Catalog:** every list (`OFAC_SDN`, `EU_CONSOLIDATED`, `UN_CONSOLIDATED`, `UK_OFSI`)
  is present with a positive entity count, and none is stale beyond the documented 7-day
  carry ceiling. Per-list counts are printed on green runs as well as red ones.
- **Browser, fresh profile:** `/screen` boots (the signed bundle verified in-tab,
  fail-closed), an OFAC name matches with a verified signed receipt, then `/settings`
  enables every list and one known designation per list is saved as a customer and shows on the
  Review Board tagged with *its* list. The console must be clean the whole way.
- **Browser, returning profile:** before the upload, a profile is primed against the
  release that is live *then*. After the upload the same profile reloads and repeats the
  journey, which is the path a cached visitor takes.

Before the upload, the pipeline records the deployment production serves now
(`previous-production-deployment`, read-only; no upload happens if it can't be read).
If the smoke goes red, or the live site serves the wrong commit or bundle identity, it calls the shared module's `rollback` with that ID (once per job), which
confirms Cloudflare now serves it, and then re-runs the fresh smoke against
`https://aml-filter.com`. The job **fails either way**. The error says whether
production recovered ("recovery smoke PASSED"), is STILL BROKEN after the rollback, or
could not be rolled back automatically (roll back by hand).
[`live-smoke.yml`](../.github/workflows/live-smoke.yml) runs the fresh pass every four
hours.

Run it yourself (from `frontend/app`, read-only against production):

```bash
pnpm test:e2e:live --grep @fresh
# or the containerized path CI uses, from the repo root:
dagger call live-smoke stdout
```

**Before you merge anything that touches the UI or the smoke, run every pass locally.**
Production must not be the first place the smoke runs. From `frontend/` (Node 22):

```bash
pnpm smoke:local
```

It builds this tree and the release aml-filter.com serves now as production-like
`--mode live` builds (real signed lists mirrored from production, verified against the
production key, `build.json` stamped), then runs, all on one local origin so browser
storage carries over like a real returning visitor: `@prime` against production
(read-only), `@prime` against the old build, `@returning` in that profile after the
port switches to your build, and `@fresh`. Exit status is the verdict.
`PREVIOUS_REF=<ref>` picks a different old release; `SKIP_PRODUCTION_PRIME=1` skips the
production pass.

Watch it fail on purpose. The rehearsal proxy serves the real site on
`http://localhost:4191` with one property broken:

```bash
TAMPER=chunk node scripts/live-smoke-rehearsal.mjs &     # or TAMPER=pointer
LIVE_SMOKE_URL=http://localhost:4191 pnpm test:e2e:live --grep @fresh   # must go red
```

The checked-in `_headers` CSP is intentionally narrow: same-origin scripts, data, and
connections; `wasm-unsafe-eval` for ONNX; and same-origin/blob workers. A unit guard
keeps the inline JSON-LD hash synchronized, and the C1 Playwright lane applies that
exact policy to the minified build so a worker/WASM regression fails before deploy.
The complete threat/privacy, recovery, and numeric performance contract is in
[`OPERATIONS.md`](OPERATIONS.md).

## Build-time configuration

None of these are needed for the local demo. They are build-time Vite variables, set in
`frontend/app/.env` (gitignored; see [`frontend/app/.env.example`](../frontend/app/.env.example)).
There are no secrets in the app: it holds only the public verification key.

| Variable | Default | What it changes |
| --- | --- | --- |
| `VITE_BUNDLE_BASE_URL` | same-origin `/bundle/origin` | Where the signed list bundle is fetched from. The pinned public key is always read same-origin, never from here. `dev:live` / `build:live` set it to `/bundle/live`. |
| `VITE_MODEL_LOAD_IDLE_TIMEOUT_MS` | `90000` | How long model loading may make no progress before boot fails loudly. |
| `VITE_BOOT_TIMEOUT_MS` | `900000` | Upper bound for the whole boot (list sync + verify + model warm-up) before `/screen` fails loudly. |

Per-list thresholds, strictness, list selection, and your name are set in the
app's **Settings** page and stored in the browser. Publishing signed lists needs a
private signing key, which is never committed. The pre-rotation seed that did leak is
recorded in [SECURITY.md](../SECURITY.md#key-history); see [Operations](OPERATIONS.md).

The build stages the verified model and ONNX-WASM assets from local dependencies, so
the production browser never downloads executable code or model weights from a
third-party CDN.

## Run CI's checks with Dagger

CI runs its checks in a container, and you can run the same ones. With Dagger 0.21.8 installed:

```bash
dagger check
```

That is the full check (`pnpm gate`) and the two audits of the dependencies. There is no function
that builds the app for you: run `pnpm --filter aml-filter-app build` in `frontend/`.

## Operational caveats

- **Same embedder on both sides.** The publisher precomputes name vectors with the same
  MiniLM model the app loads at query time. They must match, or vector similarity is
  meaningless — don't swap one without re-publishing.
- **This is not a compliance product**, and not legal advice. Re-read [`../NOTICE`](../NOTICE).
  Every match must be reviewed by qualified compliance personnel against the official lists.
