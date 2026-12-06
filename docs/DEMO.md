# Demo script

Open on a real small token that died during the hackathon, show what Holotype preserved that the
live pages no longer show, then prove it on Solana. Three minutes, nothing staged.

The order matters: the record and the diff come first, the hash comes later. A judge who sees
hashing first concludes "this is hashing JSON". A judge who sees a vanished holder list first
concludes "I could not get this anywhere else", and then asks how it is proved.

## Before you record

| Prerequisite                                                   | State on 2 December                                                                                                                                                                                            |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HOLOTYPE_DATA_SOURCE=live` with a working Pro key             | **Not yet exercised.** The client exists and its endpoint specs are tested, but no live call has been made from this codebase. The plan tier the holder and liquidity-event endpoints need is also unconfirmed |
| A funded anchoring keypair and `HOLOTYPE_ANCHOR_MODE=memo`     | **Not yet exercised.** `MemoAnchorer` is implemented and unit-tested against a fake connection; no anchor transaction has been broadcast                                                                       |
| Records captured days apart, on a store that survives restarts | `HOLOTYPE_STORE=file` is the default and does survive. Daily captures must start now, or there is no diff to show on 13 December                                                                               |
| A hero token                                                   | Chosen from the candidate set, not before. See below                                                                                                                                                           |

Both of the first two must be proved working well before the recording, not on the day.

## The three-minute script

| Time      | Beat           | On screen                                                                                                                                                          | What is said                                                                                                                        |
| --------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 0:00–0:20 | The problem    | The token's GeckoTerminal page today: liquidity near zero, holder list changed                                                                                     | "Ten days ago this token had $180k of liquidity. Can you prove what it looked like? Neither could we." Figures are the real token's |
| 0:20–0:50 | The record     | Its Holotype record from day 2: pools, top holders with share, GT score, mint authority, three caveat flags. Point at the capture time and the catalogue number    | What was preserved, field by field. Name the capture time out loud                                                                  |
| 0:50–1:30 | The diff       | The latest record beside it in `/compare`: liquidity down 96%, top holder exited, holder count falling                                                             | Observations only. "Liquidity fell 96.2%." Never "rug", never "scam"                                                                |
| 1:30–2:10 | The proof      | `/verify`: the page downloads the record, recomputes the hash, fetches the Solana transaction, stamps green. Then change one digit in the JSON live; it stamps red | "No wallet, no account. The hash is on Solana and you can check it yourself."                                                       |
| 2:10–2:35 | The citation   | Copy the footnote into a newsletter draft; click through from the draft back to the record                                                                         | The thing a writer actually takes away                                                                                              |
| 2:35–3:00 | Why it matters | The list of endpoints used, and the "Data provided by CoinGecko" credit                                                                                            | "The long tail is where data is thinnest and disappears fastest. Holotype gives it a memory anyone can check."                      |

Conditional insert, **only if the zkFetch stretch works** (it is unbuilt and untested, so plan on
it not existing): at 2:05, "and this field is provably from CoinGecko's own server", showing the
proof verified on Solana. If it has not verified on devnet in a run of our own, this line does not
get said. See `docs/VERIFICATION.md`.

The red stamp at 1:30–2:10 is the most persuasive twenty seconds in the demo. A check nobody has
seen fail is not a check. Do it live.

## Demo rules

These are not stylistic preferences. Breaking one of them is worse than a weaker demo.

1. **Everything shown is live and real.** Real token, real captures, real transaction.
2. **Label any historical reconstruction on screen**, in words, while it is visible. If the
   fallback is used, the viewer learns that from us before they could notice it themselves.
3. **Observation-only language.** "Liquidity fell 96%", "the largest holder's balance went to
   zero", "the top 10 hold 71.4%". Never "rug", "scam", "fraud", "theft". No wallet is linked to a
   person, a team or a company — not in the script, not in an aside.
4. **The "Data provided by CoinGecko" credit is visible** on every screen that shows data, and is
   pointed at once, out loud.
5. **Pre-load the records so no step waits on the network**, and keep a recorded backup video. A
   capture that takes 20 seconds on camera is 20 seconds of nothing.
6. **State the limits in the demo, not only in the README.** Specifically: the top-holder list is
   capped at 40 by the API, and the hash proves the record is unchanged, not that we reported
   CoinGecko faithfully. Saying this costs eight seconds and buys the rest of the pitch its
   credibility.

## Running the capture loop

The hero token has to be recorded while it collapses; it cannot be found afterwards, because the
"before" state is exactly what stops being available. `scripts/watch-launches.mjs` keeps that
recording running.

```bash
npm run watch:discover   # add new pumpswap launches to the watchlist
npm run watch:capture    # capture a record for every watched token
npm run watch            # both, in that order
npm run watch:report     # which watched tokens have fallen the furthest
```

The watchlist lives at `.holotype/watchlist.json` and is not committed.

### What it selects, and why that is honest

Tokens are chosen before anyone can know what they will do, on age and starting liquidity alone:

| Setting                 | Default | Meaning                                          |
| ----------------------- | ------- | ------------------------------------------------ |
| `WATCH_MIN_RESERVE_USD` | 5000    | Ignore pools that never had meaningful liquidity |
| `WATCH_MAX_AGE_HOURS`   | 24      | Only pools created in the last day               |
| `WATCH_MAX_TOKENS`      | 50      | Stop adding once the watchlist is this large     |
| `WATCH_PAGES`           | 3       | Megafilter pages to scan, 20 pools each          |

Nothing is staged, nothing is excluded after the fact, and every record is a real capture made
before the outcome was known. If none of the watched tokens collapses, that is the result and the
fallback below applies — do not go looking for a token that already died and present it as though
it had been watched.

### Scheduling it

Every six hours gives a finer diff than daily and costs about 1,800 calls a day against a 500,000
credit budget. On macOS, `crontab -e`:

```cron
0 */6 * * * cd /path/to/holotype && /usr/local/bin/node scripts/watch-launches.mjs >> .holotype/watch.log 2>&1
```

Two dependencies worth settling early:

- **A Holotype instance must be reachable** at `HOLOTYPE_URL` (default `http://localhost:3000`).
  A laptop that sleeps will miss runs, so a deployed instance is more reliable than a local one,
  and the submission needs a live URL anyway.
- **The store must persist.** The file store is fine locally; a serverless deployment needs the
  Postgres backend, or captures will be written somewhere that does not survive.

### Reading the report

`npm run watch:report` ranks watched tokens by the fall in total pool liquidity between their
first and latest capture, and prints a `/compare` link for each.

Figures marked `*` are summed from the pools in the record, because CoinGecko publishes no total
reserve for a token this new. The records themselves report the total as unavailable rather than
as a number; the sum exists only to rank candidates, and no record ever shows a derived figure as
a reported one.

Read the top candidate's compare page before building the demo on it.

## Choosing the hero token honestly

The demo needs a token that collapsed inside the hackathon window. We cannot arrange that and must
not appear to have arranged it, so the selection procedure is fixed in advance.

1. **Day 2 (today).** Capture 30 to 50 brand-new Solana launchpad tokens, found with CoinGecko's
   megafilter filtered by launchpad DEX. Capture them all, before knowing anything about any of
   them.
2. **Daily.** Re-capture the same set, every day, with no additions. The candidate set is closed
   on day 2; a token that launches on day 7 is not eligible, however good a story it would make.
3. **Expect some to collapse, do not count on it.** Solidus Labs reported that most of the Solana
   pools they studied showed abrupt liquidity withdrawals. That is their finding about their
   sample, not our prediction about ours, and it is the reason for capturing dozens rather than
   one.
4. **Pick by a stated criterion.** The largest fall in `market.totalReserveUsd` between the first
   and the latest capture. State the criterion in the submission so the choice is reproducible.
5. **Say the denominator.** On camera or in the submission notes: how many tokens were captured,
   and how many collapsed. A hero token picked from 40 is honest. A hero token presented as if it
   were the only one we looked at is not.
6. **Never stage, never fabricate, never help one along.** No capture that we caused, no token we
   or anyone we know launched, no synthetic token presented as real.

Two things that are not the hero token and must never be dressed as one:

- Fixture data. `capture.dataSource` says `fixture`, and that is visible on the record page.
- A token that fell for a dull reason, like the whole market dropping. Check that the token's fall
  is specific before building a script around it.

## If nothing collapses in the window

Likely enough to plan for. The fallback, in preference order:

1. **A reconstructed historical event, labelled.** Use `onchain.liquidity_events` data to show a
   past collapse on a token outside the candidate set. The record of that reconstruction is a real
   record with a real capture time — what it preserves is a window on history, not a live
   observation. Say so on screen and in the script: "this collapse happened before we started
   capturing; the record was made today, and it shows what the API still remembers."
2. **The smaller real change.** A 30% liquidity fall, two holders exiting and a falling holder
   count is a weaker story and a completely honest one. The diff is the feature, not the size of
   the number.
3. **The fixture pair, labelled as synthetic.** `day-02` and `day-11` of the synthetic fixture
   token exist precisely so the diff has something to show when reality does not oblige. Say the
   word "synthetic" while it is on screen, and use it only to demonstrate the mechanism, never to
   stand in for a real event.

What the fallback does not change: the verify step, the citation step and the closing argument are
identical. The product does not depend on a token dying on schedule, and the demo should not sound
as though it does.

## Checks before submission

| Check                                                                         | Why                                                                                                                                    |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| No API key anywhere in the repository, the video or the browser's network tab | A leaked key disqualifies the submission. `npm run scan:secrets` covers the repository; the video and the dev tools are a manual check |
| The verify page works from a different machine, logged out, with no wallet    | That is the claim being made                                                                                                           |
| The record page shows the CoinGecko credit on every data screen               | Attribution requirement                                                                                                                |
| Nothing in the recording says "rug", "scam" or names a wallet owner           | Editorial rule, and a defamation risk                                                                                                  |
| The limits are stated: 40-holder cap, server-trust gap                        | Honesty, and it pre-empts the judge who would raise it                                                                                 |
| The backup video plays                                                        | The live demo will be the one that breaks                                                                                              |
