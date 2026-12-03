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

No CoinGecko key and no funded Solana keypair are needed to run the whole application. It ships
with a fixture data source and a no-op anchorer so the product is reviewable out of the box.

```bash
npm install
cp .env.example .env.local     # optional: the defaults already work
npm run dev                    # http://localhost:3000
```

To run against the real API and a real cluster, set these in `.env.local`:

```bash
HOLOTYPE_DATA_SOURCE=live
COINGECKO_API_KEY=...          # server-side only; never exposed to the browser
HOLOTYPE_ANCHOR_MODE=memo
SOLANA_CLUSTER=devnet
SOLANA_ANCHOR_SECRET_KEY=...   # fee payer, kept minimally funded
```

Every switch is documented in [`.env.example`](.env.example).

The bundled specimen exists in two variants so there is something to diff. Capture one, switch
`HOLOTYPE_FIXTURE_VARIANT` to the other, capture again, and compare the two records:

```bash
HOLOTYPE_FIXTURE_VARIANT=day-02 npm run dev   # before the liquidity went
HOLOTYPE_FIXTURE_VARIANT=day-11 npm run dev   # after
```

The variant feeds both the market data and the chain facts, so the two records describe two real
moments rather than a mixture of them.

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

This is a hackathon build, day 3 of a two-week plan, targeting submission on 13 December 2026 ahead
of the 15 December deadline. Stated plainly:

- **The default data source is synthetic fixtures.** The live CoinGecko client is implemented but
  has not been exercised against the real API from this environment.
- **Anchoring defaults to off.** The memo anchorer is implemented; it has not been run against a
  cluster.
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
