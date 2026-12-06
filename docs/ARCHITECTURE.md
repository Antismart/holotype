# Architecture

Holotype is one Next.js application with one server-side pipeline. A pasted mint goes in; a
hashed, anchored, stored record comes out. Everything else in the repository — the record page,
the diff, the verify page, the citations — reads records that pipeline wrote.

Three constraints shape every decision below:

1. **The CoinGecko API key stays on the server.** No key in a client component, no
   `NEXT_PUBLIC_` key, no key in a query string.
2. **The same inputs must hash to the same bytes.** Normalisation is pure and deterministic, or
   the product's central claim stops working.
3. **A missing number is `null`, never a default.** Every value traces to a named source call.

## Status as of 2 December 2026

Stated plainly, because the rest of this document describes the design rather than a demonstrated
build. Day 2 of a plan that ends on 13 December.

| Area                                                                                            | State              |
| ----------------------------------------------------------------------------------------------- | ------------------ |
| `src/lib/record/**` — types, schema, canonicalisation, id, normaliser, caveats, diff, citations | Landed             |
| `src/lib/coingecko/**` — client, endpoint specs, fixture source, `day-02` and `day-11` fixtures | Landed             |
| `src/lib/solana/**` — address, memo, mint reader, anchorer, anchor verification, explorer       | Landed, with tests |
| `src/lib/config/**`, `src/lib/store/**`, `src/lib/capture/**`                                   | Landed             |
| `src/app/**` — pages, route handlers, components                                                | Landed             |
| zkFetch proof of origin, SAS attestation                                                        | Not built          |

`tsc --noEmit` is clean and the test suite passes. Modules are landing hour by hour on day 2,
so run `npm run verify` rather than trusting a count written here.

What "landed" does not mean, and these matter before quoting this document:

- The default data source is `live` — the CoinGecko API. `fixture` serves checked-in synthetic
  data and must be opted into explicitly; starting with no API key fails with an error naming both
  options rather than falling back. A
  clone with no `.env.local` runs on fixtures by design, and `capture.dataSource` says so in
  every record it produces.
- **Live CoinGecko calls against the Pro API are unverified from this codebase.** The client
  exists and its endpoint specs are tested, but latency across the eight calls, response shapes
  for very new tokens and the real credit cost per capture have not been measured.
- **No anchor transaction has been broadcast.** `HOLOTYPE_ANCHOR_MODE` defaults to `none`, which
  produces a well-formed `Anchor` with `mode: 'none'` and no signature.
- **SAS attestation and the zkFetch/zkTLS proof are not built.** Neither appears anywhere in
  `src/`. Both are planned, neither is proven. See `docs/VERIFICATION.md`.
- The plan-tier annotations in `src/lib/coingecko/endpoints.ts` are the module's own hints and are
  marked unverified there. The discovery report called the holder, trade and liquidity-event
  endpoints "Analyst+"; the module annotates several of them `enterprise`. Nobody has confirmed
  which is right against the current CoinGecko plan page, and a 401 or 403 on those calls is the
  likeliest first surprise of a live run.

## The capture pipeline, step by step

`captureToken()` in `src/lib/capture/capture.ts` runs these seven steps in this order. The order
is the product.

| #   | Step         | Does                                                                                                               | Fails by                                                                                                |
| --- | ------------ | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| 1   | Validate     | `isValidSolanaAddress()` checks the mint is 32 base58 bytes                                                        | `CaptureError('invalid-mint')`, before a single API credit is spent                                     |
| 2   | Fetch        | `fetchTokenBundle(mint)` issues ~8 CoinGecko calls; `readMint(mint)` does 1 Solana RPC read. Both run concurrently | A single endpoint failing is recorded, not fatal. Total failure raises `CaptureError('source-failure')` |
| 3   | Normalise    | `normalise()` maps raw responses to a `TokenRecord`; `computeCaveats()` adds observations                          | Nothing. It is pure and does no I/O. Unfetched fields stay `null`                                       |
| 4   | Canonicalise | `canonicalize(record)` produces the RFC 8785 byte string                                                           | Throws on `NaN`, infinities, `bigint` or a cycle rather than coercing                                   |
| 5   | Hash         | `sha256Hex(canonical)` gives the lowercase hex digest                                                              | Nothing. The record is frozen from here on                                                              |
| 6   | Anchor       | `anchor(hash)` sends an SPL Memo transaction carrying `holotype:v1:<hash>`                                         | Never throws. An RPC failure comes back as an `Anchor` with `error` set                                 |
| 7   | Store        | `store.put(stored)` writes the whole `StoredRecord`                                                                | `CaptureError('store-failure')` — the record existed but was not kept                                   |

Two details worth stating because they are easy to get wrong later:

- `recordId` and `capturedAt` are assigned at step 1 and are **inside** the hashed record. The
  hash, byte count and anchor sit **outside** it, in `StoredRecord`, because they are learned
  after hashing and must not change the value they commit to.
- Step 6 happening after step 5 is not an implementation detail. The chain commits to a hash it
  cannot influence.

The eight CoinGecko calls, keyed as `TokenBundle` names them: `tokenData`, `tokenInfo`,
`topPools`, `topHolders`, `holdersChart`, `trades`, `liquidityEvents`, `coinData`. The last is
`status: 'skipped'` when the token has no CoinGecko id. Each one's outcome lands in
`record.capture.sources` as a `SourceCall`, success or not.

## Data flow

```
 ┌─────────────────────────────────────────────────────────────────────────────┐
 │ BROWSER   src/app/page.tsx         paste a mint        no API key ever here │
 │                                                                             │
 │       POST /api/captures { mint } ─────────────┐                            │
 └────────────────────────────────────────────────┼────────────────────────────┘
                                                  v
 ┌─────────────────────────────────────────────────────────────────────────────┐
 │ SERVER    captureToken()           src/lib/capture/capture.ts               │
 │                                                                             │
 │  1 validate      isValidSolanaAddress()      src/lib/solana/address.ts      │
 │        │           invalid -> 400, no credits spent                         │
 │        v                                                                    │
 │  2 fetch         fetchTokenBundle(mint)      src/lib/coingecko/client.ts    │
 │        │           ~8 CoinGecko calls, bounded concurrency, per-call status  │
 │        │         readMint(mint)              src/lib/solana/mint-reader.ts  │
 │        │           1 RPC getAccountInfo, 82-byte mint layout parsed here    │
 │        v                                                                    │
 │  3 normalise     normalise(input)            src/lib/record/normalise.ts    │
 │        │           pure; unfetched field -> null + reason in capture.sources │
 │        │         computeCaveats(record)      src/lib/record/caveats.ts      │
 │        v                                                                    │
 │  4 canonicalise  canonicalize(record)        src/lib/record/canonical.ts    │
 │        │           RFC 8785 JCS -> exactly one byte string                   │
 │        v                                                                    │
 │  5 hash          sha256Hex(canonical)        src/lib/record/canonical.ts    │
 │        │           record frozen; hash lives outside it in StoredRecord      │
 │        v                                                                    │
 │  6 anchor        anchorer.anchor(hash)       src/lib/solana/anchor.ts       │
 │        │           SPL Memo tx "holotype:v1:<hash>"; errors recorded, not    │
 │        │           thrown; mode 'none' broadcasts nothing and says so        │
 │        v                                                                    │
 │  7 store         store.put(stored)           src/lib/store/**              │
 │                    whole StoredRecord: jsonb column, JSON file, or memory    │
 └────────────────────────────────┬────────────────────────────────────────────┘
                                  │  reads
       ┌──────────────────────────┼────────────────────┬────────────────────────┐
       v                          v                    v                        v
 ┌─────────────────┐  ┌─────────────────────┐  ┌───────────────┐  ┌────────────────────┐
 │ /records/[id]   │  │ /records/[id]/raw   │  │ /compare      │  │ /verify            │
 │ data, caveats,  │  │ the exact canonical │  │ diffRecords() │  │ rehash JSON in the │
 │ sources, anchor,│  │ bytes that were     │  │ field table + │  │ browser, then ask  │
 │ citations       │  │ hashed, plus the    │  │ observation   │  │ the server to read │
 │                 │  │ x-holotype-hash hdr │  │ sentences     │  │ the Solana memo    │
 └─────────────────┘  └─────────────────────┘  └───────────────┘  └────────────────────┘
```

## Module map

Each module owns one job and one directory. The boundary column is the part that gets enforced in
review: it is what the module must **not** do.

| Module              | Responsibility                                                                                                                                                  | Boundary                                                                                                                                            |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/record`    | The schema (`TokenRecord`, `StoredRecord`), zod validation, RFC 8785 canonicalisation, SHA-256, catalogue numbers, normalisation, caveat rules, diff, citations | No network, no disk, no clock, no randomness inside normalisation. It does not know what CoinGecko or Solana are; it takes already-fetched bundles  |
| `src/lib/coingecko` | Typed client over the Pro API, eight endpoint calls, retry on 429/5xx with injectable `sleep`, key redaction, fixture source                                    | Never shapes a record. Returns `EndpointResult<T>` with the raw `data` and the call's outcome. Never throws because one endpoint failed             |
| `src/lib/solana`    | Address validation, 82-byte mint-account parsing, memo payload build/parse, memo anchoring, anchor verification, explorer URLs                                  | Never fetches market data, never decides what goes in a record. `MemoAnchorer` never throws on RPC failure; it returns an `Anchor` with `error` set |
| `src/lib/capture`   | Orchestration only: the seven steps above, in order, with injectable collaborators                                                                              | No HTTP parsing, no SQL, no normalisation logic of its own. A single endpoint error is not a capture failure                                        |
| `src/lib/store`     | Append-only persistence in memory, files or Postgres                                                                                                            | No `update`, no `delete`. It does not reshape a record on the way in or out                                                                         |
| `src/lib/config`    | Reads and validates the environment once; fails loudly on impossible combinations                                                                               | Holds no secrets of its own, exposes no key to anything client-side                                                                                 |
| `src/app`           | Pages and route handlers; one hand-written stylesheet                                                                                                           | No business logic, no direct CoinGecko or RPC calls, no API key, no new dependency                                                                  |

Ownership of these paths is set in the module contract. Nobody edits another module's directory.

## Component choices

From the discovery report, with the built state noted where it differs.

| Layer                 | Choice                                                      | Why                                                                                                |
| --------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Front end             | Next.js 16 App Router, server components                    | One codebase for pages and API routes                                                              |
| Capture worker        | Node route handler                                          | Keeps the CoinGecko key server-side; retries per endpoint                                          |
| CoinGecko integration | Typed client over the Pro API base URL                      | Onchain endpoints for holders, trades and liquidity events; the plan tier each needs is unverified |
| Normaliser            | Pure functions: raw responses to record schema v1           | Deterministic output, so hashes are reproducible                                                   |
| Caveat rules          | Declarative list of threshold and message                   | Observations, never verdicts                                                                       |
| Canonical form        | Sorted-key JSON (RFC 8785), SHA-256                         | Anyone can recompute the hash                                                                      |
| Storage               | Postgres index columns plus the record as `jsonb`           | Queryable without reshaping the hashed bytes                                                       |
| Solana anchoring      | SPL Memo transaction carrying `holotype:v1:<hash>`          | Ships first and needs no custom program                                                            |
| Solana reads          | RPC `getAccountInfo` on the mint                            | Mint authority, freeze authority, supply                                                           |
| Verify page           | Wallet-free page: record JSON plus transaction by signature | Works without our API if the JSON is mirrored                                                      |
| Stretch               | Reclaim zkFetch proof for one or two endpoints              | Proves origin, not just integrity — **unbuilt and untested**                                       |

Three deviations from the report, deliberate:

1. **No object storage, and raw responses are not retained.** The report proposed Postgres for the
   index plus object storage for raw and normalised JSON. The MVP stores the normalised record
   only. What survives of each upstream call is its `SourceCall` metadata: key, endpoint with the
   API key stripped, status, HTTP status, error, fetch time, duration. Keeping raw bodies would
   improve auditability and would also be the bulk redistribution the licence question is
   unresolved about, so it is out of the MVP.
2. **No job queue.** The report described a small queue. `captureToken()` is a plain async
   function awaited by the route handler. A capture is one request; a queue would be machinery
   with nothing to carry.
3. **SAS attestation is not implemented.** The memo ships; the typed, queryable attestation does
   not. It is second on the cut list.

## Storage

The record is stored whole, exactly as it was hashed, and the columns beside it are projections.

```sql
CREATE TABLE IF NOT EXISTS holotype_records (
  record_id        text PRIMARY KEY,
  mint             text NOT NULL,
  captured_at      timestamptz NOT NULL,
  hash             text NOT NULL,
  anchor_mode      text,
  anchor_signature text,
  payload          jsonb NOT NULL
);
```

Why that way round, rather than normalised tables for pools, holders and trades:

1. The hash commits to exact JSON. Any reshaping on the way in or out risks serving something
   that no longer hashes to the value anchored on Solana.
2. Reassembling a record from six tables makes the canonical bytes a function of the query plan.
   That is the one thing this product cannot afford.
3. The columns exist because `listByMint` and `listRecent` need to sort and filter. They are
   derived from `payload` and are never the source of truth. If a column and the payload ever
   disagree, the payload is right.
4. `jsonb` keeps the record queryable anyway, for ad-hoc work that is not on a serving path.

Reads go through `parseStoredRecord()`, so a payload that no longer matches the schema fails at
the boundary instead of reaching a page.

Three stores implement the same `RecordStore` interface:

| `HOLOTYPE_STORE` | Where                                                                                             | Use                                                        |
| ---------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `file` (default) | One JSON file per record under `.holotype/records`, written to a temp file and renamed into place | Local demos; records captured days apart survive a restart |
| `memory`         | In process                                                                                        | Tests                                                      |
| `postgres`       | The table above, created on first use                                                             | Deployment                                                 |

The store is append-only: no `update`, no `delete`. A capture is a statement about a moment.
Re-capturing a token produces a new record with its own catalogue number, which is what makes a
diff possible.

## What we deliberately did not build

| Not built                                               | Why                                                                                                        |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Scores, ratings or risk grades of our own               | We pass CoinGecko's GT score through untouched and interpret nothing. A score of ours would be a verdict   |
| Predictions, price targets, trading links               | Out of scope for a record of what was observed                                                             |
| Wallet identity, clustering, "this is the dev wallet"   | Addresses appear as CoinGecko published them, with CoinGecko's labels and nothing added                    |
| The words "rug", "scam", "fraud" anywhere in output     | Caveats state numbers: "top 10 holders hold 71.4% of supply"                                               |
| Accounts, logins, payments, alerts, subscriptions       | A record page and a verify page need none of them                                                          |
| Multi-chain support                                     | Solana only. `TokenIdentity.network` is the literal `'solana'`                                             |
| Bulk export or republication of raw CoinGecko responses | Licence terms on redistribution are unresolved. Records are served to viewers; hashes are published freely |
| An on-chain program of our own                          | The SPL Memo program already does the one thing we need                                                    |
| Object storage of raw upstream bodies                   | See deviation 1 above                                                                                      |
| Historical back-fill                                    | We cannot capture the past. The first record for a token is day zero for that token                        |
