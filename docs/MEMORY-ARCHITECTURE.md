# How the app fits into a phone's memory

A phone closes a web page that uses too much memory. This page explains what the app keeps in
memory, what it does differently on a phone, and what we measured.

In short: the lists and your customers live in two separate SQLite databases. Searching the public
lists happens in a Worker through `@gainratio/browser`, with SQLite and sqlite-vector. Each signed
list gets its own database with the vectors and a limited index of exact words and sounds (Double
Metaphone). It is a file in the browser's private storage too, and in memory only if the browser
refuses that. The
checked download stays in the browser's private file storage (OPFS). Customer records are in a
different SQLite database, also in OPFS.

## What is resident

There are four deliberately separate storage classes:

| Data | Durable browser storage | Runtime cost | Why it stays separate |
| --- | --- | --- | --- |
| MiniLM weights | Same-origin CacheStorage | ~23 MB model asset plus runtime/WASM allocations | The model is loaded once by its worker and reused; it is not customer data |
| Signed public watchlist bundle | Worker-owned OPFS SQLite content-addressed store (`SqliteCacheStore`; in-memory SQLite fallback when OPFS cannot open, never IndexedDB) | Verified bytes plus the lists selected for the current route | Ed25519, SHA-256, monotonic pointer, cached reuse, and verify-before-parse remain byte-level invariants |
| Public retrieval index | One OPFS SQLite database per immutable signed list, with sqlite-vector in a Worker; in memory only if OPFS cannot open | Derived vector rows plus exact token/Double-Metaphone postings for the currently loaded lists | The database is disposable query state rebuilt only from verified bundle bytes; it is not another durable authority |
| Customers, matches, settings, audit events | Separate SQLite-WASM database on origin-private OPFS | Small transactional rows | Private state needs transactions, deletion, and audit semantics and never enters the public-list index |

The realistic 31,348 × 384 Float32 matrix is **48,150,528 bytes** (≤50 MiB) before
SQLite/WASM and model allocations. That matrix bound is still useful, but end-to-end
sqlite-vector latency and total browser memory come from the real Chromium lane; native
WASM memory and iOS tab limits still require a physical-device measurement.

## Residency policy

`frontend/app/src/lib/memoryPolicy.ts` is deterministic:

- mobile/iPadOS, empty environment signals, or explicitly low reported memory (≤4 GB) → `streaming`;
- desktop browsers above the 4 GB low-memory floor (including Chrome/Edge capped at `deviceMemory = 8` by the W3C Device Memory spec and Safari/Firefox where `deviceMemory` is omitted) → `eager`;
- streaming retains metadata, loads one verified list, serializes screens, and disposes
  the prior index before loading the next one;
- the persisted list selection and scoring thresholds do not change with the policy.

The public `/screen` route picks its lists by device (`frontend/app/src/pages/screenScope.ts`).
A desktop eagerly initializes every catalog list; a phone or tablet eagerly initializes
only OFAC SDN, because all four eagerly is what ran iOS Safari out of memory (PR #71).
A phone can opt in to every list with one tap, which switches to `streaming` residency.
Once a search through them has worked, the choice is saved with the settings of the whole
app, so the customers and the next visit use it too. A phone that runs out of memory over
them goes back to OFAC SDN and says so.
Either way the Ready state means the SQLite Worker, sqlite-vector runtime, and vector rows
are already local, so typing and scoring make zero network requests.

Measured on 2026-09-26 against a local mirror of the live bundle (4 lists, 32,325 entries,
headless Chromium on an Apple-silicon desktop, total browser RSS, one run each):

| `/screen` scope | Cold boot | RSS after boot | Peak RSS | Search |
|---|---|---|---|---|
| OFAC only, eager (old default) | 7.3 s | 948 MB | 1,405 MB | 0.3–0.4 s |
| All four, eager (desktop default) | 8.5 s | 1,109 MB | 1,564 MB | 0.3–0.8 s |
| All four, streaming (phone opt-in) | 4.0 s | 1,016 MB | 1,596 MB | ~8 s |

Streaming re-reads and re-verifies each list from OPFS on every search, which is why it
is an explicit opt-in on phones rather than the default. These are desktop numbers; the
iPhone budget itself was not measured here. The configurable workstation keeps the policy above, so a low-power laptop is
not treated as safe merely because it identifies as a desktop or omits
`navigator.deviceMemory`.

The Chromium C1 gate keeps post-boot JavaScript heap below **384 MiB** when the metric is
available. This is a regression ceiling, not a claim about total RSS or WebAssembly
memory; the physical iPhone acceptance run remains a separate release evidence item.

## Boot order and the phone memory guard

The engine builds the MiniLM/ONNX model **before** it downloads or indexes any
signed list. onnxruntime-web makes its largest single WebAssembly allocation at model
start; when that ran last, on top of the verified OFAC bytes and the in-memory SQLite
index, iPhone Safari failed with `[wasm] RangeError: Out of memory` and the boot card
read "Browser memory limit reached" (2026-10-03). Only the order moved: total residency
and every score are unchanged. The sibling trade-off: a bad list signature no longer
saves the ~23 MB model download, because the model is already built by then; boot is
still fail-closed.

Measured 2026-10-03 (Chromium, iPhone user agent, OFAC only, real bundle mirrored from
aml-filter.com): WebAssembly memory at ready is about 166 MB (ORT 78, SQLite worker 72,
bundle store 16). Renderer RSS after a forced GC dropped from 427-728 MB to 301-507 MB
with the new order; run-to-run noise is large, so treat RSS as indicative only. This is
Chromium on a desktop, not Safari: iPhone behaviour is still unmeasured.

`pnpm --filter aml-filter-app test:e2e:memory` is the guard (enforced in `pnpm gate`). It
serves the signed bundle, boots `/screen` as an iPhone, and asserts (1) the model file is
requested before the first list chunk and (2) total WebAssembly memory in the page's
workers stays under 256 MiB.

## Shipped SQLite retrieval design

`VectorIndex` calls `createSqliteVectorIndex` from
`@gainratio/browser/vector/sqlite`. The shared runtime packages SQLite with the
Apache-2.0 sqlite-vector extension and executes it in a Worker. AML inserts decoded
vectors and namespaced canonical-token/Double-Metaphone keys in bounded batches and
requests `persistence: "opfs"`. If OPFS cannot open, it asks for `"memory"` and says so in the
console. A later visit uses the saved database again if it was built from exactly the same
signed list, and builds a new one if not. SQLite owns postings, document-frequency filtering, and
deterministic id lookup; sqlite-vector owns cosine retrieval. TypeScript still generates
the keys, unions the bounded candidate sets, and applies the transparent final score.

The AML database does not create an FTS5 trigram table, and spellfix1 is not linked.
Measured corpus experiments found those alternatives noisier, larger, or semantically
different from the accepted retrieval contract. This design reuses one database without
turning a phonetic or edit-distance hit into a decision rule.

This does **not** move the signed bundle into the public retrieval database. The
OPFS SQLite content-addressed bundle store (`SqliteCacheStore`) remains the recovery source
of truth and every input is verified before rows are derived. Streaming residency disposes
the prior list's database before loading the next, while eager residency may retain one
database per enabled list. A reload can always rebuild these indexes from the verified
cached bundle.

The KYC store is intentionally unrelated: `@amlfilter/workstation` owns its own
SQLite-WASM Worker and OPFS database for customers, matches, settings, and audit events.
No customer record or query is written to the public-list databases or bundle cache.
This keeps the design composable: the shared package owns vector execution, the signed
bundle owns public-data durability, and the workstation owns private transactional data.

## Browser support and memory safeguards

The model and sanctions lists are large enough to exhaust a mobile tab if they are
loaded carelessly. The app therefore:

- serializes boot behind one shared promise;
- keeps one runtime owner instead of compiling duplicate ONNX sessions;
- uses one-list-at-a-time vector residency on mobile, unknown-memory devices, and
  desktops reporting 4 GB or less;
- delegates signed-bundle transport, verification, cross-tab locking, and durable
  OPFS SQLite storage (`SqliteCacheStore`) to `@gainratio/browser` (`^0.4.2`) from npm;
- disposes the old engine before a reload, then builds and swaps the replacement;
- prevents overlapping update checks and clears recurring timers on unmount.

The supported baseline is the current and previous desktop Chrome, Edge, Firefox, and
Safari 17+. Mobile Safari and Chrome use the bounded-memory path. Embedded WebViews are
outside the release contract. Screening requires Workers, OPFS (with an in-memory SQLite
session fallback when OPFS cannot open; never IndexedDB), WebCrypto, Web Locks, and a
secure context. The KYC workstation additionally requires OPFS for its durable SQLite database.
