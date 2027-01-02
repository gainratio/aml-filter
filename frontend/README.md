# AML-Filter: the code

This folder holds everything AML-Filter is made of. There is no server part: the app is a set of
static files, and the checking happens in the visitor's browser.

To run it on your computer, follow
[Getting started for developers](../docs/GETTING_STARTED.md). To understand it, read
[How AML-Filter works](../docs/ARCHITECTURE.md).

## What is where

It is a [pnpm](https://pnpm.io) workspace: one app and three packages.

| Folder | Package name | What it does |
| --- | --- | --- |
| [`app/`](app) | `aml-filter-app` | The pages: `/`, `/screen`, `/customers`, `/review` and `/settings` (React, Vite) |
| [`packages/amlfilter-browser/`](packages/amlfilter-browser/README.md) | `@amlfilter/browser` | Downloads the lists, checks their signature, matches a name and explains the score |
| `packages/amlfilter-workstation/` | `@amlfilter/workstation` | Keeps customers and decisions in a SQLite database in the browser, and checks customers again when a list or a customer changes |
| [`packages/amlfilter-publisher/`](packages/amlfilter-publisher/README.md) | `@amlfilter/publisher` | Runs in CI, not in the browser: fetches the official lists, prepares them and signs them |

## Commands

Run them in this folder.

| Command | What it does |
| --- | --- |
| `pnpm --filter aml-filter-app dev` | Starts the app at http://localhost:5173 with a made-up list |
| `pnpm --filter aml-filter-app dev:live` | The same with today's real lists |
| `pnpm --filter aml-filter-app build` | Builds the files a host needs, into `app/dist/` |
| `pnpm --filter aml-filter-app preview` | Serves that build on your computer |
| `pnpm gate` | Every check that CI runs |

The first `dev` downloads the program that compares names (23 MB) and checks it against a fixed
hash. Later starts take about a second.

Putting the built files on a host of your own, and publishing lists with your own key, is described
in [Host your own copy](../docs/DEPLOY.md). The format of the list files is in
[How the lists are packed, signed and checked](../docs/WATCHLIST_FORMAT.md).

> AML-Filter is a software demonstration. It is **not** legal advice and **not** a compliance
> product. See [`NOTICE`](../NOTICE) and [`LICENSE`](../LICENSE).
