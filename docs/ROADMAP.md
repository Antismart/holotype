# Roadmap: 1 to 15 December 2026

Core capture and anchoring finish by 6 December, so that every later day improves a product that
already works. Submission-ready on 13 December, two days before the 15 December 23:59 UTC
deadline. The zkFetch stretch is boxed into 9 to 11 December and dropped if it slips.

Two builders. Work started 1 December. Today is 2 December, so this is day 2 of 15.

## Gates

A gate is done when the sentence in the third column is true of a running system, not when the
code exists.

| Gate                       | Date             | Done means                                                                                                                                                                        | Status today                                                                                                                                                                                         |
| -------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1 Rules confirmed         | 1 Dec            | The official hackathon page is read in full; the fourth track, the judging criteria and the Solana network requirements are noted; scope adjusted if any of them changes the plan | **Unverified.** The discovery report was written from secondary sources and the official page was unreachable from it. No outcome has been recorded                                                  |
| G2 Capture worker          | 4 Dec            | Any Solana mint returns a complete record JSON in under 20 seconds, with retries, and with per-endpoint errors shown rather than hidden                                           | Code complete, unproven. The client, normaliser and stores have landed; `tsc` is clean and the test suite passes. No live call has been made, so the under-20-seconds half of the gate is unmeasured |
| G3 Solana anchoring        | 6 Dec            | A memo transaction per record on devnet, then mainnet; the signature is stored with the record and linked from the record page                                                    | Code complete, unproven. `memo.ts`, `anchor.ts` and `verify.ts` have landed with tests against an injected fake connection. No transaction has been broadcast on any cluster                         |
| G4 Record and verify pages | 8 Dec            | A stranger opens a record link, reads it, presses Verify, and sees a green match without a wallet                                                                                 | Code complete, untested by a stranger. All routes exist, including `/verify`. Nobody outside the team has tried the gate's sentence                                                                  |
| G5 Writer interviews       | 2–10 Dec         | Five conversations with crypto writers or investigators, and at least one of them uses a real citation in real work                                                               | Not started. Starts today                                                                                                                                                                            |
| G6 Diff and citations      | 9 Dec            | Two records of the same mint show field-level changes; the plain footnote, APA and Chicago formats each copy cleanly into a draft                                                 | Code complete. `diff.ts`, `citation.ts` and `/compare` have landed; the copy-cleanly half has not been checked by pasting into a real draft                                                          |
| G7 zkFetch stretch         | 9–11 Dec         | One endpoint's response carries a Reclaim proof that verifies on Solana devnet. If it does not, the gate is met by documenting it honestly as a next step                         | Not started. **Unbuilt and untested**; nothing in `src/` refers to it. See `docs/VERIFICATION.md`                                                                                                    |
| G8 Polish                  | 12 Dec           | The Holotype identity is applied; empty, error and slow states are designed rather than default; the CoinGecko credit is on every data screen                                     | Not started. The stylesheet and components exist; the designed empty, error and slow states do not                                                                                                   |
| G9 Demo and submission     | 13 Dec           | A three-minute video, a README stating the architecture and the limits, a public repository with no secrets, and a live URL                                                       | Not started                                                                                                                                                                                          |
| Deadline                   | 15 Dec 23:59 UTC | Submitted                                                                                                                                                                         | —                                                                                                                                                                                                    |

The report fixes four of these dates: G1 on day 1, capture and anchoring complete by day 6, the
stretch boxed into days 9 to 11, and submission-ready on 13 December. G2, G4, G6 and G8 are our
reading of the gaps between them, and are the dates to move first if something slips.

## The two days of slack

14 and 15 December are not work days in this plan. They absorb the submission form being slower
than expected, a deploy that breaks, a judge's question that needs an answer in the README, or a
re-record of the video. Spending them on a feature converts the whole plan's safety margin into
one more feature, which is a bad trade on 14 December.

## Running work that is not a gate

| Work                                                                                   | Dates                 | Why it cannot wait                                                                                                 |
| -------------------------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Daily re-capture of the 30 to 50 candidate launchpad tokens                            | From 2 Dec, every day | The diff in the demo needs two captures days apart. Start late and there is nothing to compare. See `docs/DEMO.md` |
| CoinGecko docs and developer channels: point-in-time holders, and redistribution terms | 1–3 Dec               | A licence answer could change what the product may publish                                                         |
| Pitch the one-sentence summary to three Superteam members                              | 5 Dec                 | Checks that the idea survives one hearing                                                                          |
| Show the verify page to two non-crypto editors                                         | 9 Dec                 | Checks that "verified" means to them what we think it means                                                        |

The pass signals for those last three, from the report: three of five interviewees say they would
cite a record and one uses one in real work; the Superteam members repeat the idea back correctly
after one hearing; the editors can explain what "verified" means unaided.

## Cut order

In this order, when time runs short. Cutting from the top costs the least.

| #   | Cut                                                    | What survives it                                                                                                                                  |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | The zkFetch stretch                                    | The product's claim stays exactly where it is today: unchanged since capture, not provably from CoinGecko. Documented as the next step            |
| 2   | SAS attestation                                        | The memo. Records still anchor; the claim is just not typed or queryable on chain                                                                 |
| 3   | Chicago and APA citation formats                       | The plain footnote, which is the format a newsletter writer actually pastes                                                                       |
| 4   | The listed-coin section for tokens with a CoinGecko id | Every onchain field. `coinData` already reports `status: 'skipped'` for tokens without an id, so the record degrades the same way it already does |

## Never cut

| Never cut       | Why                                                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Capture         | There is no product without a record                                                                                                  |
| Anchoring       | Remove it and "unchanged since capture" becomes "trust us"                                                                            |
| The verify page | The claim is only worth something if a stranger can check it without a wallet and without our help                                    |
| The diff        | It is what makes a record useful rather than merely archived. It is also the moment in the demo where a judge understands the problem |

Four things are not features and are not on either list, because they are not negotiable: the API
key stays server-side, no number is fabricated, records state observations rather than verdicts,
and normalisation stays deterministic. They are in `CONTRIBUTING.md` as review rules.

## What would make us change plan

From the report, and still true: if the writer interviews show that writers do not care about
provable records, the fallback is Concept B, the listing-representation mirror for token teams,
which reuses most of the capture worker. That decision belongs before 9 December. After that, the
remaining time is better spent finishing than switching.
