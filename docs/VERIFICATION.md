# Trust model

A green verify result proves one thing: this record has not changed since its hash was written to
Solana. It does not prove that our capture server reported CoinGecko honestly. That second gap is
real, it is structural, and no amount of hashing closes it.

If you are deciding whether to cite a Holotype record, that sentence is the whole summary. The
rest of this page is the detail, including the plan to narrow the gap and the reasons that plan is
not yet a claim we can make.

## Status, stated first

| Claim                                              | State                                                                                                                                                                                                                           |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Records are canonicalised and hashed               | Implemented in `src/lib/record/canonical.ts`                                                                                                                                                                                    |
| Hashes are anchored in an SPL Memo transaction     | `MemoAnchorer` and `verifyAnchor` are implemented in `src/lib/solana/` and unit-tested against an injected fake connection. **No transaction has been broadcast from this codebase.** `HOLOTYPE_ANCHOR_MODE` defaults to `none` |
| The verify page recomputes the hash in the browser | Implemented in `src/app/verify/`. Not yet exercised against a real anchored record                                                                                                                                              |
| Records contain live CoinGecko data                | **Default, but unproven.** `live` is the default source and starting without an API key is an error, not a fallback. The client has not yet been run against the real API, so no record in existence yet holds live data        |
| zkFetch / zkTLS proof of origin                    | **Unbuilt and untested.** Nothing in `src/` refers to it. A week-2 stretch and the first item on the cut list                                                                                                                   |
| SAS attestation                                    | **Unbuilt.** Nothing in `src/` refers to it. Second item on the cut list                                                                                                                                                        |

So no green result has yet been produced against live data and a real anchor. Everything below
describes what verification will prove and will not prove, not what has been demonstrated.

## What a green result proves

| Claim                                                                 | What it rests on                                                                                                                               |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| The bytes you hold are the bytes that digest describes                | SHA-256 collision resistance, plus RFC 8785 removing any choice in how the record is serialised                                                |
| Those bytes existed no later than the anchor's block time             | The hash is computed at pipeline step 5 and the transaction is sent at step 6, so the chain commits to a value it could not influence          |
| The holder of the anchoring key committed to that digest at that time | The transaction is signed. This is narrow: it binds a key, not an identity                                                                     |
| The record's own audit trail has not been edited since                | `capture.sources`, `capture.dataSource` and `capturedAt` are inside the hash. A later edit to any of them breaks it                            |
| You can establish all of the above without us                         | The canonical bytes can be mirrored anywhere, and the transaction can be read from any Solana RPC node. `docs/RECORD_SCHEMA.md` has the recipe |

## What it does not prove

| Not proven                                      | Why                                                                                                                                                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| That CoinGecko ever returned these numbers      | We hold the API key, we make the call, and we alone report what came back. This is the server-trust gap, below                                                                                       |
| That the numbers were correct                   | We report what the source said. We do not audit CoinGecko, and a record inherits whatever the upstream data got wrong                                                                                |
| That the record is complete                     | The Solana top-holder list is capped at 40 entries by the API. Liquidity events cover the top pool only. Raw upstream response bodies are not retained                                               |
| That `capturedAt` is the true moment of capture | It is our server's clock. The chain's block time is an upper bound, and only a useful one when the anchor follows the capture promptly                                                               |
| That a failed call means a zero                 | A field we could not fetch is `null`, and the failure is in `capture.sources`. `null` is a gap                                                                                                       |
| Anything about the token                        | No record says a token is safe, legitimate, fraudulent or doomed. No record says who owns an address                                                                                                 |
| That this is the only true picture              | Another capture seconds later would differ. A record is one observation, not a canonical state                                                                                                       |
| That the GT score means something specific      | Its inputs are undocumented. We pass it through and interpret nothing                                                                                                                                |
| That an anchor exists at all                    | Read `anchor.mode` and `anchor.error`. `mode: 'none'` means the hash was computed and deliberately not broadcast; an `error` means the broadcast failed. Both are honest states and both are visible |

## Where the gap sits

```
  CoinGecko API          our server                              anyone
  ───────────────   ───────────────────────────────   ─────────────────────────────
                    fetch ─> normalise ─> canonical ─> SHA-256 ─> memo tx ─> Solana
                                                     │
                       our word alone  ◄─────────────┼─────────────►  independently
                                                     │                 checkable
                                            the trust boundary
```

Left of the boundary: we hold the key, we issue the request, we see the TLS plaintext, and nobody
else observes any of it. A capture server that was dishonest, compromised or simply buggy could
emit a well-formed record containing invented numbers, and that record would verify green forever.
Hashing makes a lie permanent; it does not make it detectable.

Right of the boundary: everything is checkable by a stranger with `curl`, `jq`, `sha256sum` and a
public RPC endpoint.

This is not an oversight we intend to quietly fix. It is the known limit of plain hashing, it is
stated on the record page as well as here, and it is the reason the zkFetch work exists.

### Which fields have an independent shadow

Not all of a record is equally exposed to that gap. Some fields can be re-derived by a reader
from public sources; most cannot.

| Independently checkable today                                                                                                                           | On our word, plus CoinGecko's                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `chain.*` — re-read the mint account by RPC. Compare `supplyRaw`, `mintAuthority`, `freezeAuthority`, `decimals`, `programId` against the slot recorded | `market.*` — price, FDV, volume, total reserve         |
| `pools[].address` — the pool account exists on chain, and so does its creation                                                                          | `holders.*` — counts, shares, the ranked list          |
| `trades[].txHash`, `liquidityEvents[].txHash` — look the signature up and see whether a transfer of that size happened when the record says             | `quality.gtScore` and its details                      |
| `anchor.signature`, `anchor.slot`, `anchor.blockTime`                                                                                                   | `capture.sources[]` — the audit trail is self-reported |

A reader who checks the right-hand column against the chain is doing real work, and a fabricated
record would have to be internally consistent with on-chain reality to survive it. That raises the
cost of fabrication. It is not a proof, and we will not present it as one.

## The plan to close it: zkFetch / zkTLS

**Status: unproven.** Not built, not tested, and it may not ship.

Reclaim Protocol's zkFetch produces a proof that an HTTP response came from a particular server,
including for calls made with a private API key, and a Reclaim verifier program is reported to be
deployed on Solana mainnet, devnet and testnet. We have read that through search excerpts and
Reclaim's own README; we have not run it.

| Question                                                   | Answer today                                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| What would it change?                                      | For the endpoints it covered, the claim becomes "provably from CoinGecko's own server, provably unchanged" instead of "provably unchanged" |
| Would it close the gap?                                    | No. It would narrow it. The realistic scope is one or two endpoints out of nine, so most of a record would still rest on our word          |
| Has it been tested with the CoinGecko Pro API?             | No. Latency, response sizes and whether a keyed Pro request can be covered in our configuration are all untested                           |
| Are Reclaim's app-ID and attestor requirements understood? | No                                                                                                                                         |
| When?                                                      | Boxed into days 9 to 11 of the plan. Dropped if it slips                                                                                   |
| What happens if it is dropped?                             | It is documented as the next step, and the product's claim stays exactly where it is today                                                 |

The decision rule we hold ourselves to: we will not describe any field as "provably from
CoinGecko" until a proof has verified on Solana devnet in a run of our own, and we will say which
endpoints it covers and which it does not.

## SAS attestation

Also unbuilt. The Solana Attestation Service would let a record's existence be stated as a typed,
queryable on-chain claim under a Holotype credential, rather than as an opaque memo string. That
is a usability and composability gain.

It is worth being clear about what it would not do: an attestation is still our signature over
our own assertion. It does not touch the server-trust gap. If time runs short, the memo stays and
the attestation goes — it is second on the cut order, for exactly this reason.

## What we will and will not say

| We say                                                                               | We do not say                                |
| ------------------------------------------------------------------------------------ | -------------------------------------------- |
| "Unchanged since 2026-12-02T09:41:07Z, anchored in Solana transaction `<signature>`" | "Verified data"                              |
| "As CoinGecko reported at that time"                                                 | "Proof that the price was $0.00041327"       |
| "Liquidity fell 96.2% between captures"                                              | "Rug pull", "scam", "fraud"                  |
| "Top 10 holders hold 71.4% of supply"                                                | "Dangerous concentration"                    |
| "This record's hash is on Solana"                                                    | "Audited", "CoinGecko-verified", "trustless" |

## If you do not trust us, and you should not have to

In descending order of how much it buys you:

1. **Capture in parallel.** Call CoinGecko yourself at the same moment with your own key and keep
   your own copy. Two independent observations that agree are worth far more than one that
   verifies.
2. **Mirror the canonical bytes now.** Fetch `/records/<recordId>/raw` and store the file
   yourself. From then on, verification needs nothing of ours but the Solana transaction, and that
   is not ours either.
3. **Check the fields with an on-chain shadow.** The table above says which. A record whose
   `chain` section disagrees with the chain at the recorded slot is wrong, whatever its hash says.
4. **Read `capture.sources` before quoting a number.** An `error` row means the number you are
   about to quote is `null`.
5. **Cite the limit along with the record.** "Unchanged since capture, anchored on Solana; the
   capture itself is attested by Holotype's server, not by CoinGecko" is the honest form. It is
   also shorter than most footnotes.
