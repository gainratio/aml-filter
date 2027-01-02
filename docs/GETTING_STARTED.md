# Getting started for developers

This page takes you from nothing to a copy of the app on your own computer, the same checks
that CI runs, and your first change. If you only want to use the app, read
[How to use AML-Filter](QUICKSTART.md) instead.

The commands in section 2 were run on macOS on 2027-01-01, from a fresh clone and with an
empty home folder.

## 1. What you need

| Tool | Version | How to get it |
| --- | --- | --- |
| Node | exactly **22.13.0** (see [`frontend/.nvmrc`](../frontend/.nvmrc)) | `nvm install 22.13.0 && nvm use 22.13.0` |
| pnpm | 11.5.0 (pinned in `frontend/package.json`) | `npm install -g pnpm`. Inside this repo it switches to the pinned version by itself. |
| Python + uv | Python 3.13, uv 0.8 or later | [uv install guide](https://docs.astral.sh/uv/getting-started/installation/). Only the full check needs it. |
| Playwright browsers | Chromium, Firefox, WebKit | `pnpm --filter aml-filter-app exec playwright install chromium firefox webkit` (step 3) |
| Dagger (optional) | 0.21.8 | Only to run CI's container locally. See [Deploy](DEPLOY.md#run-cis-checks-with-dagger). |

Traps we hit on a real machine:

- **Use Node 22.13.0 exactly.** Any version from 22.13 on runs the app. The full check
  refuses to run on any other version, because a different Node once hid a bug that CI
  caught.
- **Don't get pnpm from `corepack enable`.** The corepack inside Node 22.13.0 is too old to
  check pnpm's signature. `pnpm` then stops with `Cannot find matching keyid`.
- **Use `localhost`, not a network address.** The app checks the list signature with
  the browser's WebCrypto, which only works in a secure context. `http://192.168.x.x`
  is not one.

## 2. Clone, install, run

All commands run from `frontend/`. There is no `package.json` at the repo root.

```bash
git clone https://github.com/gainratio/aml-filter
cd aml-filter/frontend
npm install -g pnpm
pnpm install                          # 23 s here
pnpm --filter aml-filter-app dev      # downloads the 23 MB model once, then starts Vite
```

Success looks like this in the terminal:

```text
[aml-filter] local server: serving the DEMO verify key at /public.key (it pairs with the committed demo bundle). Production ships public/public.key.

  VITE v8.4.1  ready in 1013 ms

  ➜  Local:   http://localhost:5173/
```

Open http://localhost:5173/screen and type `Vanya Fakovitch`. You should see
"1 potential match", Ivan Fakovich, score 0.820. The local copy searches 9 made-up people
and organisations that are committed to the repo, so it works without the real lists.

**To search the real lists**, run `dev:live` instead of `dev`. It first copies today's signed
lists from aml-filter.com (about 50 MB) into `frontend/app/public/bundle/live/`, which git
ignores. Delete that folder when you are done, or it ends up in your next build.

**Two signing keys.** The made-up list is signed with a demo key that anyone can read in this repo,
the real lists with a secret key that only the publishing job has. `dev` and `preview` serve the
demo public key at `/public.key` and say so when they start. The live site, `dev:live` and
`vite build` use the real public key,
[`frontend/app/public/public.key`](../frontend/app/public/public.key).

**To run the build that visitors get**, with the made-up list:

```bash
pnpm --filter aml-filter-app build      # type check, then a minified build in frontend/app/dist/
pnpm --filter aml-filter-app preview    # serves that build and prints its address
```

**To change the made-up list** you need `uv` and a copy of
[edge-proc](https://github.com/gainratio/edge-proc), the tool that cuts a list into signed files.
How that works is in the [publisher's README](../frontend/packages/amlfilter-publisher/README.md).

## 3. Run the full check

This is the same script CI runs. Run it before you open a PR.

```bash
pnpm --filter aml-filter-app exec playwright install chromium firefox webkit   # once
pnpm gate
```

It runs, in order: the Node version check, lint (Biome), type checks, unit tests with
coverage for every package, production builds, the match-quality checks (recall on the
real OFAC list and the Python evaluation in [`eval/`](../eval)), translation checks,
and seven real-browser test runs.
It took about 14 minutes on a 12-core Mac in September 2026, and takes 15 to 30 minutes in CI.
On a busy machine a unit test can run into its 5-second limit. Run that test again on its own
before you look for a bug.

The real-browser runs exist because a green build once shipped an app that could not start. All of
them use the finished build, except `receipt`, which uses the development server on port 5173. Run
one at a time from `frontend/app`:

```bash
pnpm test:e2e:receipt     # signing and checking a score proof, in Chromium, Firefox and WebKit
pnpm test:e2e:c1          # searching a name
pnpm test:e2e:kyc         # customers: add, check, review, decide
pnpm test:e2e:bundle      # signed lists: download, check, store, update
pnpm test:e2e:mobile:ci   # a phone: WebKit as an iPhone, Chromium as an Android phone
pnpm test:e2e:memory      # that the app stays within a phone's memory
pnpm test:e2e:matrix      # the main journey in every supported browser
```

To run one package's unit tests while you work:

```bash
pnpm --filter aml-filter-app test                       # the React app
pnpm --filter @amlfilter/browser test                   # matching and scoring
pnpm --filter @amlfilter/workstation test               # customers and review
pnpm --filter @amlfilter/publisher test                 # list download and signing
```

## 4. Map of the code

```text
frontend/
├── app/                        the React app you see at aml-filter.com
│   ├── src/pages/              one file per page: Screen, Customers, Review, Settings, Landing
│   ├── src/locales/en/         every piece of on-screen text, as JSON
│   ├── src/components/         layout, error screens, the question for your name
│   ├── tests/                  Playwright real-browser tests
│   └── public/bundle/origin/   the committed demo list (9 made-up people and organisations), signed
└── packages/
    ├── amlfilter-browser/      runs in the tab: checks list signatures, matches names, scores
    │   └── src/engine/         scoring.ts, tiering.ts, screeningEngine.ts, runtime.ts
    ├── amlfilter-workstation/  customers, review decisions, re-screening, the local SQLite store
    └── amlfilter-publisher/    downloads the official lists and signs them (runs in CI, not the browser)
        └── src/sources/        one adapter per list: ofacSource.ts, euSource.ts, unSource.ts, ukSource.ts
eval/                           independent Python harness that measures match quality
.github/workflows/              CI (dagger.yml), deploy, daily list publish, live smoke test
```

[Architecture](ARCHITECTURE.md) explains how these fit together.

## 5. Make your first change

A typical small change is editing text on a page. Here we change the hint next to the
Strictness buttons on `/screen` from "how closely a name must match" to "how close a
name must be to count as a match". We write the test first.

1. Add a test to `frontend/app/src/pages/ScreenPage.test.tsx`, inside the
   `"ScreenPage — in-browser search"` block:

   ```tsx
   it("explains the strictness control in plain words", async () => {
   	render(<ScreenPage />);
   	await readyBox();
   	expect(
   		screen.getByText("how close a name must be to count as a match"),
   	).toBeTruthy();
   });
   ```

2. Run just that test and watch it fail (about 2 seconds):

   ```bash
   pnpm --filter aml-filter-app exec vitest run src/pages/ScreenPage.test.tsx -t "strictness control"
   ```

   You should see `× explains the strictness control in plain words` and
   `Unable to find an element with the text`.

3. Make the change. The text lives in `frontend/app/src/locales/en/screen.json`, under
   `strictness.hint`. Edit it there, not in the `.tsx` file.

4. Run the same test again. It passes. Then check the style:

   ```bash
   pnpm --filter aml-filter-app run lint
   ```

5. Run `pnpm gate` before you push.

Changes to scoring are different. Tests compare every score with saved results. If you
change how a score is made, update those results in the same pull request and say so. See
[Architecture](ARCHITECTURE.md#scoring--explainability-contract).

## 6. Open a pull request

- **Branch** off `main` with a short prefix that says what kind of change it is:
  `fix/`, `feat/`, `docs/`, `ci/`. For example `fix/uk-feed-fetch`.
- **Commits** use the same prefix style: `fix(publisher): ...`, `docs: ...`.
- **CI** runs three checks on every PR: `Dagger` (the full `pnpm gate` in a container),
  `Dev-tool audit` (known security problems in the tools we build with) and GitGuardian
  (secret scanning). All three must pass. Before the long gate, `Dagger` also
  checks its own script in `.dagger/`: lint, types, and its own tests.
- **Reviewers look for:** a test written first that fails without your change, no
  weakened signature or hash check, every match still showing why it scored what it
  did, and README, `docs/` and [CHANGELOG](../CHANGELOG.md) updated when behaviour
  changes. The [PR template](../.github/PULL_REQUEST_TEMPLATE.md) has the checklist.
- More on how we work: [CONTRIBUTING.md](../CONTRIBUTING.md).

## If something doesn't work

- **"Screening list could not be loaded" on a fresh clone.** Look at the terminal. `dev` downloads the
  model and copies the WebAssembly files before it starts, and it stops with an error if a download
  or a hash check fails. Run it again; it skips what is already there.
- **"signature verification failed".** The lists and the public key don't belong together. Open the
  app through `dev`, `dev:live` or `preview` on `localhost`. A plain file server hands out the real
  public key next to the made-up list, and a network address can't check signatures at all. If the
  copy in your browser is damaged, use **Clear cached lists** on the Settings page.
- **No matches at all.** The local copy knows 9 made-up people and organisations. Try `Ivan Fakovich`, and check on
  the Settings page that no list is turned off.
