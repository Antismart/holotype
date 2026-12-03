# Record schema: `holotype.record.v1`

A record is what CoinGecko and the Solana chain said about one token at one moment, written down
so it can be re-checked without us. This page is the reference for doing that re-check yourself.
Nothing below needs this codebase: the rules are RFC 8785 and SHA-256, and the worked recipe at
the end uses `curl`, `jq` and `sha256sum`.

Read it in this order if you are verifying something: what the hash covers, the canonicalisation
rules, then the recipe.

## What the hash covers

The hash is the lowercase SHA-256 hex digest of the RFC 8785 canonical JSON of the `record`
object, and nothing else.

| In the hash                                                                                                                                                                                                                     | Out of the hash                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Every field of `TokenRecord`: `schema`, `recordId`, `capturedAt`, `capture` (including every `SourceCall`), `identity`, `market`, `pools`, `holders`, `trades`, `liquidityEvents`, `quality`, `chain`, `caveats`, `attribution` | `StoredRecord.hash`, `StoredRecord.hashAlgorithm`, `StoredRecord.canonicalBytes`                                                                   |
|                                                                                                                                                                                                                                 | `StoredRecord.anchor` in its entirety: `mode`, `cluster`, `memo`, `signature`, `slot`, `blockTime`, `explorerUrl`, `error`                         |
|                                                                                                                                                                                                                                 | Anything outside the record: the URL it was served from, HTTP headers, database columns, the raw upstream response bodies (which are not retained) |

Three consequences, all intended:

1. **The record does not commit to its anchor; the anchor commits to the record.** The hash is
   computed at step 5 of the pipeline and the transaction is sent at step 6. A chain that could
   influence the value it anchors would prove nothing.
2. **An anchor can be added later without changing the record.** A capture that ran with
   `HOLOTYPE_ANCHOR_MODE=none` can be anchored afterwards and still verify, because the bytes
   never moved.
3. **`capturedAt` and `recordId` are inside the hash.** You cannot re-date or re-number a record
   without breaking it. The timestamp is the server's clock at the start of the capture, and the
   chain's `blockTime` on the anchor transaction is the independent upper bound on it.

The exact bytes that were hashed are served at `/records/<recordId>/raw`, with the digest repeated
in the `x-holotype-hash` response header. That endpoint is the thing to hash. Everything else —
the record page, the API, a copy somebody emailed you — is a rendering.

## Field reference

`src/lib/record/types.ts` is the normative definition; this table adds the meaning and the call
each value came from. For any specific record, the authoritative list of what was actually called
is that record's own `capture.sources` array.

Source-call keys follow the pattern `onchain.*` for GeckoTerminal-style onchain endpoints,
`coins.*` for CoinGecko-proper endpoints, and `solana.*` for the chain read. The `TokenBundle`
property names in brackets are fixed by the module contract.

### Top level

| Field                | Type                           | Meaning                                                                                      | Source            |
| -------------------- | ------------------------------ | -------------------------------------------------------------------------------------------- | ----------------- |
| `schema`             | `'holotype.record.v1'`         | Schema id. A breaking change gets `v2` and a new normaliser, so old records keep verifying   | Constant          |
| `recordId`           | string                         | Catalogue number, `HT-YYYYMMDD-XXXXXX`. Assigned before hashing, never reused                | Generated locally |
| `capturedAt`         | ISO 8601 UTC with milliseconds | When the capture started                                                                     | Server clock      |
| `capture.dataSource` | `'live' \| 'fixture'`          | `fixture` means checked-in synthetic data, not the API. This is the default in a fresh clone | Configuration     |
| `capture.durationMs` | number                         | Wall-clock time the capture took                                                             | Measured          |
| `capture.sources`    | `SourceCall[]`                 | One entry per upstream call, successful or not                                               | Measured          |

### `SourceCall`

The audit trail. It is in the hash, so a record cannot later pretend a call succeeded.

| Field        | Type                           | Meaning                                                                                        |
| ------------ | ------------------------------ | ---------------------------------------------------------------------------------------------- |
| `key`        | string                         | Stable id for the call, e.g. `onchain.token_data`                                              |
| `endpoint`   | string                         | Path and query that were requested, **with the API key stripped**                              |
| `status`     | `'ok' \| 'error' \| 'skipped'` | `skipped` is used when a call does not apply, e.g. `coinData` for a token with no CoinGecko id |
| `httpStatus` | number \| null                 | HTTP status, or `null` when the request never completed                                        |
| `error`      | string \| null                 | Why it failed. `null` on success and on a skip                                                 |
| `fetchedAt`  | ISO 8601                       | When the call returned                                                                         |
| `durationMs` | number                         | How long it took, retries included                                                             |

### `identity` — `TokenIdentity`

| Field                                            | Meaning                                                                      | Source                             |
| ------------------------------------------------ | ---------------------------------------------------------------------------- | ---------------------------------- |
| `mint`                                           | The mint address that was pasted, after base58 validation                    | Input                              |
| `network`                                        | Always the literal `'solana'`                                                | Constant                           |
| `name`, `symbol`, `decimals`                     | As reported                                                                  | `onchain.token_data` (`tokenData`) |
| `coingeckoId`                                    | The token's id on CoinGecko proper, or `null` when it is only known on-chain | `onchain.token_info` (`tokenInfo`) |
| `imageUrl`, `description`, `websites`, `socials` | As published by the token's own listing. We verify none of it                | `onchain.token_info` (`tokenInfo`) |

### `market` — `MarketSnapshot`

| Field               | Meaning                                                                                           | Source                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `priceUsd`          | Price in USD at capture time                                                                      | `onchain.token_data` (`tokenData`)                                            |
| `priceChange24hPct` | Reported 24-hour change, percent                                                                  | `onchain.token_data` (`tokenData`)                                            |
| `fdvUsd`            | Fully diluted valuation                                                                           | `onchain.token_data` (`tokenData`)                                            |
| `marketCapUsd`      | Market capitalisation. Often `null` for long-tail tokens, which have no circulating-supply figure | `onchain.token_data`, or `coins.data` (`coinData`) when a CoinGecko id exists |
| `totalReserveUsd`   | Total USD held across the token's pools. The figure that collapses first when liquidity goes      | `onchain.token_data` (`tokenData`)                                            |
| `volume24hUsd`      | Reported 24-hour volume                                                                           | `onchain.token_data` (`tokenData`)                                            |

### `pools` — `PoolSnapshot[]`

Where the liquidity sits, newest-first as returned. From `onchain.top_pools` (`topPools`).

| Field               | Meaning                                  |
| ------------------- | ---------------------------------------- |
| `address`           | Pool address                             |
| `name`              | Pair name as reported, e.g. `EXST / SOL` |
| `dex`               | DEX identifier as reported               |
| `reserveUsd`        | USD in the pool                          |
| `volume24hUsd`      | Reported 24-hour volume for that pool    |
| `priceChange24hPct` | Reported 24-hour change for that pool    |
| `createdAt`         | When the pool was created, as reported   |

### `holders` — `HolderConcentration`

| Field                | Meaning                                                                                                                                                                               | Source                                   |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `holderCount`        | Holder count at capture time                                                                                                                                                          | `onchain.top_holders` (`topHolders`)     |
| `holderCountHistory` | `{ at, count }` points over the preceding days                                                                                                                                        | `onchain.holders_chart` (`holdersChart`) |
| `topHolders`         | Ranked list; see below                                                                                                                                                                | `onchain.top_holders` (`topHolders`)     |
| `topHoldersReturned` | How many entries the upstream list actually contained                                                                                                                                 | Counted                                  |
| `topHoldersCapped`   | **True when the list was cut short. The Solana top-holder list is capped at 40 entries by the API.** A `top10SharePct` is therefore sound; a "top 100" figure is not available at all | Derived                                  |
| `top10SharePct`      | Share of supply held by the top 10, percent                                                                                                                                           | Derived from `topHolders`                |

`HolderSnapshot`: `rank`, `address`, `label`, `amount`, `sharePct`. Two rules that matter for
anyone quoting a record:

- `label` is carried through **exactly** as CoinGecko published it, or `null`. We never add a
  label and never suggest which person or company an address belongs to.
- `amount` is a **decimal string in base units**, not a number, so no precision is lost. Divide by
  `10 ** identity.decimals` to get a token amount.

### `trades` and `liquidityEvents`

| Field               | Meaning                                                                       | Source                                                                         |
| ------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `trades[]`          | `at`, `kind` (`buy`/`sell`/`unknown`), `amountUsd`, `priceUsd`, `txHash`      | `onchain.trades` (`trades`)                                                    |
| `liquidityEvents[]` | `at`, `kind` (`add`/`remove`/`unknown`), `amountUsd`, `poolAddress`, `txHash` | `onchain.pool_liquidity_events` (`liquidityEvents`), **for the top pool only** |

`kind: 'unknown'` means the upstream response did not say. It is not a guess.

### `quality` — `QualitySignals`

| Field            | Meaning                                                                                                        | Source                             |
| ---------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `gtScore`        | The GeckoTerminal score **as reported**. Its inputs are undocumented; we pass it through and interpret nothing | `onchain.token_data` (`tokenData`) |
| `gtScoreDetails` | The score's component values when the response carries them, otherwise `null`                                  | `onchain.token_data` (`tokenData`) |
| `poolCount`      | How many pools were reported                                                                                   | `onchain.top_pools` (`topPools`)   |

### `chain` — `ChainFacts`

Read straight off the mint account by one Solana RPC `getAccountInfo`, parsed from the 82-byte SPL
Token mint layout. Source key `solana.mint_account`.

| Field             | Meaning                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------- |
| `programId`       | Owning program: SPL Token or Token-2022                                                              |
| `mintAuthority`   | Non-null means more tokens can still be minted. Stated, not judged                                   |
| `freezeAuthority` | Non-null means balances can be frozen. Stated, not judged                                            |
| `supplyRaw`       | Supply in base units, decimal string                                                                 |
| `decimals`        | Decimals as the mint account declares them. May disagree with `identity.decimals`; both are reported |
| `isInitialized`   | Whether the mint account is initialised                                                              |
| `slot`            | Slot the account was read at                                                                         |

### `caveats` — `Caveat[]`

Computed locally from the fields above by `computeCaveats()`. Not fetched, and not a verdict.

| Field      | Meaning                                                                         |
| ---------- | ------------------------------------------------------------------------------- |
| `code`     | Stable kebab-case id, e.g. `top-10-concentration`                               |
| `severity` | `info`, `notice` or `warning`. A severity is a reading order, not a risk rating |
| `message`  | What was observed, stated as a number                                           |
| `evidence` | The figures behind the observation                                              |

A caveat never contains "rug", "scam" or "fraud", never names a person, and never tells a reader
what to do.

### `attribution`

Constant: `provider: 'CoinGecko'`, a URL and a note. It is inside the hash so a record cannot be
stripped of its credit and still verify.

## Canonicalisation rules (RFC 8785 JCS)

`JSON.stringify` makes no promise about property order, so two servers could serialise the same
record to two different byte strings and get two different hashes. RFC 8785 removes every degree
of freedom. These are the rules, in the form `src/lib/record/canonical.ts` implements them:

1. **Object keys are sorted** by UTF-16 code unit, ascending, at every level. For the ASCII keys
   this schema uses, that is plain lexicographic order.
2. **No insignificant whitespace.** No spaces after `:` or `,`, no newlines, no indentation. The
   canonical form of a record is one long line with no trailing newline.
3. **Numbers use the ECMAScript `Number::toString` form**: the shortest decimal string that
   round-trips. So `41200`, not `41200.0`; `0.00041327`, not `4.1327e-4`; `1e+30` for very large
   magnitudes and `1e-7` for very small ones. Negative zero is written `0`.
4. **`NaN`, `Infinity` and `-Infinity` are rejected**, not coerced. They are not JSON numbers, and
   a record may not contain a value no source reported.
5. **Strings are escaped minimally.** The two-character escapes `\b \t \n \f \r \" \\` where they
   apply; `\uXXXX` with **lowercase** hex for other C0 control characters and for lone surrogates;
   every other character is emitted literally. Non-ASCII text is literal UTF-8, not escaped.
6. **Output is UTF-8**, and that is what gets hashed. `canonicalBytes` counts UTF-8 bytes, not
   UTF-16 string length.
7. **Arrays keep their order.** Element order is part of the data: `pools`, `topHolders`, `trades`,
   `liquidityEvents` and `sources` are as the normaliser produced them, and re-sorting any of them
   changes the hash.
8. **`null` is a value and is kept.** A field that could not be fetched is `null` in the record and
   `null` in the canonical form. It is never dropped and never defaulted to `0`.

Where generic tools go wrong, in practice:

| Tool                                    | Risk                                                                                                                                                                                                                                    |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `jq -S -c`                              | Sorts keys and strips whitespace correctly for ASCII keys, but **preserves the number literal as written**. A source JSON containing `41200.0` canonicalises to `41200` under JCS and stays `41200.0` under jq, giving a different hash |
| `jq` without `-j`                       | Appends a newline. `sha256sum` then hashes one byte too many                                                                                                                                                                            |
| `python -m json.tool`, `JSON.stringify` | Neither sorts keys nor fixes number form by default                                                                                                                                                                                     |
| Any editor                              | "Format on save" on a canonical file will break the hash. Treat the raw bytes as binary                                                                                                                                                 |

This is why the recipe below hashes the bytes served by `/records/<recordId>/raw` rather than
re-canonicalising. Re-canonicalisation is the cross-check, not the primary step.

## The memo payload

The anchor is one SPL Memo instruction whose UTF-8 data is:

```
holotype:v1:<64 lowercase hex characters>
```

| Property                     | Value                                                                  |
| ---------------------------- | ---------------------------------------------------------------------- |
| Prefix                       | `holotype:v1:` — fixed. Changing it would orphan every existing anchor |
| Hash                         | Lowercase SHA-256 hex, exactly 64 characters                           |
| Total length                 | 76 characters, 76 bytes                                                |
| Memo program (v2)            | `MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`                          |
| Memo program (v1, read only) | `Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo`                          |
| Signers                      | The fee payer only. No account is written to                           |

A memo is read as a Holotype anchor only when it starts with the exact prefix and the remainder is
64 hex characters. A different prefix, a truncated digest or non-hex characters all mean "not ours".
Surrounding whitespace is tolerated, because explorers and RPC nodes sometimes add it; whitespace
inside the payload is not.

## An illustrative record

Illustrative, and trimmed: two of nine source calls, one pool, two holders, one trade and one
liquidity event. The token, addresses and signatures are synthetic and refer to nothing real.

It is, however, internally consistent, so you can run the recipe in the next section against it.
Save it as `record.json`.

```json
{
  "schema": "holotype.record.v1",
  "recordId": "HT-20261202-7KQ3F2",
  "capturedAt": "2026-12-02T09:41:07.000Z",
  "capture": {
    "dataSource": "fixture",
    "durationMs": 8421,
    "sources": [
      {
        "key": "onchain.token_data",
        "endpoint": "/onchain/networks/solana/tokens/HoLoTyPeF1xtureM1ntDemo111111111111111111111?include=top_pools",
        "status": "ok",
        "httpStatus": 200,
        "error": null,
        "fetchedAt": "2026-12-02T09:41:02.118Z",
        "durationMs": 412
      },
      {
        "key": "onchain.holders_chart",
        "endpoint": "/onchain/networks/solana/tokens/HoLoTyPeF1xtureM1ntDemo111111111111111111111/holders_chart?days=7",
        "status": "error",
        "httpStatus": 429,
        "error": "rate limited after 2 retries",
        "fetchedAt": "2026-12-02T09:41:05.004Z",
        "durationMs": 3102
      }
    ]
  },
  "identity": {
    "mint": "HoLoTyPeF1xtureM1ntDemo111111111111111111111",
    "network": "solana",
    "name": "Example Synthetic Token",
    "symbol": "EXST",
    "decimals": 6,
    "coingeckoId": null,
    "imageUrl": null,
    "description": null,
    "websites": [],
    "socials": { "twitter": null, "telegram": null, "discord": null }
  },
  "market": {
    "priceUsd": 0.00041327,
    "priceChange24hPct": -62.4,
    "fdvUsd": 413270,
    "marketCapUsd": null,
    "totalReserveUsd": 7214.55,
    "volume24hUsd": 18903.11
  },
  "pools": [
    {
      "address": "PooLAddressExample1111111111111111111111111",
      "name": "EXST / SOL",
      "dex": "raydium",
      "reserveUsd": 7214.55,
      "volume24hUsd": 18903.11,
      "priceChange24hPct": -62.4,
      "createdAt": "2026-11-28T14:02:51.000Z"
    }
  ],
  "holders": {
    "holderCount": 418,
    "holderCountHistory": [
      { "at": "2026-12-01T00:00:00.000Z", "count": 502 },
      { "at": "2026-12-02T00:00:00.000Z", "count": 418 }
    ],
    "topHolders": [
      {
        "rank": 1,
        "address": "Ho1derAddressExample111111111111111111111111",
        "label": null,
        "amount": "412000000000",
        "sharePct": 41.2
      },
      {
        "rank": 2,
        "address": "Ho1derAddressExample222222222222222222222222",
        "label": null,
        "amount": "149000000000",
        "sharePct": 14.9
      }
    ],
    "topHoldersReturned": 40,
    "topHoldersCapped": true,
    "top10SharePct": 71.4
  },
  "trades": [
    {
      "at": "2026-12-02T09:38:44.000Z",
      "kind": "sell",
      "amountUsd": 1902.33,
      "priceUsd": 0.00042011,
      "txHash": "TradeSignatureExample11111111111111111111111"
    }
  ],
  "liquidityEvents": [
    {
      "at": "2026-12-02T08:11:09.000Z",
      "kind": "remove",
      "amountUsd": 41200,
      "poolAddress": "PooLAddressExample1111111111111111111111111",
      "txHash": "EventSignatureExample11111111111111111111111"
    }
  ],
  "quality": { "gtScore": 31.5, "gtScoreDetails": null, "poolCount": 1 },
  "chain": {
    "programId": "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    "mintAuthority": null,
    "freezeAuthority": null,
    "supplyRaw": "1000000000000000",
    "decimals": 6,
    "isInitialized": true,
    "slot": 412903881
  },
  "caveats": [
    {
      "code": "top-10-concentration",
      "severity": "warning",
      "message": "The top 10 holders hold 71.4% of supply.",
      "evidence": "top10SharePct=71.4; holders returned 40 of a capped list"
    },
    {
      "code": "holders-chart-unavailable",
      "severity": "notice",
      "message": "Holder count history could not be fetched for this capture.",
      "evidence": "onchain.holders_chart returned HTTP 429"
    }
  ],
  "attribution": {
    "provider": "CoinGecko",
    "url": "https://www.coingecko.com",
    "note": "Market, pool, holder and trade data provided by CoinGecko."
  }
}
```

The block above is pretty-printed so it can be read. Its canonical form and digest are:

| Property         | Value                                                                          |
| ---------------- | ------------------------------------------------------------------------------ |
| `hash`           | `f797087fadf8ba7a2048217ee3b7f7c0ed3415991b7eea5efa0258e2428dc4aa`             |
| `hashAlgorithm`  | `sha256`                                                                       |
| `canonicalBytes` | 2911                                                                           |
| Memo payload     | `holotype:v1:f797087fadf8ba7a2048217ee3b7f7c0ed3415991b7eea5efa0258e2428dc4aa` |

Those numbers are real: they are the canonical form and digest of exactly the JSON above. To
reproduce them, save the block as `example.json` and run:

```sh
jq -j -S -c . example.json > record.json
sha256sum record.json          # f797087fadf8ba7a2048217ee3b7f7c0ed3415991b7eea5efa0258e2428dc4aa
wc -c < record.json            # 2911
```

In a real record this trimmed shape would be complete: nine source calls, up to 40 holders, and
`capture.dataSource` set to `live`.

## Verify a record by hand

Everything here uses `curl`, `jq`, `sha256sum` and a public Solana RPC endpoint. None of it uses
our code, and none of it needs a wallet. Replace `holotype.example` with the deployment's origin
and `HT-20261202-7KQ3F2` with the catalogue number you were given.

### 1. Fetch the exact bytes that were hashed

```sh
curl -sS -D headers.txt -o record.json \
  https://holotype.example/records/HT-20261202-7KQ3F2/raw
grep -i '^x-holotype-hash:' headers.txt
```

That route serves the canonical bytes verbatim, not a re-rendering. Do not open the file in an
editor that reformats on save; treat it as binary.

### 2. Hash them

```sh
sha256sum record.json
```

Compare your digest against three things that should all agree: the `x-holotype-hash` header, the
hash printed on the record page, and the hash in the memo (step 5).

Two sanity checks before you believe a mismatch:

```sh
wc -c < record.json                 # must equal canonicalBytes
tail -c 1 record.json | od -An -c   # must not be \n — a trailing newline changes the digest
```

### 3. Confirm the bytes really are canonical

This guards against a file that happens to hash to the right value while not being a canonical
form at all.

```sh
jq -j -S -c . record.json > recanonical.json
cmp record.json recanonical.json && echo 'canonical'
```

`jq -j -S -c` sorts keys, strips whitespace and omits the trailing newline. It is a cross-check,
not the authority: if `cmp` reports a difference, look at the position it names before concluding
anything, because jq preserves number literals (`41200.0`) where RFC 8785 requires the shortest
round-trip form (`41200`). A difference confined to number formatting is a jq artefact. A
difference in keys, ordering or whitespace is not.

### 4. Read what the record claims about itself

```sh
jq -r '.recordId, .capturedAt, .identity.mint, .capture.dataSource' record.json
```

If `capture.dataSource` is `fixture`, you are looking at synthetic data, not CoinGecko data. Stop
there.

Then read the audit trail, because it tells you which numbers are real and which are missing:

```sh
jq -r '.capture.sources[]
       | "\(.status)\t\(.httpStatus // "-")\t\(.key)\t\(.error // "")"' record.json
```

Any `error` row means the fields that call feeds are `null` in the record. A `null` is a gap, not
a zero.

### 5. Build the memo you expect to find on chain

```sh
printf 'holotype:v1:%s\n' "$(sha256sum record.json | cut -d' ' -f1)"
```

### 6. Fetch the anchor transaction from a Solana RPC that is not ours

Take the signature from the record page or from `StoredRecord.anchor.signature`, and the cluster
from `anchor.cluster`.

```sh
SIG='<signature from the record page>'
curl -sS https://api.devnet.solana.com \
  -X POST -H 'content-type: application/json' \
  --data '{"jsonrpc":"2.0","id":1,"method":"getTransaction","params":["'"$SIG"'",
           {"encoding":"jsonParsed","maxSupportedTransactionVersion":0}]}' > tx.json
```

Pull out the memo:

```sh
jq -r '.result.transaction.message.instructions[]
       | select(.program == "spl-memo") | .parsed' tx.json
```

If your RPC node does not label the instruction, the memo also appears in the log:

```sh
jq -r '.result.meta.logMessages[] | select(test("Memo"))' tx.json
```

And the time the chain recorded:

```sh
jq -r '"slot \(.result.slot), blockTime \(.result.blockTime)"' tx.json
date -u -d "@$(jq -r '.result.blockTime' tx.json)"
```

RPC response shapes vary a little between providers and versions. If `.program` is absent, the
instruction's `data` field holds base58-encoded bytes which decode to the same UTF-8 string.

### 7. Compare, and know what each outcome means

| Check                                                       | Meaning when it passes                                        | Meaning when it fails                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Your digest equals `x-holotype-hash`                        | The bytes you were served are the bytes that digest describes | You were served something else, or the file was altered in transit or on disk                           |
| Memo equals `holotype:v1:<your digest>`                     | Those bytes existed before that transaction was confirmed     | The record was changed after anchoring, or the signature belongs to a different record                  |
| `blockTime` is at or after `capturedAt`                     | The claimed capture time is consistent with the chain         | The record claims a capture time later than its own anchor, which should not happen                     |
| Transaction is confirmed on the cluster in `anchor.cluster` | The anchor is real on that cluster                            | Check you queried the right cluster before concluding anything. Devnet anchors do not appear on mainnet |

### 8. Prove the check actually bites

Change one digit and watch it fail. A verification procedure you have never seen fail is not a
verification procedure.

```sh
sed 's/"priceUsd":0.00041327/"priceUsd":0.00041328/' record.json > tampered.json
sha256sum tampered.json      # a completely different digest
```

### What this does and does not establish

A passing run of steps 1 to 7 shows the record has not changed since its hash was anchored, and
that the anchor existed by the block time shown. It does **not** show that the capture server
reported CoinGecko faithfully in the first place. That gap, and the plan for closing it, is
`docs/VERIFICATION.md`. Read it before citing a record as proof of anything.
