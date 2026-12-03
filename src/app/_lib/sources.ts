import type { SourceCall } from '@/lib/record/types';

/**
 * Turning `capture.sources` into the sentence that stands in for a missing value.
 *
 * The product rule is that a field we could not fetch is `null` with the failure recorded, never
 * a zero and never a dash. For a reader to act on that, the page has to say *why* a value is
 * absent, and the only honest source of "why" is the call that should have supplied it. These
 * helpers do the lookup and the wording. They never guess a value and never soften a failure.
 */

/** A lookup over one record's source calls, by exact key and by normalised key suffix. */
export interface SourceIndex {
  /** Every call in the record, in capture order. */
  readonly all: readonly SourceCall[];
  readonly byKey: ReadonlyMap<string, SourceCall>;
  /**
   * Keyed by the final dot-separated segment with punctuation stripped, so `top_holders` still
   * finds `onchain.topHolders`. This is resilience against an upstream key rename, not a guess:
   * when nothing matches, the caller is told there is no recorded call rather than given a reason.
   */
  readonly bySuffix: ReadonlyMap<string, SourceCall>;
}

function normaliseSegment(segment: string): string {
  return segment.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function lastSegment(key: string): string | null {
  const segments = key.split('.');
  const last = segments[segments.length - 1];
  return last === undefined ? null : normaliseSegment(last);
}

/**
 * Indexes a record's source calls for lookup.
 *
 * Does not validate the calls and does not invent missing ones; an empty list indexes to an empty
 * lookup.
 */
export function indexSources(sources: readonly SourceCall[]): SourceIndex {
  const byKey = new Map<string, SourceCall>();
  const bySuffix = new Map<string, SourceCall>();
  for (const call of sources) {
    byKey.set(call.key, call);
    const suffix = lastSegment(call.key);
    // First writer wins, so an earlier exact-ish match is not shadowed by a later similar key.
    if (suffix !== null && !bySuffix.has(suffix)) bySuffix.set(suffix, call);
  }
  return { all: sources, byKey, bySuffix };
}

/**
 * Finds the call behind a field, trying each candidate key in order.
 *
 * Matches the exact key first, then the normalised final segment. Returns `null` when the record
 * records no matching call.
 */
export function resolveSource(
  index: SourceIndex,
  candidates: readonly string[],
): SourceCall | null {
  for (const candidate of candidates) {
    const exact = index.byKey.get(candidate);
    if (exact) return exact;
  }
  for (const candidate of candidates) {
    const suffix = lastSegment(candidate);
    if (suffix === null) continue;
    const loose = index.bySuffix.get(suffix);
    if (loose) return loose;
  }
  return null;
}

/** Every recorded call behind a field, in candidate order, skipping ones the record lacks. */
export function resolveAll(index: SourceIndex, candidates: readonly string[]): SourceCall[] {
  const found: SourceCall[] = [];
  for (const candidate of candidates) {
    const call = resolveSource(index, [candidate]);
    if (call && !found.includes(call)) found.push(call);
  }
  return found;
}

const STATUS_RANK: Record<SourceCall['status'], number> = { error: 0, skipped: 1, ok: 2 };

/**
 * Of the calls a field depends on, the one that best explains the field being empty.
 *
 * A failed call outranks a skipped one, which outranks a successful one, so the reason a reader
 * sees is the strongest true explanation available. Candidate order breaks ties, which is why the
 * primary source is listed first in {@link SOURCE_KEYS}.
 */
export function resolveBlame(index: SourceIndex, candidates: readonly string[]): SourceCall | null {
  const calls = resolveAll(index, candidates);
  let best: SourceCall | null = null;
  for (const call of calls) {
    if (best === null || STATUS_RANK[call.status] < STATUS_RANK[best.status]) best = call;
  }
  return best;
}

/** True only when every call a field depends on is recorded and returned data. */
export function allOk(index: SourceIndex, candidates: readonly string[]): boolean {
  const calls = resolveAll(index, candidates);
  return calls.length > 0 && calls.every((call) => call.status === 'ok');
}

/**
 * The reason text that follows the words "not available".
 *
 * Phrased as an observation about the call, never about the token: an endpoint returning 404 says
 * nothing about whether the token has holders. Returns `null` when there is nothing truthful to
 * add, in which case the caller shows "not available" with no explanation.
 */
export function unavailableReason(call: SourceCall | null): string | null {
  if (!call) return null;
  switch (call.status) {
    case 'error': {
      const http = call.httpStatus === null ? '' : ` (HTTP ${call.httpStatus})`;
      const detail = call.error ? `: ${call.error}` : '';
      return `the ${call.key} call failed${http}${detail}`;
    }
    case 'skipped': {
      const detail = call.error ? `: ${call.error}` : '';
      return `the ${call.key} call was not made${detail}`;
    }
    case 'ok':
      return `the ${call.key} call succeeded but reported no value for this field`;
    default:
      return null;
  }
}

/**
 * The source calls behind each field group, primary source first.
 *
 * The keys mirror the ones the capture pipeline writes into `capture.sources`. Order matters:
 * {@link resolveBlame} uses it to break ties, so the first entry should be the call a reader would
 * name as the field's source.
 */
export const SOURCE_KEYS = {
  /** Name, symbol and the market block. */
  tokenData: ['onchain.token_data', 'onchain.token_info', 'coins.data'],
  /** Description, websites, socials, logo and the reported score. */
  tokenInfo: ['onchain.token_info', 'coins.data'],
  /** Pools, and the pool count when the token info does not state one. */
  topPools: ['onchain.top_pools'],
  /** Holder addresses, amounts and shares. */
  topHolders: ['onchain.top_holders'],
  /** Holder count and its history. */
  holderCount: ['onchain.token_info', 'onchain.holders_chart'],
  holdersChart: ['onchain.holders_chart'],
  trades: ['onchain.trades'],
  liquidityEvents: ['onchain.pool_liquidity_events', 'onchain.liquidity_events'],
  coinData: ['coins.data'],
  /** The reported third-party score and its components. */
  score: ['onchain.token_info'],
  /** The pool count, which falls back to the length of the pool list. */
  poolCount: ['onchain.token_info', 'onchain.top_pools'],
  /** Decimals, which the mint account supplies when the token data does not. */
  decimals: ['onchain.token_data', 'solana.mint_account'],
  /** Everything read off the mint account. */
  chain: ['solana.mint_account'],
  /** The share held by the top ten, reported or summed from the holder list. */
  top10: ['onchain.token_info', 'onchain.top_holders'],
} as const satisfies Record<string, readonly string[]>;

/** Human wording for a call's status, so colour is never the only signal. */
export function statusWord(status: SourceCall['status']): string {
  switch (status) {
    case 'ok':
      return 'OK';
    case 'error':
      return 'Failed';
    case 'skipped':
      return 'Not called';
    default:
      return 'Unknown';
  }
}
