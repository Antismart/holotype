/**
 * Caveats: the reading aids attached to a record.
 *
 * A caveat states something a reader would otherwise have to work out from the tables, and it
 * states it with the number attached. It is never a verdict. There is no score here, no
 * prediction, no advice and no word like "rug", "scam" or "unsafe" — a token whose mint authority
 * is live and whose top ten holders hold 71% of supply gets exactly those two sentences and the
 * figures behind them, and the reader draws their own conclusion.
 *
 * Caveats are part of the hashed record, so this function must be pure and deterministic: same
 * record in, same caveats out, in the same order, with the same characters.
 */

import type { Caveat, SourceCall, TokenRecord } from './types';
import { daysBetween } from './time';
import { formatCount, formatNumber, formatPercent, formatUsd, shortAddress } from './format';

/**
 * Every threshold a caveat depends on, in one table so that none is buried in a condition.
 *
 * The numbers are editorial choices about what is worth pointing out, not claims about risk.
 * Changing one changes the caveats on future records (and so their hashes), which is why they
 * live here and are quoted in the evidence of the caveats that use them.
 */
export const CAVEAT_THRESHOLDS = {
  /** Combined share of supply held by the top ten holders, in percent, worth pointing out. */
  top10SharePct: 50,
  /** Share of supply held by one single holder, in percent, worth pointing out. */
  singleHolderSharePct: 20,
  /** Total pool reserve, in USD, below which the figure is worth stating plainly. */
  minTotalReserveUsd: 10_000,
  /** Length at which the upstream holder list is known to be truncated (Solana). */
  topHoldersListCap: 40,
  /** Age, in days, under which a token's earliest known pool creation is worth noting. */
  newTokenDays: 7,
} as const;

/** The record as it exists while caveats are still being computed. */
type RecordWithoutCaveats = Omit<TokenRecord, 'caveats'>;

/** Holder count stated as a figure, or an explicit note that it was not reported. */
function holderCountPhrase(holderCount: number | null): string {
  return holderCount === null
    ? 'holderCount not reported'
    : `holderCount = ${formatCount(holderCount)}`;
}

/** The oldest pool creation time in the record, which is the earliest activity we can see. */
function earliestPoolCreatedAt(record: RecordWithoutCaveats): string | null {
  let earliest: string | null = null;
  for (const pool of record.pools) {
    if (pool.createdAt === null) continue;
    if (earliest === null || pool.createdAt < earliest) earliest = pool.createdAt;
  }
  return earliest;
}

function topTenConcentration(record: RecordWithoutCaveats): Caveat | null {
  const share = record.holders.top10SharePct;
  if (share === null || share <= CAVEAT_THRESHOLDS.top10SharePct) return null;
  return {
    code: 'top-10-concentration',
    severity: 'warning',
    message: `The top 10 holders hold ${formatPercent(share)} of supply.`,
    evidence:
      `top10SharePct = ${formatNumber(share, 2)} (threshold ` +
      `${formatPercent(CAVEAT_THRESHOLDS.top10SharePct, 0)}); ` +
      `${formatCount(record.holders.topHoldersReturned)} holders returned; ` +
      `${holderCountPhrase(record.holders.holderCount)}.`,
  };
}

function singleHolderConcentration(record: RecordWithoutCaveats): Caveat | null {
  const large = record.holders.topHolders.filter(
    (holder) =>
      holder.sharePct !== null && holder.sharePct > CAVEAT_THRESHOLDS.singleHolderSharePct,
  );
  if (large.length === 0) return null;

  const detail = large
    .map(
      (holder) =>
        `rank ${holder.rank} ${shortAddress(holder.address)} = ` +
        `${formatPercent(holder.sharePct ?? 0, 2)}`,
    )
    .join('; ');
  const largest = large[0];
  const message =
    large.length === 1 && largest !== undefined
      ? `One holder holds ${formatPercent(largest.sharePct ?? 0)} of supply.`
      : `${formatCount(large.length)} holders each hold more than ` +
        `${formatPercent(CAVEAT_THRESHOLDS.singleHolderSharePct, 0)} of supply.`;

  return {
    code: 'single-holder-concentration',
    severity: 'warning',
    message,
    evidence:
      `${detail} (threshold ${formatPercent(CAVEAT_THRESHOLDS.singleHolderSharePct, 0)}); ` +
      `shares as published by the source, holders unidentified.`,
  };
}

function lowPoolReserve(record: RecordWithoutCaveats): Caveat | null {
  const reserve = record.market.totalReserveUsd;
  if (reserve === null || reserve >= CAVEAT_THRESHOLDS.minTotalReserveUsd) return null;
  return {
    code: 'low-pool-reserve',
    severity: 'warning',
    message: `Total pool reserve is ${formatUsd(reserve)}.`,
    evidence:
      `market.totalReserveUsd = ${formatUsd(reserve)} (threshold ` +
      `${formatUsd(CAVEAT_THRESHOLDS.minTotalReserveUsd)}); ` +
      `${formatCount(record.pools.length)} pools in this record.`,
  };
}

function recentlyCreated(record: RecordWithoutCaveats): Caveat | null {
  const createdAt = earliestPoolCreatedAt(record);
  if (createdAt === null) return null;
  const ageDays = daysBetween(createdAt, record.capturedAt);
  if (ageDays < 0 || ageDays >= CAVEAT_THRESHOLDS.newTokenDays) return null;
  return {
    code: 'recently-created',
    severity: 'notice',
    message:
      `The earliest pool in this record was created ${formatNumber(ageDays, 1)} days ` +
      `before capture.`,
    evidence:
      `earliest pool createdAt = ${createdAt}; capturedAt = ${record.capturedAt}; ` +
      `age ${formatNumber(ageDays, 2)} days (threshold ` +
      `${formatCount(CAVEAT_THRESHOLDS.newTokenDays)} days); pool creation is the earliest ` +
      `timestamp in this record, not necessarily the mint's.`,
  };
}

/** Supply and slot context, repeated in both authority caveats so each stands on its own. */
function chainContext(record: RecordWithoutCaveats): string {
  const { supplyRaw, decimals, slot } = record.chain;
  const supply = supplyRaw === null ? 'supplyRaw not read' : `supplyRaw = ${supplyRaw} base units`;
  const dec = decimals === null ? 'decimals not read' : `decimals = ${formatCount(decimals)}`;
  const at = slot === null ? 'slot not reported' : `read at slot ${formatCount(slot)}`;
  return `${supply}; ${dec}; ${at}`;
}

function mintAuthorityPresent(record: RecordWithoutCaveats): Caveat | null {
  const authority = record.chain.mintAuthority;
  if (authority === null) return null;
  return {
    code: 'mint-authority-present',
    severity: 'warning',
    message: 'The mint authority is set, so the supply can still be increased.',
    evidence: `chain.mintAuthority = ${authority}; ${chainContext(record)}.`,
  };
}

function freezeAuthorityPresent(record: RecordWithoutCaveats): Caveat | null {
  const authority = record.chain.freezeAuthority;
  if (authority === null) return null;
  return {
    code: 'freeze-authority-present',
    severity: 'warning',
    message: 'The freeze authority is set, so token accounts can be frozen.',
    evidence: `chain.freezeAuthority = ${authority}; ${chainContext(record)}.`,
  };
}

function holderListCapped(record: RecordWithoutCaveats): Caveat | null {
  if (!record.holders.topHoldersCapped) return null;
  return {
    code: 'holder-list-capped',
    severity: 'info',
    message:
      `The holder list stops at ${formatCount(CAVEAT_THRESHOLDS.topHoldersListCap)} entries, ` +
      `which is the most the source publishes.`,
    evidence:
      `topHoldersReturned = ${formatCount(record.holders.topHoldersReturned)} ` +
      `(cap ${formatCount(CAVEAT_THRESHOLDS.topHoldersListCap)}); ` +
      `${holderCountPhrase(record.holders.holderCount)}; holders beyond the cap are not in ` +
      `this record.`,
  };
}

function noCoingeckoId(record: RecordWithoutCaveats): Caveat | null {
  if (record.identity.coingeckoId !== null) return null;
  const skipped = record.capture.sources.filter((source) => source.status === 'skipped').length;
  return {
    code: 'no-coingecko-id',
    severity: 'info',
    message:
      'This token has no CoinGecko id, so only on-chain and pool-level figures were available.',
    evidence:
      `identity.coingeckoId = null; ${formatCount(skipped)} of ` +
      `${formatCount(record.capture.sources.length)} source calls were skipped for want of it.`,
  };
}

/** One caveat per failed call, so a reader can tell a missing field from a zero. */
function sourceCallFailed(source: SourceCall): Caveat {
  const status = source.httpStatus === null ? 'no HTTP status' : `HTTP ${source.httpStatus}`;
  const reason = source.error === null ? 'no reason reported' : source.error;
  return {
    code: 'source-call-failed',
    severity: 'notice',
    message: `The ${source.key} source call failed, so the fields it feeds are null, not zero.`,
    evidence:
      `key = ${source.key}; endpoint = ${source.endpoint}; ${status}; ${reason}; ` +
      `${formatNumber(source.durationMs, 0)} ms at ${source.fetchedAt}.`,
  };
}

/**
 * Derive the caveats for a record from the record itself.
 *
 * Takes the record without its caveats, because caveats are the last thing computed before the
 * record is hashed and must not depend on each other. Order is fixed by the rule list below, and
 * rules that fire more than once (one per failed source call) keep the order of the data they
 * came from, so the output is byte-stable.
 *
 * It fires only on what the record actually says: a `null` field produces no caveat, because the
 * absence of a number is not an observation about the token. Thresholds live in
 * `CAVEAT_THRESHOLDS`.
 */
export function computeCaveats(record: RecordWithoutCaveats): Caveat[] {
  const rules = [
    topTenConcentration,
    singleHolderConcentration,
    lowPoolReserve,
    recentlyCreated,
    mintAuthorityPresent,
    freezeAuthorityPresent,
    holderListCapped,
    noCoingeckoId,
  ] as const;

  const caveats: Caveat[] = [];
  for (const rule of rules) {
    const caveat = rule(record);
    if (caveat !== null) caveats.push(caveat);
  }
  for (const source of record.capture.sources) {
    if (source.status === 'error') caveats.push(sourceCallFailed(source));
  }
  return caveats;
}
