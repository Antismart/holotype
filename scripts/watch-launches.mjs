#!/usr/bin/env node
/**
 * Watch fresh Solana launchpad tokens so the demo has a real collapse to show.
 *
 * The demo opens on a token whose liquidity vanished *during* the hackathon. That cannot be
 * arranged on the day: it has to be recorded while it happens. This script keeps a watchlist of
 * newly created pumpswap pools and captures a Holotype record for each one, repeatedly, so that
 * whichever token dies has a dated "before" record already on file.
 *
 * Nothing here is staged. The script picks tokens by age and starting liquidity alone, before
 * anyone knows what they will do, and every figure in the resulting records comes from a real
 * capture. If none of them collapses, that is the answer and the fallback in docs/DEMO.md applies.
 *
 *   node scripts/watch-launches.mjs discover   # add new launches to the watchlist
 *   node scripts/watch-launches.mjs capture    # capture a record for everything watched
 *   node scripts/watch-launches.mjs report     # which ones have fallen the furthest
 *   node scripts/watch-launches.mjs            # discover, then capture
 *
 * Needs COINGECKO_API_KEY (read from .env.local) and a running Holotype instance
 * (HOLOTYPE_URL, default http://localhost:3000).
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const WATCHLIST = path.join(ROOT, '.holotype', 'watchlist.json');

const CONFIG = {
  holotypeUrl: (process.env.HOLOTYPE_URL ?? 'http://localhost:3000').replace(/\/+$/, ''),
  apiBase: process.env.COINGECKO_API_BASE_URL ?? 'https://pro-api.coingecko.com/api/v3',
  apiKeyHeader: process.env.COINGECKO_API_KEY_HEADER ?? 'x-cg-pro-api-key',
  /** Only watch pools that started with at least this much liquidity. */
  minReserveUsd: Number(process.env.WATCH_MIN_RESERVE_USD ?? 5000),
  /** Only watch pools created within this many hours. */
  maxAgeHours: Number(process.env.WATCH_MAX_AGE_HOURS ?? 24),
  /** How many megafilter pages to scan, 20 pools each. */
  pages: Number(process.env.WATCH_PAGES ?? 3),
  /** Stop adding once the watchlist reaches this size. */
  maxWatched: Number(process.env.WATCH_MAX_TOKENS ?? 50),
  /** Pause between captures, to stay well inside the rate limit. */
  delayMs: Number(process.env.WATCH_DELAY_MS ?? 1500),
};

/** Read .env.local without a dependency. Values are never logged. */
function loadEnvLocal() {
  const file = path.join(ROOT, '.env.local');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, name, raw] = match;
    if (process.env[name] === undefined) {
      process.env[name] = raw.trim().replace(/^["']|["']$/g, '');
    }
  }
}

function readWatchlist() {
  if (!existsSync(WATCHLIST)) return { tokens: {} };
  try {
    return JSON.parse(readFileSync(WATCHLIST, 'utf8'));
  } catch {
    console.error(`Watchlist at ${WATCHLIST} is unreadable; starting a new one.`);
    return { tokens: {} };
  }
}

function writeWatchlist(list) {
  mkdirSync(path.dirname(WATCHLIST), { recursive: true });
  writeFileSync(WATCHLIST, `${JSON.stringify(list, null, 2)}\n`, 'utf8');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const usd = (n) =>
  n === null || n === undefined
    ? '—'
    : `$${Number(n).toLocaleString('en-GB', { maximumFractionDigits: 0 })}`;

async function coingecko(pathAndQuery) {
  const key = process.env.COINGECKO_API_KEY;
  if (!key) {
    throw new Error('COINGECKO_API_KEY is not set. Put it in .env.local.');
  }
  const response = await fetch(`${CONFIG.apiBase}${pathAndQuery}`, {
    headers: { [CONFIG.apiKeyHeader]: key, accept: 'application/json' },
  });
  if (!response.ok) {
    throw new Error(`CoinGecko ${pathAndQuery.split('?')[0]} returned ${response.status}`);
  }
  return response.json();
}

async function discover() {
  const list = readWatchlist();
  const before = Object.keys(list.tokens).length;
  const cutoff = Date.now() - CONFIG.maxAgeHours * 3600_000;
  let scanned = 0;
  let added = 0;

  for (let page = 1; page <= CONFIG.pages; page += 1) {
    if (Object.keys(list.tokens).length >= CONFIG.maxWatched) break;
    const body = await coingecko(
      `/onchain/pools/megafilter?networks=solana&dexes=pumpswap&sort=pool_created_at_desc&page=${page}`,
    );
    const pools = Array.isArray(body?.data) ? body.data : [];
    if (pools.length === 0) break;

    for (const pool of pools) {
      scanned += 1;
      const attributes = pool?.attributes ?? {};
      const createdAt = Date.parse(attributes.pool_created_at ?? '');
      const reserve = Number(attributes.reserve_in_usd ?? 0);
      const mint = String(pool?.relationships?.base_token?.data?.id ?? '').replace(/^solana_/, '');

      if (!mint) continue;
      if (!Number.isFinite(createdAt) || createdAt < cutoff) continue;
      if (!(reserve >= CONFIG.minReserveUsd)) continue;
      if (list.tokens[mint]) continue;
      if (Object.keys(list.tokens).length >= CONFIG.maxWatched) break;

      list.tokens[mint] = {
        mint,
        name: attributes.name ?? null,
        poolAddress: attributes.address ?? null,
        poolCreatedAt: attributes.pool_created_at ?? null,
        initialReserveUsd: reserve,
        firstSeen: new Date().toISOString(),
        captures: [],
      };
      added += 1;
      console.log(
        `  + ${(attributes.name ?? mint).padEnd(22)} ${usd(reserve).padStart(10)}  ${attributes.pool_created_at}`,
      );
    }
    await sleep(250);
  }

  writeWatchlist(list);
  console.log(
    `\nScanned ${scanned} pools. Added ${added}. Watching ${Object.keys(list.tokens).length} (was ${before}).`,
  );
}

async function capture() {
  const list = readWatchlist();
  const mints = Object.keys(list.tokens);
  if (mints.length === 0) {
    console.log('Watchlist is empty. Run `discover` first.');
    return;
  }

  let ok = 0;
  let failed = 0;
  for (const mint of mints) {
    const entry = list.tokens[mint];
    try {
      const response = await fetch(`${CONFIG.holotypeUrl}/api/captures`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mint }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error ?? `HTTP ${response.status}`);
      entry.captures.push({
        recordId: body.recordId,
        hash: body.hash,
        at: new Date().toISOString(),
      });
      ok += 1;
      console.log(`  ok    ${(entry.name ?? mint).padEnd(22)} ${body.recordId}`);
    } catch (cause) {
      failed += 1;
      console.log(
        `  FAIL  ${(entry.name ?? mint).padEnd(22)} ${cause instanceof Error ? cause.message : cause}`,
      );
    }
    await sleep(CONFIG.delayMs);
  }

  writeWatchlist(list);
  console.log(`\nCaptured ${ok}, failed ${failed}, across ${mints.length} watched tokens.`);
}

/**
 * Total liquidity for one record, and whether it had to be derived.
 *
 * CoinGecko does not publish a total reserve for a token this new, and the record leaves the
 * field null rather than inventing one — correct, since a record states what the source said.
 * For ranking only, this sums the pools the record does hold, and says so, so that a derived
 * figure is never mistaken for a reported one. The record itself is untouched.
 */
function reserveOf(record) {
  const reported = record.market.totalReserveUsd;
  if (reported !== null && reported !== undefined)
    return { value: Number(reported), derived: false };
  const pools = Array.isArray(record.pools) ? record.pools : [];
  if (pools.length === 0) return { value: null, derived: false };
  const sum = pools.reduce((total, pool) => total + Number(pool.reserveUsd ?? 0), 0);
  return { value: sum, derived: true };
}

async function report() {
  const list = readWatchlist();
  const rows = [];

  for (const entry of Object.values(list.tokens)) {
    if (entry.captures.length < 2) continue;
    const first = entry.captures[0];
    const last = entry.captures[entry.captures.length - 1];
    const [a, b] = await Promise.all([fetchRecord(first.recordId), fetchRecord(last.recordId)]);
    if (!a || !b) continue;

    const start = reserveOf(a.record);
    const end = reserveOf(b.record);
    // Only compare like with like: a reported total against a derived sum would be meaningless.
    if (start.derived !== end.derived) continue;
    const from = start.value;
    const to = end.value;
    const change = from !== null && from > 0 && to !== null ? ((to - from) / from) * 100 : null;
    rows.push({
      name: entry.name ?? entry.mint,
      mint: entry.mint,
      from,
      to,
      change,
      derived: start.derived,
      first,
      last,
    });
  }

  // Unknown changes sort last; the biggest fall sorts first.
  rows.sort((x, y) => (x.change ?? Infinity) - (y.change ?? Infinity));

  if (rows.length === 0) {
    console.log('No token has two captures yet. Run `capture` again tomorrow.');
    return;
  }

  console.log('\nBiggest falls in total pool liquidity, first capture to latest:\n');
  console.log(
    `  ${'TOKEN'.padEnd(22)} ${'FIRST'.padStart(11)} ${'LATEST'.padStart(11)} ${'CHANGE'.padStart(9)}  COMPARE`,
  );
  let anyDerived = false;
  for (const row of rows.slice(0, 15)) {
    const pct = row.change === null ? '—' : `${row.change.toFixed(1)}%`;
    if (row.derived) anyDerived = true;
    console.log(
      `  ${row.name.padEnd(22)} ${(usd(row.from) + (row.derived ? '*' : '')).padStart(11)} ` +
        `${(usd(row.to) + (row.derived ? '*' : '')).padStart(11)} ${pct.padStart(9)}  ` +
        `${CONFIG.holotypeUrl}/compare?from=${row.first.recordId}&to=${row.last.recordId}`,
    );
  }
  if (anyDerived) {
    console.log(
      '\n  * summed from the pools in the record, because CoinGecko published no total for a token',
    );
    console.log(
      '    this new. The records themselves report the total as unavailable, not as a number.',
    );
  }
  console.log(
    '\nThe top row is the strongest demo candidate. Open its compare link and read it before using it.',
  );
}

async function fetchRecord(recordId) {
  try {
    const response = await fetch(`${CONFIG.holotypeUrl}/api/records/${recordId}`);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

async function main() {
  loadEnvLocal();
  const command = process.argv[2] ?? 'all';
  if (command === 'discover') return discover();
  if (command === 'capture') return capture();
  if (command === 'report') return report();
  if (command === 'all') {
    await discover();
    console.log('');
    return capture();
  }
  console.error(`Unknown command "${command}". Use discover, capture, report, or no argument.`);
  process.exitCode = 1;
}

main().catch((cause) => {
  console.error(cause instanceof Error ? cause.message : cause);
  process.exitCode = 1;
});
