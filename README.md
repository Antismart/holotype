# Holotype

**Most of what CoinGecko knows about a small token can only be seen now. Holotype freezes it into
dated records anyone can verify on Solana, so the long tail keeps a memory.**

In biology, a _holotype_ is the single preserved specimen that a species name is anchored to, kept
so anyone can re-examine it later. This does the same for a token: paste a Solana mint, and you get
one preserved, catalogued, sourced record of what CoinGecko and the chain said about it at that
moment — and a citation you can paste into what you publish.

---

## The problem

A newsletter writer watches a small Solana token collapse. She wants to write that it held $180,000
of liquidity ten days ago, that the top ten wallets held 71% of supply, and that the mint authority
was still live. The data was all on CoinGecko at the time.

She cannot prove any of it now. Holder lists, liquidity, scores and prices are served as they are
_now_; once the pools drain and the holders move, the earlier state is gone. Screenshots prove
nothing, and the long tail is exactly where the data is thinnest and disappears fastest.

Holotype captures that state, writes it down in a fixed format, hashes it, and anchors the hash on
Solana. The record can then be read, cited, re-captured, diffed against the new capture, and
verified by a stranger who trusts neither the writer nor us.

## What it looks like

A record, the two-record diff, and verification passing in the browser. All four are of the
running application on the bundled specimen; the data is synthetic and labelled as such.

|                                                                                                                              |                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| ![A Holotype record page](docs/screenshots/01-record.png)                                                                    | ![Two records compared](docs/screenshots/02-compare.png)                                                |
| **A record.** Catalogue number, capture time, and every section traced to a named source call.                               | **The diff.** Eight observations, nineteen fields. Pool reserve down 96.0%, the mint authority cleared. |
| ![Verification passing](docs/screenshots/03-verify.png)                                                                      | ![The capture form](docs/screenshots/04-capture.png)                                                    |
| **Verification.** The SHA-256 is recomputed in the browser; what a match does and does not prove is stated above the result. | **Capture.** One input: a Solana mint.                                                                  |

## What a record is

One record is a single JSON document, schema `holotype.record.v1`, carrying:

| Section          | What it holds                                                                    |
| ---------------- | -------------------------------------------------------------------------------- |
| Identity         | Mint, name, symbol, decimals, CoinGecko id (or its absence), socials             |
| Market           | Price, FDV, market cap, 24h volume, total pool reserve                           |
| Pools            | Every listed pool with its DEX, reserve and volume                               |
| Holders          | Holder count, count history, top holders with share, top-10 concentration        |
| Trades           | Recent trades as reported                                                        |
| Liquidity events | Liquidity added to and removed from the leading pool                             |
| Quality          | The GeckoTerminal score, passed through and never reinterpreted                  |
| Chain facts      | Mint authority, freeze authority, supply and decimals, read off the mint account |
| Caveats          | Observations computed from the above, each with the numbers behind it            |
| Capture log      | Every upstream call, its status, its HTTP code and its failure reason            |

Two properties make it worth the trouble:

- **It says what it could not get.** A field that failed to fetch is `null`, and the reason sits in
  the capture log. Nothing is defaulted to zero, so "we could not read the holder list" never looks
  like "this token has no holders".
- **It is a fixed artefact.** The record is canonicalised to RFC 8785 JSON and hashed with SHA-256.
  The hash goes into a Solana memo transaction. Anyone can recompute it from the record alone.

## Quick start

Captures hit the real CoinGecko API by default. You need an API key; the hackathon's
complimentary Analyst key works.

```bash
npm install
cp .env.example .env.local
```

Then open `.env.local` and set your key:

```bash
COINGECKO_API_KEY=CG-your-key-here    # server-side only, never sent to the browser
```

```bash
npm run dev                           # http://localhost:3000
```

Paste any Solana mint address and you get a record. `.env.local` is in `.gitignore`, so the key
cannot be committed, and `npm run scan:secrets` fails the build if a key ever reaches a tracked
file.

**If CoinGecko gave you a header name as well as a key**, check it matches. The defaults are the
Pro/Analyst pairing, which is what the hackathon key uses. A Demo key needs both values changed,
and the two must agree — a Demo key sent to the Pro host fails with a 401 that reads like a bad
key:

| Key type                | `COINGECKO_API_KEY_HEADER` | `COINGECKO_API_BASE_URL`               |
| ----------------------- | -------------------------- | -------------------------------------- |
| Pro / Analyst (default) | `x-cg-pro-api-key`         | `https://pro-api.coingecko.com/api/v3` |
| Demo (free)             | `x-cg-demo-api-key`        | `https://api.coingecko.com/api/v3`     |

Starting without a key does not silently fall back to synthetic data — it stops and tells you the
two ways forward, because a record that quietly contained invented numbers would be worse than no
record at all.

### Running without a key

To look around with no CoinGecko account, opt into the bundled synthetic specimen explicitly:

```bash
HOLOTYPE_DATA_SOURCE=fixture npm run dev
```

Records captured this way carry `dataSource: "fixture"` **inside the hashed bytes**, so the label
cannot be stripped from a published record without breaking its verification. They are not market
data and must never be shown as such.

The specimen exists in two variants so the diff has something to show — the same token before and
after its liquidity collapsed. Capture one, then the other, then compare them:

```bash
HOLOTYPE_DATA_SOURCE=fixture HOLOTYPE_FIXTURE_VARIANT=day-02 npm run dev   # before
HOLOTYPE_DATA_SOURCE=fixture HOLOTYPE_FIXTURE_VARIANT=day-11 npm run dev   # after
```

The variant feeds both the market data and the chain facts, so each record describes one coherent
moment rather than a mixture of two.

### Anchoring on Solana

Anchoring is off until you give it a funded keypair, and records say so rather than implying a
transaction exists:

```bash
HOLOTYPE_ANCHOR_MODE=memo
SOLANA_CLUSTER=devnet
SOLANA_ANCHOR_SECRET_KEY=...          # fee payer, kept minimally funded, rotated before mainnet
```

Every switch is documented in [`.env.example`](.env.example).

## Verifying a record

Open any record and press **Verify**. The page fetches the canonical JSON, recomputes the SHA-256
in your browser, compares it with the anchored hash, and separately fetches the Solana transaction
to read the memo.

Be precise about what that proves:

| A green result proves                                    | A green result does not prove                         |
| -------------------------------------------------------- | ----------------------------------------------------- |
| The record has not changed since capture                 | That our capture server reported CoinGecko faithfully |
| The hash was anchored on Solana at a known slot and time | That the figures CoinGecko served were correct        |

The second column is the honest limit of hashing: it commits to _what we wrote down_, not to _where
we got it_. Closing that gap needs a proof that the HTTP response genuinely came from CoinGecko's
server, which is what Reclaim Protocol's zkFetch does and what the week-2 stretch attempts. Until
that ships, the gap is stated on the verify page itself rather than glossed over.

You do not have to use this codebase to check a record.
[`docs/RECORD_SCHEMA.md`](docs/RECORD_SCHEMA.md) gives a hand recipe using `jq` and `sha256sum`
alone, and [`docs/VERIFICATION.md`](docs/VERIFICATION.md) sets out the trust model in full.

## How it works

```
   mint address
        │
        ▼
  ┌───────────────┐   reject before spending credits
  │ validate mint │──────────────────────────────────▶ 400
  └───────┬───────┘
          ▼
  ┌─────────────────────────────┐     ┌──────────────────────┐
  │ CoinGecko: ~8 calls         │     │ Solana RPC:          │
  │ token data, info, pools,    │     │ getAccountInfo(mint) │
  │ holders, holder chart,      │     │ authorities, supply  │
  │ trades, liquidity events,   │     └──────────┬───────────┘
  │ listed coin (conditional)   │                │
  └──────────────┬──────────────┘                │
                 └────────────┬───────────────────┘
                              ▼
                   ┌─────────────────────┐   pure, deterministic
                   │ normalise → record  │   same input ⇒ same bytes
                   └──────────┬──────────┘
                              ▼
                   ┌─────────────────────┐
                   │ RFC 8785 canonical  │
                   │ JSON → SHA-256      │
                   └──────────┬──────────┘
                              ▼
                   ┌─────────────────────┐   failure is attached,
                   │ anchor: Solana memo │   not thrown
                   │ holotype:v1:<hash>  │
                   └──────────┬──────────┘
                              ▼
                   ┌─────────────────────┐
                   │ store               │──▶ record page · raw JSON
                   └─────────────────────┘    citation · diff · verify
```

The order is the product. Hashing happens after normalisation and before anchoring, and nothing
touches the record afterwards — if it did, the anchored hash would stop matching.

An anchoring failure does not fail a capture. A record with a computed but unbroadcast hash is still
a real record, and the chain can be unreachable for reasons that have nothing to do with the data.

### Module map

| Module              | Responsibility                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| `src/lib/record`    | The record schema, canonicalisation, hashing, the normaliser, caveat rules, diffing, citations |
| `src/lib/coingecko` | Typed client over the Pro API, retry and redaction, plus the fixture source                    |
| `src/lib/solana`    | Mint-account parsing, memo anchoring, anchor verification, address validation                  |
| `src/lib/capture`   | The pipeline above, wired together                                                             |
| `src/lib/store`     | Append-only record storage: in-memory, file, or Postgres                                       |
| `src/lib/config`    | Environment resolution, with loud failure on impossible combinations                           |
| `src/app`           | The web interface and the HTTP API                                                             |

Deeper detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). The three-minute demo and its rules:
[`docs/DEMO.md`](docs/DEMO.md).

## How CoinGecko API is used

CoinGecko is the subject of the product, not a price feed behind it. A record _is_ what CoinGecko
reported about a token at one moment, written down in a fixed form. Remove the API and there is
nothing to preserve.

Every capture issues eight CoinGecko calls, declared in one table in
[`src/lib/coingecko/endpoints.ts`](src/lib/coingecko/endpoints.ts):

| Source-call key                 | Endpoint                                                 | What it fills in the record                              |
| ------------------------------- | -------------------------------------------------------- | -------------------------------------------------------- |
| `onchain.token_data`            | `/onchain/networks/solana/tokens/{mint}`                 | Price, FDV, market cap, 24h volume, total reserve        |
| `onchain.token_info`            | `/onchain/networks/solana/tokens/{mint}/info`            | Name, symbol, socials, description, GT score             |
| `onchain.top_pools`             | `/onchain/networks/solana/tokens/{mint}/pools`           | Every listed pool with DEX, reserve and volume           |
| `onchain.top_holders`           | `/onchain/networks/solana/tokens/{mint}/top_holders`     | Top holders with share, and the top-10 concentration     |
| `onchain.holders_chart`         | `/onchain/networks/solana/tokens/{mint}/holders_chart`   | Holder count over time                                   |
| `onchain.trades`                | `/onchain/networks/solana/tokens/{mint}/trades`          | Recent trades                                            |
| `onchain.pool_liquidity_events` | `/onchain/networks/solana/pools/{pool}/liquidity_events` | Liquidity added to and removed from the leading pool     |
| `coins.data`                    | `/coins/{id}`                                            | Listed-coin data, only when the token has a CoinGecko id |

Three things about how they are used, rather than merely called:

- **Every call is recorded, including the ones that fail.** Each appears in the record's
  `capture.sources` with its status, HTTP code, reason and duration. A reader can tell "the holder
  endpoint returned 404" from "this token has no holders", which a dashboard cannot.
- **Partial failure is normal and survivable.** One endpoint failing never fails a capture; the
  affected fields are `null` and the reason travels with the record.
- **The answers are frozen, not just displayed.** The responses are normalised into a schema,
  canonicalised to RFC 8785 and hashed, so what CoinGecko said at that moment stays checkable
  after the live endpoints have moved on.

The key is sent in the `x-cg-pro-api-key` header, never a query string, and is redacted from every
endpoint string and error message before it can reach a stored record.

Plan tiers are annotated per endpoint in that file, but treat them as unverified: they reflect our
reading of the plan matrix, not a tested result. The complimentary hackathon key is an Analyst
plan, and which of the holder and liquidity-event endpoints it covers is one of the first things a
live run will settle.

## How Solana is used

Solana is what makes a record checkable by someone who does not trust us. Remove it and the
central claim, "unchanged since capture", collapses into "take our word for it".

**Reading on-chain state.** Every capture reads the mint account over JSON-RPC
(`getAccountInfo`) and parses it from its raw 82 bytes rather than a node's convenience format —
[`src/lib/solana/mint-reader.ts`](src/lib/solana/mint-reader.ts), offsets documented in a table.
That yields mint authority, freeze authority, supply and decimals: facts no API can soften, and
the ones that answer "can more of this be minted?" The read is recorded as a ninth source call,
`solana.mint_account`, so it is held to the same standard as the CoinGecko calls. A revoked
authority and an unreadable account are deliberately different outcomes — one is `null`, the other
is an error — because collapsing them would make a much stronger claim than the data supports.

**Writing the proof.** The record's SHA-256 is written into an SPL Memo transaction as
`holotype:v1:<hash>` ([`src/lib/solana/anchor.ts`](src/lib/solana/anchor.ts)). The chain then holds
a timestamped commitment to the exact bytes, made by a key, at a slot.

**Verification without a wallet.** `/verify` recomputes the hash in the browser and reads the memo
back off the transaction ([`src/lib/solana/verify.ts`](src/lib/solana/verify.ts)), distinguishing
transaction-not-found, memo-absent, hash-mismatch and match. No wallet, no extension, no account.

Anchoring defaults to off (`HOLOTYPE_ANCHOR_MODE=none`) so the project runs without a funded
keypair; when off, records say so rather than implying a transaction exists. Nothing has yet been
broadcast to a cluster from this codebase.

## Scripts

| Command                | What it does                                                  |
| ---------------------- | ------------------------------------------------------------- |
| `npm run dev`          | Development server                                            |
| `npm run build`        | Production build                                              |
| `npm run test`         | Unit tests. No test touches the network                       |
| `npm run typecheck`    | `tsc --noEmit`                                                |
| `npm run lint`         | ESLint                                                        |
| `npm run format`       | Prettier, writing in place                                    |
| `npm run scan:secrets` | Fails if anything credential-shaped is tracked by git         |
| `npm run verify`       | Format check, typecheck, tests and secret scan — what CI runs |

## Rules this codebase is held to

These are enforced in review, and most of them are visible in the types:

1. **Observations, never verdicts.** A caveat states a number — "the top 10 holders hold 71.4% of
   supply" — and stops there. No scores of our own, no predictions, no trading links, and no guesses
   about which person or company owns an address. The words "rug" and "scam" do not appear in output.
2. **No fabricated data.** Every figure traces to a named source call. A value we could not fetch is
   `null` with the failure recorded. Fixtures are labelled synthetic in their own README and must
   never be shown as a real capture.
3. **The API key never reaches the browser.** No `NEXT_PUBLIC_` credential, no key in a client
   component, no key in a query string.
4. **Determinism.** The normaliser is pure. Given the same inputs it produces byte-identical
   canonical JSON, because a record that hashes differently on a second run cannot be verified at all.

[`CONTRIBUTING.md`](CONTRIBUTING.md) has the working conventions, the commit format and the
pre-commit hook.

## Status and known limits

This is a hackathon build for the Long Tail hackathon (Analytics, data and media track), started
from scratch on 1 December 2026 with no pre-existing codebase, targeting submission on 13 December
ahead of the 15 December deadline. Stated plainly:

- **Live CoinGecko data is the default and has been exercised against the real API.** A pump.fun
  token captured on an Analyst key returned 200 from all eight calls — top holders, holders chart
  and pool liquidity events included — in 1.8 seconds. Fixtures remain an explicit opt-in.
- **Pool liquidity events are only tracked for `pumpswap` on Solana.** Raydium, Orca and
  PancakeSwap pools answer `400 not tracked`, which records as a skipped call rather than a
  failure. Pumpswap is where pump.fun launches trade, so the long-tail case is covered.
- **Anchoring defaults to off, but works.** A capture was hashed, anchored on devnet and verified
  back from the chain, including the tampered-hash and unknown-signature branches. Mainnet has not
  been used.
- **Top-holder lists are capped at 40 entries** by the upstream API on Solana. Records say so
  explicitly rather than implying the list is complete.
- **The server-trust gap is open**, as described above. zkFetch is the planned answer and is
  unproven here.
- **Bulk redistribution of raw CoinGecko responses is unresolved** against the licence terms. Records
  are served to viewers and hashes are published freely; bulk export is not offered.

Planned work, with gates and dates: [`docs/ROADMAP.md`](docs/ROADMAP.md).

## Attribution

Market and on-chain token data is provided by [CoinGecko](https://www.coingecko.com). Every screen
that shows data carries that credit. The GeckoTerminal score is reported as published and is not
interpreted here.

## Licence

MIT. See [LICENSE](LICENSE).
