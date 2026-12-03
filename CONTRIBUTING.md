# Contributing

Four commands get you running, and one command tells you whether your change is acceptable:
`npm run verify`. The rest of this page is the ownership boundaries, the commit convention, the
four product rules that are also review rules, and how to keep a key out of the repository.

`scripts/scan-secrets.sh` refers to this file as `docs/CONTRIBUTING.md`. It lives at the
repository root; the script's comment is out of date.

## Run it

```sh
npm install
cp .env.example .env.local      # edit if you have a key; the defaults work without one
npm run dev                     # http://localhost:3000
npm run verify                  # format, types, tests, secret scan
```

The defaults in `.env.example` are chosen so that a fresh clone runs end to end with no CoinGecko
key and no funded Solana keypair:

| Variable               | Default   | Effect                                                                       |
| ---------------------- | --------- | ---------------------------------------------------------------------------- |
| `HOLOTYPE_DATA_SOURCE` | `fixture` | Replays checked-in synthetic fixtures. No network, no key                    |
| `HOLOTYPE_STORE`       | `file`    | One JSON file per record under `.holotype/records`, which survives a restart |
| `HOLOTYPE_ANCHOR_MODE` | `none`    | Computes the hash, broadcasts nothing, and says so in `anchor.mode`          |

`loadConfig()` rejects impossible combinations at startup rather than halfway through a capture:
`live` with no `COINGECKO_API_KEY`, `postgres` with no `DATABASE_URL`, `memo` with no
`SOLANA_ANCHOR_SECRET_KEY`.

As of 2 December every module has landed and `npm run verify` passes. One thing that follows
from the day-2 state, so it does not surprise you: the app runs on synthetic fixtures unless you
set `HOLOTYPE_DATA_SOURCE=live`, and `capture.dataSource` says `fixture` in every record it
produces.

While other people's modules are still moving, work module by module rather than on the whole
tree:

```sh
npx tsc --noEmit                # expect errors in paths other people own; report, do not fix
npx vitest run src/lib/record    # your module's tests
npx prettier --check src/lib/record
```

What `npm run verify` runs, in order: `prettier --check .`, `tsc --noEmit`, `vitest run`,
`scripts/scan-secrets.sh`. CI additionally runs `next lint` and `next build`.

## Ownership boundaries

Do not create or edit files outside your own list. If you need a change in someone else's module,
report it; do not reach in.

| Owner              | Paths                                                                                                                                               |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Record core        | `src/lib/record/**`                                                                                                                                 |
| CoinGecko          | `src/lib/coingecko/**`                                                                                                                              |
| Solana             | `src/lib/solana/**`                                                                                                                                 |
| Web                | `src/app/**`, `public/**`                                                                                                                           |
| Integration (lead) | `src/lib/capture/**`, `src/lib/store/**`, `src/lib/config/**`                                                                                       |
| Lead only          | `README.md`, `package.json`, `tsconfig.json`, `eslint.config.mjs`, `next.config.ts`, `vitest.config.ts`, `.env.example`, `scripts/**`, `.github/**` |
| Technical writer   | `docs/**`, `CONTRIBUTING.md`                                                                                                                        |

`src/lib/record/types.ts` is the single source of truth for shared types and belongs to Record
core. Every other module imports from `@/lib/record/types` rather than restating a shape.

Two rules that follow from this and get enforced in review:

1. **No local stubs for another module.** Import the real symbol. A stub that drifts from the
   contract is worse than a compile error.
2. **No new dependency.** If you believe you need one, stop and report it. The lead handles
   `package.json` and the lock file.

## Commit convention

Conventional Commits. Subject in the imperative mood, under 72 characters, no full stop. The body
explains **why**, because the diff already shows what.

```
feat(record): define the v1 record schema

Fix the field names and types before the normaliser and the pages are
written, so a later rename cannot change the hash of records already
captured.
```

| Part     | Rule                                                                                                                                                           |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Type     | `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `perf`, `build`, `ci`                                                                                      |
| Scope    | The module directory: `record`, `coingecko`, `solana`, `capture`, `store`, `config`, `web`, `docs`. Omit it only for repository-wide changes                   |
| Subject  | Imperative, under 72 characters, lower case after the colon, no trailing full stop. "add the memo parser", not "added the memo parser" or "adds a memo parser" |
| Body     | Wrapped at 72 characters. Why this change, what it rules out, what you decided against. Omit it only when the subject genuinely says everything                |
| Breaking | `feat(record)!:` plus a `BREAKING CHANGE:` footer. For anything touching the record schema, say in the body what it does to existing hashes                    |

Commits that will be sent back: `fix stuff`, `wip`, `update files`, a subject that restates the
file name, and a body that repeats the diff in prose.

## Review rules

The four product rules are not aspirations. A change that breaks one does not get merged, however
well it is written.

### 1. Observations, never verdicts

Records state what was observed. They do not grade, predict or accuse.

| Reject                                                           | Accept                                        |
| ---------------------------------------------------------------- | --------------------------------------------- |
| "dangerous concentration"                                        | "the top 10 holders hold 71.4% of supply"     |
| "rug", "scam", "fraud", "theft", "suspicious" anywhere in output | "liquidity fell 96.2% between captures"       |
| A risk score, a grade, a traffic light of our own                | `quality.gtScore` passed through untouched    |
| "the developer wallet"                                           | The address, with CoinGecko's label or `null` |
| A trading link, a price target, "likely to"                      | Nothing. We do not do this                    |

`Caveat.severity` orders caveats for reading. It is not a risk rating, and a reviewer should push
back on any copy that reads it as one.

### 2. No fabricated data, ever

Every number in a record traces to a named source call.

- A field we could not fetch is `null`, and the failure is recorded in `capture.sources`. Never
  `0`, never `''`, never `'unknown'`, never a last-known value.
- `??`, `||` and `?:` with a numeric or string fallback inside normalisation are the usual way
  this rule gets broken. Look for them.
- Fixtures are labelled synthetic, in the record (`capture.dataSource: 'fixture'`), in
  `src/lib/coingecko/fixtures/*/README.md`, and on screen.
- No value is carried over from a previous capture. A record is one moment.

### 3. The API key never reaches the browser

- No `NEXT_PUBLIC_` variable holds a key. `NEXT_PUBLIC_BASE_URL` is the only public variable, and
  it is a URL.
- No key in a client component, and no `'use client'` file that imports `@/lib/coingecko` or
  `@/lib/config/env`.
- The key goes in the `x-cg-pro-api-key` header, never in a query string, because query strings
  end up in logs.
- Every `SourceCall.endpoint` stored in a record has the key stripped. There is a test for this;
  keep it passing.

### 4. Determinism

Given the same raw inputs and the same `recordId` and `capturedAt`, the normaliser must produce
byte-identical canonical JSON.

- No `Date.now()`, no `new Date()`, no `Math.random()`, no `crypto.randomUUID()` inside
  normalisation. Time and entropy are arguments, injected by the caller.
- No dependence on object key insertion order, `Set` or `Map` iteration order, or the order in
  which concurrent promises happened to settle.
- No locale-dependent formatting: no `toLocaleString`, no `Intl`, no `localeCompare` on anything
  that ends up in a record.
- Array order is data. `pools`, `topHolders`, `trades`, `liquidityEvents` and `sources` are
  ordered deliberately, and re-sorting one changes the hash of every record that follows.
- The test that catches a regression here is the cheap one: normalise the same input twice and
  assert the hashes are equal.

## Secrets

A leaked key disqualifies the submission. Treat it as that serious.

| Rule                                                                                    | Detail                                                                     |
| --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Real values live in `.env.local` only                                                   | It is git-ignored. `.env.example` carries names and comments, never values |
| Never paste a key into a commit, an issue, a comment, a test, a fixture or a screenshot | Including a redacted-looking one                                           |
| Never put a key in a URL                                                                | Header only, so it stays out of logs and out of `SourceCall.endpoint`      |
| The anchoring keypair holds minimal SOL and gets rotated before mainnet                 | It signs memo transactions and nothing else                                |
| If a key is exposed, rotate it first and clean history second                           | Rotation is what actually helps                                            |

Install the pre-commit hook once, per clone:

```sh
git config core.hooksPath .githooks
```

That points git at `.githooks/pre-commit`, which runs `scripts/scan-secrets.sh`. The same script
runs in CI and in `npm run verify`, so it cannot be skipped by forgetting the hook — but the hook
is what stops a key reaching a commit in the first place, which is the only moment that is cheap
to fix. To check by hand:

```sh
npm run scan:secrets
```

It fails on anything tracked by git that looks like a CoinGecko key, an exported Solana keypair, a
PEM private key or a Postgres DSN with a password in it, and on `.env` being tracked at all.

## Tests

| Expectation                                    | Detail                                                                                                                                                                                                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **No network in unit tests.** Ever             | Not to CoinGecko, not to an RPC node, not to localhost. A test suite that needs the internet is a test suite that fails during the demo                                                                                                                 |
| **Inject the doubles**                         | `CoinGeckoClientOptions` takes `fetchImpl`, `now` and an injectable `sleep`; `CaptureDependencies` takes `config`, `store`, `now` and `entropy`; `MintReader` and `Anchorer` have fixture implementations. Use them rather than monkey-patching globals |
| Parse buffers, do not fetch them               | The 82-byte SPL Token mint layout parser is tested against hand-built buffers, including a Token-2022 program id                                                                                                                                        |
| Test the failure paths                         | Retry on 429 and 5xx, timeout, one endpoint failing without failing the bundle, key redaction, a malformed memo, a tampered record                                                                                                                      |
| Write tests that would fail if the logic broke | A test that passes against a stubbed-out implementation is not a test                                                                                                                                                                                   |
| Fixtures are synthetic and say so              | `src/lib/coingecko/fixtures/<variant>/README.md` states plainly that they are hand-written to the documented response shapes and are not real market data                                                                                               |

Run them:

```sh
npx vitest run                  # everything
npx vitest run src/lib/record    # one module
npm run test                     # what CI runs
```

## Definition of done

Before you report a module finished:

1. `npx tsc --noEmit` passes for the files you own. Errors in other people's paths get reported,
   not fixed.
2. `npx vitest run src/lib/<yours>` passes.
3. `npx prettier --check` is clean on your files.
4. No `any` outside a narrow, commented boundary cast. No `@ts-ignore`. No leftover
   `console.log`. No `TODO` without a sentence saying what and why.
5. Every exported symbol has a short TSDoc comment saying what it does **and what it does not
   do**. The second half is the useful half.
6. British English in comments and copy, to match what is already there: normalise, canonicalise,
   behaviour, licence.
7. Report: files written, exports provided, test count, anything you could not do, and any
   assumption the lead should check.
