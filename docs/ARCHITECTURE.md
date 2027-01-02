# How AML-Filter works

This page explains how the app checks a name without a server, where the lists come from, and
how your browser can tell that they are genuine. It's for developers, and for anybody who wants
to check what we claim. To learn how to use the app, read
[How to use AML-Filter](QUICKSTART.md).

1. Every day a scheduled job downloads the official sanctions lists, puts them in one format and
   signs the result.
2. Your browser downloads the signed lists. It checks the signature and every part of the
   download before it uses them. If anything was changed, you get an error, not a result.
3. When you type a name, the browser looks for names that are spelled alike or sound alike, and
   gives each one a score with the reasons.
4. If you save customers, they go into a small database inside your browser. They are never
   sent to us.

The code has three parts, all in TypeScript: the **publisher** (step 1), the **browser engine**
(steps 2 and 3), and the **workstation** with the app's pages (step 4). The running product has no
Python, Postgres or Docker, and no API for checking names. (The tooling for tests and releases is
a Python Dagger module.) To see how the parts connect, open
[the interactive architecture map](architecture/index.html) in a browser.

## Which lists, and what is left out

| List | Published by | Left out |
| --- | --- | --- |
| US OFAC SDN list | US Treasury. We read it from the Commerce Department's Consolidated Screening List; [NOTICE](../NOTICE) says why. | OFAC's other lists |
| EU consolidated list | European Union | |
| UN consolidated list | UN Security Council | |
| UK Sanctions List | UK government (FCDO) | entries without an asset freeze, such as ships that are only banned from ports |

The lists are rebuilt every day. If a source can't be downloaded, its last good copy stays in use,
and the app says "Not updated for" and how long.

## Why there is no server

Sanctions screening usually means standing up a service, a vector database, and an
ingestion pipeline. But the major sanctions lists are small — each on the order of ~10⁴
entities — small enough that a browser tab can hold and query them locally. Then
you need no server:

- **No server-side vector database.** Candidate retrieval uses sqlite-vector in a browser
  Worker, one isolated SQLite database per immutable signed list. It is kept in the
  browser's private storage (OPFS), and in memory only if OPFS is refused. There is no
  ANN service, pgvector instance, or database server to operate. The signed bundle remains
  the durable public-data authority; the separate workstation SQLite/OPFS database stores
  private KYC state.
- **No backend.** Embedding the *query* name runs in the tab via transformers.js, once,
  and is reused across every list. The lists' vectors were precomputed once at publish
  time, so the tab never has to embed a list.
- **No trusted server in the request path.** The lists ship as a signed,
  content-addressed bundle: a signed pointer names a content-hashed manifest that names
  every chunk. The tab verifies the signed pointer against a pinned public key and
  content-verifies every chunk + reassembled file before loading — and re-verifies the
  same way over the durable browser cache — so a hostile or buggy CDN (or a poisoned cache)
  can't slip in a tampered list. Verification is **fail-closed**.

What you give up is server-side scale; what you get is a screening tool that runs
entirely on the user's machine, with the customer's KYC data never leaving the device.

## The pipeline (the same shape everywhere)

Every screen — whether it's a one-off query or an automatic re-screen of a stored
customer — follows the same five stages:

```
normalize → embed → SQLite vector + lexical retrieve → explainable weighted score → threshold → reasons
```

1. **Normalize.** Lower-case the name, strip accents and honorifics, and run it through
   `canonicalize()`. This is important: the **same** `canonicalize()`
   (`frontend/packages/amlfilter-browser/src/engine/normalize.ts`) is used by both the
   publisher (when it precomputes each entity's `name_canonical`) and the browser (when
   it compares the words and the spelling of the typed name). If the two did it
   differently, the two couldn't be compared. The publisher imports the exact
   function from `@amlfilter/browser`, so there is one source of truth.
2. **Embed.** A sentence-transformers model — `Xenova/all-MiniLM-L6-v2`, 384-dim
   (`EMBEDDING_MODEL` / `EMBEDDING_DIM` in `embedder.ts`) — turns a name into a vector.
   The publisher runs this model **in Node** to precompute one vector per entity, from
   its `name_canonical`. A typed name goes into the model as typed, not through
   `canonicalize()` first. The browser runs the **same** model **in the tab** to embed the query or
   customer name. Same model, same space, both runtimes — which is what makes the
   precomputed vectors comparable to the live query vector.
3. **Retrieve.** `vectorIndex.ts` delegates cosine search and namespaced posting lookup
   to `@gainratio/browser/vector/sqlite`: SQLite plus sqlite-vector in a
   Worker. TypeScript derives exact canonical-token and Double-Metaphone keys from every
   primary name and alias. SQLite stores those postings beside the vectors, filters
   high-document-frequency keys, and returns a bounded deterministic id set. The engine
   unions those ids with sqlite-vector neighbours and with every entity one of whose
   published names holds all the typed words (`typedWords.ts`); `MultiListScreeningEngine`
   then merges and deterministically re-ranks the per-list candidates.
4. **Score.** `computeScore` (`scoring.ts`) adapts five typed AML signals into the exact
   `@gainratio/assay@0.5.0-dev.6` additive contract. Assay is the score source of truth.
5. **Threshold → reasons.** A candidate whose final score is **at or above the active
   threshold for its list** becomes a match (per-list threshold =
   `perList[id] ?? query.threshold ?? default`). One kind of candidate needs no score: an
   entity with a published name that holds every typed word, leaving out company forms,
   `MV`/`MT` and initials. "Nicolas Maduro" scores only 0.54 against the listed "MADURO
   MOROS, Nicolas", so no threshold may hide it. Each match carries `reasons[]` (one per
   signal: its value, weight, contribution, and a plain-language description), the
   `source_list` it came from, plus a single plain-language `explanation`. It also
   carries `retrieved_via` — the retrieval channels (`vector`, `token`, `phonetic`)
   that reached it — which the card shows as "Found by: …". Provenance never
   enters the score, reasons, receipt, or material fingerprint.

## Scoring & explainability contract

The score is **not** a black box. Assay policy `amlfilter.additive.v2` sums weighted
signals:

```
final_score = Σ ( weight_i × value_i )      # clamped to [0, 1]
```

The five signals: `name_vector`, `name_sequence`, `alias_match`, `dob_match`,
`country_match`. The weights and the match threshold come from a named **preset**
(`PRESETS` in `scoring.ts`):

| Preset | name_vector | name_sequence | alias_match | dob_match | country_match | sum | threshold |
| --- | --- | --- | --- | --- | --- | --- | --- |
| strict | 0.60 | 0.25 | 0.20 | 0.05 | 0.05 | 1.15 | 0.75 |
| balanced | 0.55 | 0.20 | 0.35 | 0.10 | 0.05 | 1.25 | 0.65 |
| lenient | 0.50 | 0.15 | 0.40 | 0.10 | 0.10 | 1.25 | 0.55 |

The weights deliberately do **not** sum to 1.0. The alias weight was raised so one exact
published-alias hit clears the Balanced 0.30 combined-score floor on its own; the score is
therefore a clamped weighted sum, not a weighted average, and saturates at 1.0 when every
signal agrees. See the `WHY` block in `scoring.ts` for the calibration evidence.

Every match carries:

- `score_evidence` — the Assay method/version, stable `inputs_hash`, and five ordered
  component contributions.
- `reasons[]` — the weighted signals, each with `value`, `weight`, and `contribution`
  (`weight × value`) plus a plain-language description.
- `explanation` — a plain-language summary (e.g. _"Match due to: strong vector
  similarity, country match"_).

This is the load-bearing contract: **a reviewer can always see why a score is what it
is.** If you change the signal set or the preset weights, the explanation shape changes
with it — keep the scorer and its golden test in lockstep.

## The three TypeScript units

### 1. Publisher — `@amlfilter/publisher`

`frontend/packages/amlfilter-publisher`. A Node tool that turns each official list into a
self-contained watchlist, registers them in a `catalog.json`, and packs the whole set
into a signed, content-addressed **bundle** (the `latest` pointer + chunked manifest the
browser delta-syncs). It runs offline, ahead of time — typically in CI — and **never
ships a list inside the app**.

**The adapter interface.** Each list is a `WatchlistSource` (`src/sources/source.ts`):
`{ id, title, fetchRaw(): Promise<RawListBytes>, parse(raw, version): SourceLine[] }`.
`fetchRaw()` pulls the raw source bytes; `parse()` maps them deterministically (no
network) to a neutral `SourceLine[]`. Four adapters ship — `OFAC_SDN`, `EU_CONSOLIDATED`,
`UN_CONSOLIDATED`, `UK_OFSI` — and all four live endpoints are fixture-tested. (`UK_OFSI` is
a historical id: the adapter reads the FCDO UK Sanctions List, filtered to asset-freeze
designations, since OFSI's Consolidated List closed on 2026-06-03.) External
fetches use a 45-second abortable deadline, so a stalled sanctions provider fails closed
without leaving the publish job hanging. **All four `parse()` implementations are real
and fixture-tested** (`fixtures/sources/`).

The per-list pipeline:

1. **Fetch + parse** the source via the adapter.
2. **Canonicalize** each entity's `name_canonical` with the **same** `canonicalize()`
   the browser uses (imported from `@amlfilter/browser`), so words and spelling can be compared.
   Entity IDs are namespaced `"<source_list>:<rawId>"` (e.g. `OFAC_SDN:12345`) so they
   stay unique once lists are merged into one engine.
3. **Precompute name vectors** with transformers.js in Node (`createNodeEmbedder`, on
   `@huggingface/transformers`) — **no torch, no Python**. One 384-dim vector per entity
   name. `packVectors` packs them into a single little-endian Float32 buffer.
4. **Pack + sign the bundle.** The lists + a `catalog.json` are content-defined-chunked
   into a content-addressed manifest, and a `latest` `VersionPointer` over that manifest
   is Ed25519-signed (`signBytes` / `derivePublicKey`) — the signed pointer the browser
   delta-syncs and verifies fail-closed (see
   [Signed-list trust model](#signed-list-trust-model)).

An older command, `publish`, writes one list in a retired format. No workflow runs it, and the
app can't read what it makes. The
committed demo **bundle** is built by `build-demo-bundle` (`src/buildDemoBundle.ts`),
which writes the signed content-addressed bundle to `frontend/app/public/bundle/origin/`
— the tree the app actually loads at runtime. (`build-demo-bundle-v2` writes the
OFAC-bumped `demo-2` fixture the delta-sync e2e routes in, and
`build-listed-names-bundle` the real entries that the Customers and Review page e2e
types without their middle names, or finds on a database of the live version.)

### 2. Browser engine — `@amlfilter/browser`

`frontend/packages/amlfilter-browser`. The in-tab screening engine. It runs the whole
pipeline above against the signed bundle, with no backend in the request path.

The boot + screen flow:

1. **Sync + verify the signed bundle.** It fetches the signed `latest` pointer
   (`cache: "no-store"`) from the bundle base URL (default `/bundle/origin`), verifies its
   detached Ed25519 signature fail-closed (`@gainratio/browser`, against the pinned
   public key), then fetches the content-addressed `manifest/<hash>` and verifies it
   hashes to the signed `manifest_hash`. The signed pointer is the trust anchor:
   verify-before-parse, top to bottom.
2. **Delta-sync + content-verify the chunks.** It diffs the manifest's Gear-CDC chunk
   set against the durable browser store and fetches only the missing `chunk/<hash>`
   files, verifying each chunk hashes to its name and each reassembled file hashes to its
   `file_sha256`. Any signature or hash mismatch aborts the load — there is no fallback
   to unverified bytes. The resulting `SyncResult` (`version`, `manifestHash`,
   `chunksFetched`, `chunksReused`, `bytesFetched`) is exposed via
   `ScreeningEngine.syncStats()` and shown in words on `/screen` (the `sync` texts in
   `frontend/app/src/locales/en/screen.json`), while `/customers`
   provides an interactive **Check for updates** trigger (`checkForWatchlistUpdates()`)
   alongside the 30-minute background poller in `WorkstationGate`.
3. **Materialize + decode.** The verified bundle is materialized into `catalog.json` +
   per-list `{entities.jsonl, vectors.f32, meta.json}` files;
   `buildLoadedFromBundleFiles` (`engine/watchlist.ts`) reconstructs the Float32 vector
   rows (failing closed on any dim ≠ 384). AML's `VectorIndex` inserts each immutable
   list into a separate SQLite database (OPFS, in memory only if that is refused) through
   `@gainratio/browser/vector/sqlite`; vectors and namespaced exact token/phonetic
   postings share that database, while SQLite and sqlite-vector execute in a Worker.
   On the public `/screen` route (`pages/screenScope.ts`), a desktop eagerly awaits all
   four catalog databases before reporting Ready, while a phone or tablet starts with the
   OFAC database and offers a one-tap switch to all four lists. Once a search through all
   four has worked, that choice is saved for the whole app. Static Worker/WASM assets and
   vector rows are therefore local before a user types; search causes no network request.
4. **Embed** the query name in-tab through the `Embedder` seam (`engine/embedder.ts`;
   stubbable for tests via `createEmbedder`) — **once**, then reused across all lists.
5. **Retrieve + score + merge**: the `ScreeningEngine` unions sqlite-vector neighbours
   with exact token/Double-Metaphone candidates resolved from the same SQLite database,
   obtains the real cosine for every candidate, and runs the unchanged transparent
   scorer. The `MultiListScreeningEngine` (`engine/multiEngine.ts`) applies the per-list
   threshold (`perList[id] ?? query.threshold ?? default`), which never hides a name that
   holds every typed word, then concatenates and re-ranks the matches so a strong hit in
   *any* list surfaces.

The retrieval schema deliberately uses neither an FTS5 trigram table nor spellfix1.
The base SQLite build has FTS5 available, but the AML database does not create such an
index, and spellfix1 is not linked. Corpus experiments found those alternatives noisier,
larger, or semantically different from the accepted exact-token/Double-Metaphone path.
Most importantly, a shared phonetic key remains candidate evidence only: the measured
Assay policy, not the retrieval index, decides whether a candidate is a match. Each
match's `retrieved_via` records which channels reached it (`LexicalIndex.provenance`
re-reads the same capped keys split by namespace; SQLite's document-frequency cap is
per key, so the split partitions exactly the lexical union) — context for the reviewer,
never a score input.

**Durable, fail-closed bundle cache.** `@gainratio/browser` owns the Worker,
signed sync state machine, cross-tab lock, and OPFS SQLite content-addressed store
(`SqliteCacheStore`, `amlfilter-watchlists-v1-chunks`, separate from the customer DB).
When OPFS cannot open (for example in headless WebKit or private browsing), the Worker
falls back to an in-memory SQLite cache for that tab — never to IndexedDB. AML passes
its historical `aml-filter-signed-bundles-v1` / `entries` / slash-delimited `indexedDbLayout`
into shared sync and clear requests solely so legacy 0.2.x IndexedDB stores are migrated
once and removed on clear; `@gainratio/browser` never writes new bundle data to IndexedDB.
On every load the bytes — cached or freshly fetched — are
re-verified: chunks against their content hash
and the pointer against the pinned key. A tampered or version-mismatched entry is
rejected. If the pointer fetch fails, the sync falls back to the cached active version
(`readActive`) and re-verifies it fail-closed, so screening survives an unreachable bundle
origin with no network call. That is list caching, not an offline app: there is no service
worker, so the document and the JS bundle still have to load over the network before any
of this runs. ("Clear cached lists" in `/settings` drops the store.)

The public retrieval databases are **not** part of that durable cache. Their vector rows
and lexical/phonetic postings are derived from verified list bytes, one database per
immutable list. Each is a file in OPFS. A later visit uses it again if it was built from
exactly the same signed list, and builds a new one if not (`vectorIndex.ts`). If OPFS
can't open, the database is in memory. The private KYC SQLite/OPFS database is a third,
separate store with a different schema and lifecycle; customer data never enters the public
bundle cache or public retrieval indexes.

One tab at a time loads, reads or clears the cached lists: all three take the same Web Lock.
So a slower tab with an older list cannot be the last one to write. A tab that has to wait
gives up after 60 seconds without an answer and offers Retry. Clearing gives up after
30 seconds and says so.

Entry point: `EngineRuntime.bootstrap()` drives the boot stages and yields a
`ScreeningEngine`; `ScreeningEngine.screen({ name })` runs one screen and returns the
scored, explained matches.

The package's **`./engine` subpath** preserves its public verification imports by
re-exporting them from the `@gainratio/browser` npm dependency. AML owns only the
domain orchestration: two-phase catalog→selected-list scoping, bundle-file decoding,
screening, and user-facing error mapping. The standalone dependency owns the generic
Worker/sync/storage/crypto implementation, preventing a second copy from drifting.

### 3. Workstation app — `@amlfilter/workstation` + the React SPA

`frontend/packages/amlfilter-workstation` provides the local-first KYC store; `frontend/app`
is the React single-page app that drives it (entry `frontend/app/src/main.tsx`).

- **Local data, local DB.** KYC records live in **SQLite-WASM** (the official
  `@sqlite.org/sqlite-wasm` build) running inside a **Web Worker**, persisted to **OPFS**
  via the `opfs-sahpool` VFS (`src/db/sqlite.ts` — persistent, no COOP/COEP headers
  required). The customer's data never leaves the device.
- **Two stores, two trust models.** The reference lists come from the signed,
  fail-closed bundle-sync path (`@amlfilter/browser`), cached as content-addressed chunks
  behind the OPFS-first storage adapter; your KYC records live in the local
  SQLite-WASM/OPFS database. The reference
  data is verified-and-trusted; your data is yours.

#### Bidirectional rescan — the key behavior

`src/rescan.ts` (`RescanService`) keeps customers and the watchlist in sync **both
ways**:

- A **customer edit** → re-screen that one customer. `screenCustomer(customerId)` loads
  the customer and re-runs the pipeline for it.
- A **watchlist update**, or a **new rule for names** → `syncWatchlist(currentVersion)`
  re-screens everybody who has no proof of a check against these lists by today's rule.
  Each customer gets their proof as soon as their own matches are stored, so a check that
  is cut short goes on where it stopped. The version goes into the
  `last_synced_watchlist_version` setting once nobody is left.

So neither side drifts: edit a customer and only that customer is re-checked; publish a
new list and everyone is re-checked against it.

The proof is the stamp of the lists plus `NAME_RULE` (`src/proof.ts`). Whoever changes
which names match raises `NAME_RULE`, and the next start checks everybody again. An older
version of the app writes the stamp alone. That never counts as proof, so nobody it
checked stays green by the old rule.

The Customers page starts this check when it opens, and so does the Review page when a
customer is due. Opening Settings starts none; it says how many customers are due.

One check shows at most 20 undecided matches per customer (`SHORTLIST_SIZE`). Listed names
with every typed word come first. `matches_left_out` counts the matches there was no room
for, and the row says so. Matches a person has decided on don't take up room, so the next
check brings the next ones. A customer reads as clear only when none are left.

#### What a check may claim

Green means that one check found nothing, or that a reviewer dismissed everything it found.
It never means that somebody is on no list. The Customers page can even miss names that the
search page finds.

Only a check of **every list the website offers, with no copy out of date**, may be green.
`listCoverage.ts` in the app decides this in one place for the search page, the customer
rows, the review board and every exported file:

| The check | What the reader sees |
|---|---|
| searched every list, all up to date, and found nothing | green: "No match for …" with the day of the lists on the search page, "No matches" in a customer's row |
| left lists out | the lists that were and were not searched, and a button to search all |
| used a copy from two or more days ago (`OLD_LIST_AFTER_DAYS`) | the date of that copy, and a button to look for a newer one |
| had no list to search, because all are turned off | "No list was searched." |
| did not record its lists (older records) | "We don't know which lists this was checked against. Check again." |
| was made by an older rule for names, or never happened | "Not checked yet the way we compare names now." |
| found more than one check can show | "20 to review, then 38 more" |
| is still running | "Checking" |

Each check stamps the customer with the lists it went through and their versions
(`screened_list_version`), so the app can still tell later. The website fetches every
list once a day, weekends and holidays included. One missed run stays under the two-day
limit, so it does not turn every row yellow.

#### Review once, re-review on material change — the review workflow

A rescan should not force a reviewer to re-clear matches that haven't actually changed.
The workstation gates re-review on a **material fingerprint** (`fingerprint.ts`):
`materialFingerprint(profile, entity)` is an FNV-1a hash over a canonicalized
`{ profile: { name_canonical, country }, entity: { name_canonical, aliases, dob,
countries } }` — the customer's identity fields plus the matched entity's identity
fields. (It is for stability, not collision-resistance; it never gates trust — the
signed catalog does that.)

Every check of a customer, the first one and every later one, runs through one function
(`checkCustomer`, `check.ts`) and is stored by one database call (`storeCheck`,
`db/operations.ts`). For each match it says:

- **Unchanged** (fingerprint equal) → the match keeps its prior disposition and stays
  **suppressed** (no event, no re-review).
- **Materially changed** (fingerprint differs) → the match is flagged
  **`CHANGED`** while **keeping the prior disposition**, and a `CHANGED` event is
  appended. It then shows up under the review board's "Needs review" / "Changed only"
  views.
- **No longer found** (on a list that was searched) → a `SUPPRESSED` event is appended.
  If nobody had decided about the match, it is removed. If somebody had, the match and the
  decision stay, marked **`NOT_FOUND`**, and the review board says that the last check did
  not find it. No check deletes a decision. Earlier versions did, and an old version that
  is served again still does, but the history keeps the decision: when the next check
  finds the match again, the last decision is put back and the match flagged `CHANGED`
  (`withDroppedDecisions`).
- **Not searched** (the match is on a list this check left out, because it is turned off
  or the device loads fewer lists) → the match stays exactly as it was. A check speaks
  only for the lists it searched.

A check takes a moment, and a run over every customer takes minutes, so people go on
working meanwhile. `storeCheck` therefore compares before it writes, in the same
transaction: the customer's name, country and birth date, the strictness, and the last
stored check must still be what this check read when it began. If one of them has changed,
nothing is stored and the customer stays due. A new strictness is saved in one transaction
that makes every customer due (`saveScreeningSettings`), so a tab that is closed halfway
through the new check leaves nobody with a result from the old setting.

Every transition is written to the append-only-during-lifecycle **`match_events`** audit
trail (`appendEvent` is INSERT-only; explicit customer deletion removes that customer's
events, reviewer identity, and notes in the same transaction): event types
are `DETECTED`, `DISPOSITIONED`, `REOPENED`, `CHANGED`, `SUPPRESSED`. The review board's
per-match **History drawer** reads this trail; `/settings` configures sensitivity,
per-list thresholds, list selection, and your name (persisted in the SQLite
`settings` table).

## Signed-list trust model

The lists are distributed as a single **signed, content-addressed bundle** of plain
static files — host them on any server or CDN, no application backend required. The
directory layout:

```
bundle/origin/
  latest                        # the signed VersionPointer (JSON) — the trust anchor
  manifest/<manifest_hash>      # the content-addressed IndexManifest, named by its own sha256
  chunk/<chunk_hash>            # one file per content-defined chunk, named by its plaintext sha256
```

On open, the browser fetches and verifies the signed **`latest`** pointer first
(`cache: "no-store"`), then fetches the `manifest/<hash>` it names and checks the bytes
hash to that `manifest_hash`. It delta-syncs only the missing `chunk/<hash>` files,
verifying each chunk against its content hash and each reassembled file against its
`file_sha256`. The pointer's detached Ed25519 signature is checked against a public key
pinned in the app and served **same-origin** from `frontend/app/public/public.key` (never
from the untrusted list origin). Any verification failure aborts the load — and the same
check runs over durably cached bytes, so a poisoned cache entry is never trusted. The
bundle then materializes into `catalog.json` + the per-list files the engine reads.

The signing **private** key never lives in the repo or the app — it is held only in CI
(the `WATCHLIST_SIGNING_KEY` secret). The committed demo bundle is signed with a demo key
that anyone can read in this repository. Only the local servers (`dev` and `preview`) trust
it. The live app has the real key, so it refuses a list signed with the demo key.

The exact wire format (the signed `VersionPointer`, the content-addressed `IndexManifest`
+ `FileEntry`/`ChunkRef`, the per-list materialized files, the base64/Float32 vector
buffer layout) is specified in **[`WATCHLIST_FORMAT.md`](WATCHLIST_FORMAT.md)** — that
document is the single source of truth for the artifact and this one does not restate it.

## Score receipts

The signed-list trust model covers the engine's *input*. Score receipts extend the same
discipline to its *output*: every scored match carries a signed record a reviewer can
verify locally, with no server asked — proof that **this exact score was produced and not
altered afterwards**. An explainable score (the `reasons[]` contract above) tells you *why* the
number is what it is; the receipt tells you the number on screen is still the number the
engine computed.

**The seal path.** When the screening engine scores a match, it seals it on the spot:
the engine hands each scored match to a sealer built by `createMatchReceiptSealer`
(`engine/matchReceipts.ts`), which signs with a **per-install Ed25519 key**
(`engine/installKey.ts` — generated on first use, stored as one `install_key` row in
a small SQLite database on OPFS, opened through the `@gainratio/browser/sql` seam in
`engine/installKeyStore.ts`). Receipts use the `@gainratio/avow` format — RFC-8785 canonical JSON
signed with Ed25519 (`engine/scoreReceipt.ts`).

**The sealed subject.** The receipt seals `{ score, tier, engine version, watchlist
version, identity inputs hash, assay }`. The Assay evidence contains method
`additive@amlfilter.additive.v2`, a separate stable scoring-input hash, and the ordered
five component contributions. Verification rejects even a correctly signed receipt if
that evidence is malformed, reordered, uses another policy, or disagrees with `score`.

**Bounds are validated at both ends — reject, never clamp.** The scorer clamps its
output to `[0, 1]`, so an out-of-range score reaching the sealer is a bug or hostile
data — and a clamped signature would attest a number the engine never produced. Sealing
therefore **throws** on any out-of-range score rather than clamping it. Verification
independently re-checks the same range, plus that the inputs hash uses the `sha256`
scheme — so even a validly-signed out-of-range receipt reads "Score altered".

**The six states of the check.** The badge beside each score says exactly one of:

| State | It reads | When |
| --- | --- | --- |
| pending | "Checking score proof…" | receipt present, trust key still loading |
| checking | "Checking score proof…" | key loaded, signature check in flight |
| verified | "Score unaltered" (✓) | signature and every subject check pass |
| invalid | "Score altered — don't rely on it" (✕) | payload, signature, or subject check fails |
| wrong-key | "Score proof from another device" (⚠) | valid signature, but not this install's key |
| unavailable | "Score proof can't be checked here" (?) | browser storage blocked / trust key can't load |

A match with a receipt **never appears without a badge**: there is no state in which a
signed score is shown and its check is silently left out.

**Fail-closed on trust, additive on availability.** The receipt panel is never rendered
without a ready trust anchor: while the key resolves the state is pending (the
fail-closed default), and blocked storage lands on unavailable — a receipt is never
judged against a stale or absent key. At the same time, receipts are **additive
provenance**: screening never goes dark because provenance is unavailable. Matches still
score, render, and can be reviewed; only the badge reports that the receipt could not be
checked.

**Where the key lives, and the move out of `localStorage`.** SQLite is the only store
for app data: the seed is never written to `localStorage` or IndexedDB, and
`app/src/storagePolicy.test.ts` fails the build if shipped source writes to either.
Releases before this one kept the seed in `localStorage`. The first boot after the
upgrade migrates it in a fixed order: (1) copy the old seed into SQLite in one
transaction (a row already there wins), (2) read the row back and check its public key
equals the old seed's, (3) only then delete the `localStorage` entry. A crash anywhere
leaves the old entry in place, so the next boot repeats the same steps; re-running
after it finished changes nothing. If SQLite already holds a *different* key, the old
entry is kept and a metadata-only `migration_conflict` warning is logged, because it may
be the only copy of a key that signed past receipts. The public key never changes during
the migration, so every receipt signed before it still verifies.

**When OPFS is refused.** The seam opens SQLite in memory instead and reports it. The
key then lives only for the tab: `/screen` and `/settings` say so in plain words, and the
old `localStorage` entry (if any) is not deleted, since it is still the only durable
copy. There is no IndexedDB fallback. If another tab is holding the key database, the
key is reported unavailable rather than a second key being invented.

**Export, import and reset (`/settings` → Receipt signing key).**

- **Export** writes the key to a standard [age](https://age-encryption.org/v1) file
  encrypted under a passphrase you choose (12+ characters, typed twice): scrypt at work
  factor 17 (128 MiB) in a short-lived Web Worker, so the tab never freezes. The
  encrypted payload is `{ format, version: 2, public_key_hex, seed_hex }`; `age -d`
  opens it without this app. Encryption goes through `@gainratio/browser/seal`, and
  `engine/installKeySeal.ts` is the only file that imports it.
- **Import** decrypts such a file and replaces this browser's key. Files from earlier
  releases (version 1: PBKDF2-SHA-256, 600,000 iterations, AES-256-GCM JSON) still
  import, read-only. A wrong passphrase, an edited file, an unknown version or a key
  that doesn't match its public key is rejected and nothing changes. A device that runs
  out of memory, or a decryption chunk that fails to load, is reported as that, not as
  a wrong passphrase.
- **Reset** deletes the key (and any leftover `localStorage` copy) behind a warning:
  receipts signed before the reset can then only be verified with the public key you
  exported or wrote down. Every tab is told (BroadcastChannel); receipts already on
  screen re-check and read "Score proof from another device", and the next screen signs
  with the new key.

**Corrupt-seed quarantine.** If an old `localStorage` seed is found corrupted, the
engine does not silently destroy the evidence: only a SHA-256 digest, length, and
timestamp go into the `install_key_quarantine` table (the arbitrary value is never
copied), a fresh key is generated, and the returned key flags the reset
(`resetFromCorruptSeed`). All key work runs under one origin-scoped Web Lock, so
concurrent tabs cannot mint divergent keys. Receipts sealed before the reset now verify
against a key this install no longer holds, so they read "Score proof from another
device", which is the honest answer.

**Availability when provenance cannot load.** Receipt sealing is additive: a blocked,
quota-failing, or temporarily unavailable storage/crypto provider returns the original
matches without receipts and emits a metadata-only warning. Engine invariants such as
an out-of-range score still throw; availability fallback never hides a bad score.

**The custody caveat.** The signing key lives in ordinary browser storage (the origin's
SQLite file on OPFS); same-origin script can read it. A receipt is
therefore **tamper-evident provenance** — "this exact score was produced and not altered
afterwards" — **not** proof the machine was uncompromised at signing time, and **not** a
hardware-backed key. Treat it as an integrity seal on the score's journey from engine to
screen, not as an attestation of the environment.

**i18n and the panel labels.** Every app-rendered string, including the words on the
badge, goes through i18next like the rest of the app. The expanded receipt panel is
rendered by `@gainratio/receipt-ui` 0.3.0. The app does not yet pass that library's
injectable labels, so "Algorithm", "Signer key", … remain English. (A comment in
`DossierCard.tsx` points here.)

## Local data model (SQLite-WASM)

The schema lives in `frontend/packages/amlfilter-workstation/src/db/schema.ts`
(`SCHEMA_VERSION = 6`; migrations are an ordered ledger applied by `migrate()`; v5 adds
`screened_at` and `screened_list_version` to `customers`; v6 adds `matches_left_out` to
`customers` and `named_as`, the listed name that holds every typed word, to `kyc_matches`). The
tables that hold the workstation's state:

- **`customers`** — a KYC customer.
  - `customer_id` (PK), `customer_reference` (NOT NULL, UNIQUE), `name` (NOT NULL),
    `country`, `onboarding_status` (NOT NULL, default `'DRAFT'`), `kyc_risk_rating`,
    `id_documents` (JSON text, NOT NULL, default `'[]'`), `onboarded_by` (NOT NULL,
    default `'local'`), `created_at`, `updated_at`.
- **`kyc_matches`** — a match between a customer and a watchlist entity.
  - `match_id` (PK), `customer_id` (FK → `customers`, `ON DELETE CASCADE`),
    `ofac_entity_id`, `match_score` (REAL), `match_tier`, `list_version`,
    `sanctioned_name`, `source_list`, `reasons` (JSON text), `explanation`,
    `detected_at`, `resolution_status` (NOT NULL, default `'PENDING'`), `resolved_at`,
    `reviewer_id`, `review_notes`.
  - **v2 columns**: `material_fingerprint` (the re-review fingerprint above) and
    `review_state` (NOT NULL, default `'CURRENT'`; `'CHANGED'` on a material change;
    `'NOT_FOUND'` when the last check of that list did not find a match somebody decided about).
  - `UNIQUE (customer_id, ofac_entity_id)` so a customer/entity pair has one match row.
  - Index `idx_kyc_matches_review` on `(resolution_status, match_tier)` for the review
    board.
- **`match_events`** (v2) — the **append-only audit trail**. `event_id` (PK),
  `match_id` (nullable — null for a `SUPPRESSED` event), `customer_id` (NOT NULL),
  `ofac_entity_id` (NOT NULL), `event_type` (NOT NULL), `from_status`, `to_status`,
  `reviewer_id`, `notes`, `at` (NOT NULL). Indexed on `(match_id)` and
  `(customer_id, ofac_entity_id)`. Lifecycle writes use `appendEvent` only; explicit
  customer deletion removes the customer's ledger atomically with the customer row.
  Two v4 triggers make "append-only" a property of the database rather than of the
  code: `match_events_no_update` refuses every `UPDATE`, and `match_events_no_delete`
  refuses a `DELETE` whose `customer_id` still exists in `customers`. The second is
  why `deleteCustomer` deletes the customer *before* its events — that order is the
  only sequence the trigger permits. `PRAGMA recursive_triggers` is set and verified
  in `migrate()`, because `INSERT OR REPLACE` otherwise skips the delete trigger and
  would swap a forged row in under an existing `event_id`. This does
  **not** make the trail tamper-evident: there is no hash chain, and somebody with access
  to the browser can drop the triggers (see the [security summary](#security-summary)).
- **`settings`** — `key` (PK), `value` (NOT NULL). Holds
  `last_synced_watchlist_version` (the rescan version pointer above), the screening
  sensitivity / per-list overrides, the enabled-watchlist selection, and your name.

The production OPFS connection enables SQLite `secure_delete`, truncates a legacy WAL,
and requires rollback-journal `DELETE` mode before opening the schema. That overwrites
deleted SQLite cells and prevents a reusable WAL from retaining committed customer
pages. It does not promise forensic erasure from browser/OS storage, snapshots, or
backups; clearing origin site data is the device-level privacy boundary.

## Match tiers (review triage)

`src/tiering.ts` buckets each match's **final score** into a review tier. This layers
**on top of** the scoring contract and **never changes the score, reasons, or
explanation** — it only triages:

- **STRONG** — score ≥ `0.8` (`STRONG_TIER_FLOOR`).
- **POSSIBLE** — score ≥ the active preset threshold, or a listed name holds every typed
  word, whatever it scores (`src/tier_match.ts`).
- **WEAK** — below that.

Boundaries are inclusive on the lower edge of each tier. The TS implementation is the
**source of truth**, parity-locked by a **frozen committed golden** snapshot
(`tiering.parity.test.ts`) so any unintended drift in a tier boundary fails CI.

## Search-layer strictness (`/screen` presentation)

`app/src/pages/strictness.ts` owns the Lenient / Balanced / Strict buttons on the search
page. They sit **on top of** the scoring contract: they never change a score, they only
decide which matches the page shows.

| level | lowest score | lowest `name_sequence` | shown as a card |
| --- | --- | --- | --- |
| lenient | 0.30 | — | every match |
| balanced | 0.30 | 0.35 | from 0.40 up (`BALANCED_LOW_CONFIDENCE_LINE`) |
| strict | 0.40 | 0.50 | every match that is left |

- **Spelling.** A match whose `name_sequence` is too low is left out, unless one whole word
  is the same as in one of its published names (`bank`, for example). The model finds any
  two short names a little alike, so without this rule strangers would fill the page.
- **The line on Balanced.** Scores from 0.30 to 0.40 are mostly noise too. Such a match goes
  under a closed line such as "4 low-confidence candidates (below Balanced threshold)" if one
  whole word is the same, and is left out if not.
- **What the page says then.** If Balanced finds only matches under that line, the answer is
  not green. It says "No close match for …" and "Choose “Lenient” to see them." Strict is
  never green when it finds nothing: it says that it hides weaker matches.

Lenient shows everything the engine returned.

## Parity / correctness

Both the **Assay-backed scoring** output (score, evidence, reasons, and each reason's
plain-language description)
and the **tiering** classification are locked by committed golden-JSON parity tests —
**frozen regression snapshots**. There is no Python side anymore: the TypeScript
adapter contract is the source of truth, and the goldens are TS-emitted snapshots (the old
Python golden generators were deleted in the v3 pivot). The fixtures:

- `frontend/packages/amlfilter-browser/src/engine/__fixtures__/scoring/golden.json`
- `frontend/packages/amlfilter-workstation/src/__fixtures__/tiering/golden.json`

A change to the scorer or the tier boundaries that isn't reflected in the golden fails
the parity test — that's the regression guard that keeps the explainable contract
stable.

## Invariants (load-bearing rules)

- **Explainability is non-negotiable.** Every match says why it was found.
  Don't add a scoring path that returns a bare number.
- **Watchlist bytes are trusted only after verification.** The repository commits a
  small fictional signed demo bundle; production builds replace it with freshly
  published official-source data. Fetched and cached bytes cross the trust boundary
  only after the signature and every content hash verify.
- **Same embedder, query and corpus.** The publisher (Node) and the browser (tab) must
  use the **same** model, or the vectors can't be compared, and the **same**
  `canonicalize()`, or the words and the spelling can't be.
- **Fail closed on trust.** A list is loaded only after the catalog and the list's
  Ed25519 signatures verify against the pinned, same-origin public key — over fetched
  *and* cached bytes. Any signature or SHA-256 mismatch aborts the load — never a silent
  fallback to an unverified list.
- **The audit trail is append-only during the customer's lifecycle.** `match_events`
  lifecycle writes are INSERT-only; dispositions and
  re-review transitions are recorded, never rewritten. SQLite triggers enforce this, so
  it binds any code path rather than only the ones written so far — but it is not
  tamper-evidence: the file is local, there is no hash chain, and an operator with direct
  SQLite access can drop the triggers. See [Security summary](#security-summary).
- **Your data stays local.** KYC records live only in the in-tab SQLite-WASM/OPFS
  database; nothing is sent to a server.

## Package map

AML-Filter is four small, separately tested pieces. There is no backend in the path.

| Package | Responsibility |
| --- | --- |
| `@amlfilter/publisher` | Converts public source lists into signed, content-addressed static bundles. |
| `@amlfilter/browser` | Verifies bundles, embeds the query, retrieves candidates, and composes the Assay scorer. |
| `@amlfilter/workstation` | Owns customer records, review state, rescans, and the SQLite audit ledger. |
| React app | Composes the three into the Screen, Customers, Review, and Settings pages. |

```text
aml-filter/
├── frontend/                  pnpm workspace
│   ├── app/                   React + Vite browser app
│   └── packages/
│       ├── amlfilter-browser/ verification, retrieval, scoring
│       ├── amlfilter-publisher/ source adapters and signed bundles
│       └── amlfilter-workstation/ SQLite KYC workflow
├── eval/                      independent Python evaluation harness
└── docs/                      architecture and operating guides
```

## Retrieval and scoring in one paragraph

Publisher adapters support the U.S. Treasury OFAC SDN list, the EU Consolidated list, the
UN Consolidated list, and the UK Sanctions List (FCDO; asset-freeze designations only —
OFSI's old Consolidated List closed on 2026-06-03). Candidate retrieval unions two
bounded paths in one Worker-owned database: MiniLM nearest neighbours through
sqlite-vector, plus exact canonical-token and Double-Metaphone postings through SQLite.
TypeScript creates the lookup keys and applies the transparent final policy;
`@gainratio/assay` combines vector similarity, sequence similarity, alias, date-of-birth,
and country evidence. Phonetics can widen the candidate set but cannot by itself declare
a match. Each result records `retrieved_via` (which channels reached it); the "Why this
score?" panel shows it as "Found by: …", and it is never a score term. Each result
includes ordered contributions and a stable input hash, and the signed score receipt
seals that evidence. Frozen golden fixtures lock score and tier behaviour; the recall
gate measures retrieval against the real OFAC corpus and fails below its published
floors ([RECALL.md](RECALL.md)).

## Security summary

- **Verified:** the signed `latest` pointer (with a sequence number that may only go up),
  the content-addressed manifest, and every chunk are checked with Ed25519 + SHA-256
  against the one public key pinned in the app build
  ([`frontend/app/public/public.key`](../frontend/app/public/public.key)), never a key
  carried inside the bundle. The same check re-runs over bytes read back from the
  browser's cache. The 23 MB model is checked against pinned SHA-256 digests at build time.
- **Refuses rather than warns:** a bad signature, hash mismatch, older-than-seen list
  (rollback), or incomplete update never becomes an active list, and the app shows an
  error instead of an empty result. A rollback is explained before the app lets you clear
  the cache; it never clears on its own.
- **Not protected:** a compromised device or browser, a malicious browser extension, or
  someone with access to your browser profile. The review ledger is append-only by
  database triggers, but it is a local file with no hash chain, not tamper-evidence.
  Whether a match is legally a match is always the reviewer's call.
- **Customer data stays local:** customer records and review history live in
  SQLite-WASM on the browser's Origin Private File System.
- **Spreadsheet boundaries:** imports are validated and bounded; exports escape
  spreadsheet formulas.
- **Score receipts** seal Assay method `amlfilter.additive.v2`, ordered component
  contributions, and input fingerprints, not customer text.
- **Deletion is explicit:** deleting a customer removes that customer's matches and
  review history in the same SQLite transaction.
- **One network destination:** the hosted site's Content-Security-Policy sets
  `connect-src 'self'` ([`frontend/app/public/_headers`](../frontend/app/public/_headers)).
- **Verify a release:** `curl -fsSL https://aml-filter.com/build.json` names the exact
  deployed commit; `pnpm --filter aml-filter-app bundle:live` mirrors the live signed
  lists and verifies the pointer, manifest, and every chunk against the pinned key.

Report a vulnerability through [SECURITY.md](../SECURITY.md).

## What the release gate proves

| Claim | Backed by |
| --- | --- |
| Tampered, unsigned, or rolled-back lists are refused | `pnpm test:e2e:bundle` (real Chromium, incl. `rollback-recovery.spec.ts`) and the `@amlfilter/browser` unit suites |
| The committed demo bundle verifies against the committed key in a real tab | `pnpm test:e2e:c1` and `pnpm test:e2e:kyc` against the minified production build |
| Retrieval recall stays above published floors on the real OFAC corpus | `pnpm --filter @amlfilter/publisher run gate:recall` ([RECALL.md](RECALL.md)) |
| Score and tier behaviour do not drift | frozen golden fixtures (`amlfilter-browser/src/engine/__fixtures__/scoring/golden.json`, `amlfilter-workstation/src/__fixtures__/tiering/golden.json`) |
| The receipt signs, verifies, and rejects tampering in Chromium, Firefox, and WebKit | `pnpm test:e2e:receipt` |
| A phone tab survives the model and lists | `pnpm test:e2e:mobile:ci` (iPhone-shaped WebKit, Android Chromium) |

`pnpm gate` runs strict type checks, lint, unit and coverage suites, production builds,
the recall and evaluation gates, translation checks, signed-bundle contracts, and seven
real-browser runs: receipt, search, customers, signed lists, phones, memory, and the browser
matrix.

It does **not** prove behaviour on a physical iPhone (checked by hand), that the lists
are complete or legally sufficient for your obligations, or that a match or non-match
is correct. It proves the software does what it says with the lists it was given.

## Further reading

- [`WATCHLIST_FORMAT.md`](WATCHLIST_FORMAT.md) — the exact signed catalog + per-list
  wire contract (the single source of truth for the published artifacts).
- [`MEMORY-ARCHITECTURE.md`](MEMORY-ARCHITECTURE.md) — how the app fits into a phone's memory.
- [`../NOTICE`](../NOTICE) — OFAC attribution and the not-a-compliance-product
  disclaimer.
