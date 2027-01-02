# Contributing

This page tells you how to set up a copy, check your change and send it in. Bug reports, fixes
and better wording are all welcome. The code is small enough to read in an afternoon. Start with
[How AML-Filter works](docs/ARCHITECTURE.md).

> AML-Filter is not a compliance product. See [`NOTICE`](NOTICE).

## Set up a copy

```bash
git clone https://github.com/gainratio/aml-filter
cd aml-filter/frontend
npm install -g pnpm
pnpm install
pnpm --filter aml-filter-app dev
```

Then open http://localhost:5173/screen. [Getting started for developers](docs/GETTING_STARTED.md)
shows what you should see, what to do if something fails, where the code for each page is, and how
to make a first change.

The code is TypeScript in a [pnpm](https://pnpm.io) workspace under [`frontend/`](frontend): the
React app and three packages, for matching names, for customers and decisions, and for publishing
the lists. [Biome](https://biomejs.dev) checks style. We don't use bun, ESLint or Prettier.

## Check your change

One command runs everything. CI runs the same one:

```bash
cd frontend
nvm use          # or: nvm install $(cat .nvmrc)
pnpm install
pnpm gate        # style, types, unit tests, builds, match quality, translations, real browsers
```

It insists on the exact Node version in [`frontend/.nvmrc`](frontend/.nvmrc), because a different
Node once hid a bug that CI caught. The real-browser tests need their browsers once:
`pnpm --filter aml-filter-app exec playwright install chromium firefox webkit`.

## How we work

- **Write the test first.** Watch it fail for the right reason, then write the smallest code that
  makes it pass.
- **Keep TypeScript strict.** No `any`, and no default exports except for pages, routes, the
  layout and error boundaries. Don't loosen the Biome or TypeScript settings to get a pass.
- **Every match says why it was found.** Don't add a way to score a name that gives back only a
  number.
- **The parts of the score and their weights are a promise.** They are described in
  [How AML-Filter works](docs/ARCHITECTURE.md#scoring--explainability-contract). If you change
  them, the explanations change too, so update the scoring code and its tests together.
