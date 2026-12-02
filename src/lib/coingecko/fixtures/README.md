# These fixtures are synthetic. They are not market data.

**Everything in this directory was written by hand. None of it came from CoinGecko, from any
exchange, or from any chain. The token described here does not exist. No market for it has ever
existed, and no figure in these files has ever been a real price, a real reserve, a real holder
count or a real trade.**

**Never present these files, or a record captured from them, as a real capture.** A record built
from this directory carries `capture.dataSource: "fixture"`, and that label is the whole point:
it is the only thing separating a demonstration from a false claim about a real asset. If you are
screenshotting, demoing, writing documentation or publishing anything derived from these files,
say on the same screen that the data is synthetic.

## What this is for

The product documents tokens whose liquidity collapses. That is not something a live token can be
relied upon to do while a demo is running, and replaying a real capture would mean shipping
someone else's market data as if it were ours. So there is one invented specimen, captured twice,
with a collapse in between — enough for the record page, the diff and the test suite to have
something real to render.

## The specimen

| | |
| --- | --- |
| Name | Holotype Specimen Token |
| Symbol | SPECMN |
| Mint | `HoLotypeSpecimenTokencMefPcy3UGJCvqexAAG8zNw` |
| Decimals | 6 |
| Supply | 1,000,000,000 SPECMN (`1000000000000000` base units) |
| CoinGecko id | none — the listed-coin call is skipped, as it is for most long-tail tokens |

The mint is valid base58 decoding to exactly 32 bytes, so address validation, explorer links and
the record page behave exactly as they would for a real mint. It was constructed to read
`HoLotypeSpecimenToken…` precisely so that nobody can mistake it for a real token. Every other
address — the three pools, the eleven holders, the deployer, every transaction signature — was
generated the same way: valid base58 of the right length, with a deliberately silly prefix
(`HoLoPooLAaa…`, `HoLoHoLderAa…`, `HoLoTxSigAa…`).

The one real identifier in these files is the wrapped SOL mint
`So11111111111111111111111111111111111111112`, used to name the quote side of each pool. The
pools themselves are invented. The DEX is invented too, and says so: `holoswap-synthetic`,
"HoloSwap (synthetic fixture DEX)".

## The two variants

Both are the same token, nine days apart. Day 1 of its life is 2026-11-01, when the first pool was
created.

| | `day-02` | `day-11` |
| --- | --- | --- |
| Captured | 2026-11-02T14:05:00Z | 2026-11-11T14:05:00Z |
| Price (USD) | 0.0041 | 0.00016 |
| FDV (USD) | 4,100,000 | 160,000 |
| Total pool reserve (USD) | 381,300 | 15,200 |
| Holder count | 1,842 | 1,118 |
| Top-10 share | 38.40% | 21.40% |
| Largest holder | `HoLoHoLderAa…`, 18.60% | gone from the list entirely |

Total pool liquidity falls **96.0%** between the two captures, the largest holder leaves, and the
holder count falls by 724. The `day-11` trades and liquidity events show it happening: four
liquidity removals from the largest pool and a run of sells, three of them from the address that
held 18.60% on day 2.

## Shapes, and what we are less sure of

Each file is named after the call that would have returned it, and is written to the response
shape documented for that call:

| File | Call |
| --- | --- |
| `token-data.json` | `onchain.token_data` |
| `token-info.json` | `onchain.token_info` |
| `top-pools.json` | `onchain.top_pools` |
| `top-holders.json` | `onchain.top_holders` |
| `holders-chart.json` | `onchain.holders_chart` |
| `trades.json` | `onchain.trades` |
| `liquidity-events.json` | `onchain.pool_liquidity_events` |
| `meta.json` | not a response — see below |

There is no `coin-data.json`. The specimen has no CoinGecko id, so `coins.data` comes back
skipped, which is the honest outcome for a token that is only known on-chain.

`liquidity-events.json` is the least certain of the seven: the exact field names that endpoint
returns were not firmly documented in the material this module was written against. The response
interface accepts two spellings of the USD amount and treats every field as optional, and the
normaliser reports `null` rather than guessing when it cannot find one. If the live shape turns
out to differ, this file is what needs correcting.

## `meta.json` is bookkeeping, not a response

`meta.json` is ours. It restates the relationships the response files are supposed to satisfy, and
`fixture-source.test.ts` asserts the responses against it, so an edit that breaks the arithmetic
fails a test instead of quietly changing what the demo claims:

- each pool's `reserve_in_usd` equals twice its base-token side at the quoted price, and the three
  reserves sum to the token's `total_reserve_in_usd`;
- the pools' 24h volumes sum to the token's 24h volume;
- every holder's `percentage` is exactly its `amount` over the 1,000,000,000 supply;
- holder shares sum to well under 100% (39.47% on day 2, 22.65% on day 11), and the pool entries
  in the holder list hold exactly the base-token amounts the pool files report;
- every amount is written at the token's 6 decimals, and SOL amounts at 9;
- `holders_chart` is one 6-hourly series, sliced at each capture time, so the two variants agree
  wherever they overlap and the last point equals the reported holder count;
- timestamps run newest-first within each list, and nothing predates the first pool's creation.

`meta.json` also fixes a per-call `durationsMs`, so capturing from a fixture twice produces a
byte-identical record and the hash is reproducible.

Two deliberate simplifications, stated so nobody reads more into the numbers than is there:

1. **A reference rate of 100.00 USD per SOL** keeps the quote side of every pool and trade
   arithmetically consistent. It is a round illustrative figure, chosen because it is easy to
   check by hand. It is not a claim about SOL's price at any time.
2. **AMM mechanics are not simulated.** The figures satisfy the invariants listed above, but they
   are not the exact constant-product, fee-accrual and arbitrage outcomes a real pair of captures
   nine days apart would show. `trades.json` is an excerpt — the most recent handful in the
   window, not every trade behind the reported 24h volume.

## Changing or adding a fixture

`fixture-source.ts` imports these files statically, so a new variant needs a line in its
`FIXTURE_FILES` map and an entry in `FIXTURE_VARIANTS`. If you change a number here, run
`npx vitest run src/lib/coingecko` — the invariant tests above will tell you what you broke.
