/**
 * Field-level diff between two records of the same token.
 *
 * Two records are the point of the product: a dated record from day 2 and another from day 11
 * say something no single snapshot can. This module says exactly what changed and by how much,
 * and nothing more — the sentences in `summary` are observations with the figures attached
 * ("Total pool reserve fell 96.2%, from $412,000.00 to $15,600.00."), never an explanation of
 * why, a judgement about it, or a prediction from it.
 *
 * It diffs scalars, and it also diffs the two lists that actually move: the top-ten holders
 * (who left, who arrived, whose share changed) and the per-pool reserves. A diff that only
 * compared totals would miss a holder being replaced at the same percentage.
 */

import type {
  Caveat,
  HolderSnapshot,
  Iso8601,
  PoolSnapshot,
  StoredRecord,
  TokenRecord,
} from './types';
import { canonicalize } from './canonical';
import { daysBetween } from './time';
import {
  formatCount,
  formatNumber,
  formatPercent,
  formatUsd,
  roundTo,
  shortAddress,
} from './format';

/** Whether a field appeared, disappeared, or held a different value. */
export type ChangeKind = 'added' | 'removed' | 'changed';

/** One changed field, ready to put in a table row. */
export interface DiffField {
  /** Machine-readable location, e.g. `market.priceUsd` or `pools[<address>].reserveUsd`. */
  path: string;
  /** Human label for the row, e.g. `Price (USD)`. */
  label: string;
  /** Section heading the row belongs under, e.g. `Market`. */
  group: string;
  before: unknown;
  after: unknown;
  change: ChangeKind;
  /** Percentage change, `null` unless both sides are finite numbers and `before` is not zero. */
  deltaPct: number | null;
}

/** Two records compared: the changed fields, and sentences describing the notable ones. */
export interface RecordDiff {
  from: { recordId: string; capturedAt: Iso8601; hash: string };
  to: { recordId: string; capturedAt: Iso8601; hash: string };
  fields: DiffField[];
  summary: string[];
}

const GROUP = {
  capture: 'Capture',
  identity: 'Identity',
  market: 'Market',
  pools: 'Liquidity pools',
  holders: 'Holders',
  quality: 'Quality signals',
  chain: 'Chain facts',
  sources: 'Source calls',
  caveats: 'Caveats',
} as const;

interface ScalarSpec {
  path: string;
  label: string;
  group: string;
  read: (record: TokenRecord) => unknown;
}

/** Every scalar field the diff tracks, with the label and group it is shown under. */
const SCALAR_FIELDS: readonly ScalarSpec[] = [
  {
    path: 'capture.dataSource',
    label: 'Data source',
    group: GROUP.capture,
    read: (r) => r.capture.dataSource,
  },

  { path: 'identity.name', label: 'Name', group: GROUP.identity, read: (r) => r.identity.name },
  {
    path: 'identity.symbol',
    label: 'Symbol',
    group: GROUP.identity,
    read: (r) => r.identity.symbol,
  },
  {
    path: 'identity.decimals',
    label: 'Decimals',
    group: GROUP.identity,
    read: (r) => r.identity.decimals,
  },
  {
    path: 'identity.coingeckoId',
    label: 'CoinGecko id',
    group: GROUP.identity,
    read: (r) => r.identity.coingeckoId,
  },
  {
    path: 'identity.imageUrl',
    label: 'Image URL',
    group: GROUP.identity,
    read: (r) => r.identity.imageUrl,
  },
  {
    path: 'identity.description',
    label: 'Description',
    group: GROUP.identity,
    read: (r) => r.identity.description,
  },
  {
    path: 'identity.websites',
    label: 'Websites',
    group: GROUP.identity,
    read: (r) => r.identity.websites,
  },
  {
    path: 'identity.socials.twitter',
    label: 'Twitter',
    group: GROUP.identity,
    read: (r) => r.identity.socials.twitter,
  },
  {
    path: 'identity.socials.telegram',
    label: 'Telegram',
    group: GROUP.identity,
    read: (r) => r.identity.socials.telegram,
  },
  {
    path: 'identity.socials.discord',
    label: 'Discord',
    group: GROUP.identity,
    read: (r) => r.identity.socials.discord,
  },

  {
    path: 'market.priceUsd',
    label: 'Price (USD)',
    group: GROUP.market,
    read: (r) => r.market.priceUsd,
  },
  {
    path: 'market.priceChange24hPct',
    label: 'Price change, 24h (%)',
    group: GROUP.market,
    read: (r) => r.market.priceChange24hPct,
  },
  {
    path: 'market.fdvUsd',
    label: 'Fully diluted valuation (USD)',
    group: GROUP.market,
    read: (r) => r.market.fdvUsd,
  },
  {
    path: 'market.marketCapUsd',
    label: 'Market capitalisation (USD)',
    group: GROUP.market,
    read: (r) => r.market.marketCapUsd,
  },
  {
    path: 'market.totalReserveUsd',
    label: 'Total pool reserve (USD)',
    group: GROUP.market,
    read: (r) => r.market.totalReserveUsd,
  },
  {
    path: 'market.volume24hUsd',
    label: 'Volume, 24h (USD)',
    group: GROUP.market,
    read: (r) => r.market.volume24hUsd,
  },

  {
    path: 'holders.holderCount',
    label: 'Holder count',
    group: GROUP.holders,
    read: (r) => r.holders.holderCount,
  },
  {
    path: 'holders.top10SharePct',
    label: 'Top-10 share of supply (%)',
    group: GROUP.holders,
    read: (r) => r.holders.top10SharePct,
  },
  {
    path: 'holders.topHoldersReturned',
    label: 'Top holders returned',
    group: GROUP.holders,
    read: (r) => r.holders.topHoldersReturned,
  },
  {
    path: 'holders.topHoldersCapped',
    label: 'Top holder list capped',
    group: GROUP.holders,
    read: (r) => r.holders.topHoldersCapped,
  },

  {
    path: 'quality.gtScore',
    label: 'GT score',
    group: GROUP.quality,
    read: (r) => r.quality.gtScore,
  },
  {
    path: 'quality.poolCount',
    label: 'Pool count',
    group: GROUP.quality,
    read: (r) => r.quality.poolCount,
  },

  {
    path: 'chain.programId',
    label: 'Token program',
    group: GROUP.chain,
    read: (r) => r.chain.programId,
  },
  {
    path: 'chain.mintAuthority',
    label: 'Mint authority',
    group: GROUP.chain,
    read: (r) => r.chain.mintAuthority,
  },
  {
    path: 'chain.freezeAuthority',
    label: 'Freeze authority',
    group: GROUP.chain,
    read: (r) => r.chain.freezeAuthority,
  },
  {
    path: 'chain.supplyRaw',
    label: 'Supply (base units)',
    group: GROUP.chain,
    read: (r) => r.chain.supplyRaw,
  },
  {
    path: 'chain.decimals',
    label: 'Decimals (on-chain)',
    group: GROUP.chain,
    read: (r) => r.chain.decimals,
  },
  {
    path: 'chain.isInitialized',
    label: 'Mint initialised',
    group: GROUP.chain,
    read: (r) => r.chain.isInitialized,
  },
  { path: 'chain.slot', label: 'Slot', group: GROUP.chain, read: (r) => r.chain.slot },
];

/** Structural equality by canonical form, so arrays and nested objects compare by value. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  return canonicalize(a) === canonicalize(b);
}

function isAbsent(value: unknown): boolean {
  return value === null || value === undefined;
}

function changeKind(before: unknown, after: unknown): ChangeKind {
  if (isAbsent(before) && !isAbsent(after)) return 'added';
  if (!isAbsent(before) && isAbsent(after)) return 'removed';
  return 'changed';
}

/**
 * Percentage change from `before` to `after`.
 *
 * `null` unless both sides are finite numbers, and `null` when `before` is zero — there is no
 * percentage change from nothing, and reporting one would be inventing a figure.
 */
function deltaPct(before: unknown, after: unknown): number | null {
  if (typeof before !== 'number' || typeof after !== 'number') return null;
  if (!Number.isFinite(before) || !Number.isFinite(after) || before === 0) return null;
  return roundTo(((after - before) / Math.abs(before)) * 100, 2);
}

function field(
  spec: { path: string; label: string; group: string },
  before: unknown,
  after: unknown,
): DiffField {
  return {
    path: spec.path,
    label: spec.label,
    group: spec.group,
    before,
    after,
    change: changeKind(before, after),
    deltaPct: deltaPct(before, after),
  };
}

/* ------------------------------------------------------------------ list diffs */

function byAddress<T extends { address: string }>(items: readonly T[]): Map<string, T> {
  const map = new Map<string, T>();
  for (const item of items) if (!map.has(item.address)) map.set(item.address, item);
  return map;
}

/** Addresses in `to` order first, then those only in `from`, so the table reads newest-first. */
function unionKeys(from: readonly string[], to: readonly string[]): string[] {
  const seen = new Set<string>();
  const keys: string[] = [];
  for (const key of [...to, ...from]) {
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  return keys;
}

function topTen(record: TokenRecord): HolderSnapshot[] {
  return record.holders.topHolders.filter((holder) => holder.rank <= 10).slice(0, 10);
}

function diffTopHolders(from: TokenRecord, to: TokenRecord): DiffField[] {
  const before = byAddress(topTen(from));
  const after = byAddress(topTen(to));
  const fields: DiffField[] = [];

  for (const address of unionKeys([...before.keys()], [...after.keys()])) {
    const left = before.get(address);
    const right = after.get(address);
    const leftShare = left === undefined ? null : left.sharePct;
    const rightShare = right === undefined ? null : right.sharePct;
    if (left !== undefined && right !== undefined && sameValue(leftShare, rightShare)) continue;

    const suffix =
      left === undefined ? ' (entered top 10)' : right === undefined ? ' (left top 10)' : '';
    fields.push(
      field(
        {
          path: `holders.topHolders[${address}].sharePct`,
          label: `Top-10 holder ${shortAddress(address)}${suffix}`,
          group: GROUP.holders,
        },
        leftShare,
        rightShare,
      ),
    );
  }
  return fields;
}

function poolLabel(pool: PoolSnapshot | undefined, address: string): string {
  const name = pool?.name;
  return name === undefined || name === null ? shortAddress(address) : name;
}

function diffPools(from: TokenRecord, to: TokenRecord): DiffField[] {
  const before = byAddress(from.pools);
  const after = byAddress(to.pools);
  const fields: DiffField[] = [];

  for (const address of unionKeys([...before.keys()], [...after.keys()])) {
    const left = before.get(address);
    const right = after.get(address);
    const leftReserve = left === undefined ? null : left.reserveUsd;
    const rightReserve = right === undefined ? null : right.reserveUsd;
    if (left !== undefined && right !== undefined && sameValue(leftReserve, rightReserve)) continue;

    const suffix = left === undefined ? ' (new pool)' : right === undefined ? ' (pool absent)' : '';
    fields.push(
      field(
        {
          path: `pools[${address}].reserveUsd`,
          label: `Pool reserve — ${poolLabel(right ?? left, address)}${suffix}`,
          group: GROUP.pools,
        },
        leftReserve,
        rightReserve,
      ),
    );
  }
  return fields;
}

function diffSources(from: TokenRecord, to: TokenRecord): DiffField[] {
  const before = new Map(from.capture.sources.map((source) => [source.key, source.status]));
  const after = new Map(to.capture.sources.map((source) => [source.key, source.status]));
  const fields: DiffField[] = [];

  for (const key of unionKeys([...before.keys()], [...after.keys()])) {
    const left = before.get(key) ?? null;
    const right = after.get(key) ?? null;
    if (left === right) continue;
    fields.push(
      field(
        {
          path: `capture.sources[${key}].status`,
          label: `Source call — ${key}`,
          group: GROUP.sources,
        },
        left,
        right,
      ),
    );
  }
  return fields;
}

/** Caveats grouped by code, because one code (a failed source call) can fire more than once. */
function caveatsByCode(caveats: readonly Caveat[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const caveat of caveats) {
    const existing = map.get(caveat.code);
    if (existing === undefined) map.set(caveat.code, [caveat.message]);
    else existing.push(caveat.message);
  }
  return map;
}

function diffCaveats(from: TokenRecord, to: TokenRecord): DiffField[] {
  const before = caveatsByCode(from.caveats);
  const after = caveatsByCode(to.caveats);
  const fields: DiffField[] = [];

  for (const code of unionKeys([...before.keys()], [...after.keys()])) {
    const left = before.get(code) ?? null;
    const right = after.get(code) ?? null;
    if (sameValue(left, right)) continue;
    fields.push(
      field(
        { path: `caveats[${code}]`, label: `Caveat — ${code}`, group: GROUP.caveats },
        left,
        right,
      ),
    );
  }
  return fields;
}

/* -------------------------------------------------------------------- summary */

function direction(before: number, after: number): 'rose' | 'fell' | 'held' {
  if (after > before) return 'rose';
  if (after < before) return 'fell';
  return 'held';
}

/**
 * One sentence about a numeric field, or `null` when there is nothing to say.
 *
 * Handles the one-sided cases explicitly: a figure that was reported and now is not has not
 * fallen to zero, and saying so is the whole point of recording `null`.
 */
function numericSentence(
  noun: string,
  before: unknown,
  after: unknown,
  format: (value: number) => string,
): string | null {
  const hasBefore = typeof before === 'number' && Number.isFinite(before);
  const hasAfter = typeof after === 'number' && Number.isFinite(after);

  if (hasBefore && hasAfter) {
    if (before === after) return null;
    const pct = deltaPct(before, after);
    const move = direction(before, after);
    const change = pct === null ? '' : ` ${formatPercent(Math.abs(pct))}`;
    return `${noun} ${move}${change}, from ${format(before)} to ${format(after)}.`;
  }
  if (hasBefore && !hasAfter) {
    return `${noun} was ${format(before)} in the earlier record and is not reported in the later one.`;
  }
  if (!hasBefore && hasAfter) {
    return `${noun} is ${format(after)} in the later record and was not reported in the earlier one.`;
  }
  return null;
}

function captureGapSentence(from: TokenRecord, to: TokenRecord): string {
  const days = daysBetween(from.capturedAt, to.capturedAt);
  const magnitude = Math.abs(days);
  const span =
    magnitude >= 1
      ? `${formatNumber(magnitude, 1)} days`
      : `${formatNumber(magnitude * 24, 1)} hours`;
  return `The two records were captured ${span} apart, ${from.capturedAt} and ${to.capturedAt}.`;
}

function authoritySentence(
  noun: string,
  before: string | null,
  after: string | null,
): string | null {
  if (before === after) return null;
  if (before === null) return `The ${noun} was set; it was not set in the earlier record.`;
  if (after === null) return `The ${noun} was cleared; it was set in the earlier record.`;
  return `The ${noun} changed to a different address.`;
}

function holderMovementSentence(fields: readonly DiffField[]): string | null {
  const left = fields.filter((f) => f.group === GROUP.holders && f.label.includes('left top 10'));
  const entered = fields.filter(
    (f) => f.group === GROUP.holders && f.label.includes('entered top 10'),
  );
  if (left.length === 0 && entered.length === 0) return null;
  const parts: string[] = [];
  if (left.length > 0) {
    parts.push(`${formatCount(left.length)} ${left.length === 1 ? 'holder' : 'holders'} left`);
  }
  if (entered.length > 0) {
    parts.push(
      `${formatCount(entered.length)} ${entered.length === 1 ? 'holder' : 'holders'} entered`,
    );
  }
  return `${parts.join(' and ')} the top 10.`;
}

function poolMovementSentence(from: TokenRecord, to: TokenRecord): string | null {
  const before = new Set(from.pools.map((pool) => pool.address));
  const after = new Set(to.pools.map((pool) => pool.address));
  const gone = [...before].filter((address) => !after.has(address)).length;
  const added = [...after].filter((address) => !before.has(address)).length;
  if (gone === 0 && added === 0) return null;
  const parts: string[] = [];
  if (gone > 0) {
    parts.push(
      `${formatCount(gone)} ${gone === 1 ? 'pool' : 'pools'} in the earlier record ${
        gone === 1 ? 'is' : 'are'
      } absent from the later one`,
    );
  }
  if (added > 0) {
    parts.push(`${formatCount(added)} ${added === 1 ? 'pool is' : 'pools are'} new`);
  }
  return `${parts.join('; ')}.`;
}

function sourceFailureSentence(from: TokenRecord, to: TokenRecord): string | null {
  const before = new Map(from.capture.sources.map((source) => [source.key, source.status]));
  const broke = to.capture.sources.filter(
    (source) => source.status === 'error' && before.get(source.key) === 'ok',
  ).length;
  const recovered = to.capture.sources.filter(
    (source) => source.status === 'ok' && before.get(source.key) === 'error',
  ).length;
  const parts: string[] = [];
  if (broke > 0) {
    parts.push(
      `${formatCount(broke)} source ${broke === 1 ? 'call' : 'calls'} that succeeded earlier failed in the later record`,
    );
  }
  if (recovered > 0) {
    parts.push(`${formatCount(recovered)} that failed earlier succeeded in the later record`);
  }
  return parts.length === 0 ? null : `${parts.join('; ')}.`;
}

function caveatCountSentence(from: TokenRecord, to: TokenRecord): string | null {
  const before = new Set(from.caveats.map((caveat) => caveat.code));
  const appeared = to.caveats.filter((caveat) => !before.has(caveat.code)).length;
  if (appeared === 0) return null;
  return `${formatCount(appeared)} ${
    appeared === 1 ? 'caveat appears' : 'caveats appear'
  } in the later record that ${appeared === 1 ? 'was' : 'were'} not in the earlier one.`;
}

function buildSummary(from: TokenRecord, to: TokenRecord, fields: readonly DiffField[]): string[] {
  const sentences: Array<string | null> = [
    captureGapSentence(from, to),
    numericSentence(
      'Total pool reserve',
      from.market.totalReserveUsd,
      to.market.totalReserveUsd,
      formatUsd,
    ),
    numericSentence('Price', from.market.priceUsd, to.market.priceUsd, formatUsd),
    numericSentence('24-hour volume', from.market.volume24hUsd, to.market.volume24hUsd, formatUsd),
    numericSentence(
      'Top-10 share of supply',
      from.holders.top10SharePct,
      to.holders.top10SharePct,
      (value) => formatPercent(value),
    ),
    numericSentence('Holder count', from.holders.holderCount, to.holders.holderCount, (value) =>
      formatCount(value),
    ),
    holderMovementSentence(fields),
    poolMovementSentence(from, to),
    authoritySentence('mint authority', from.chain.mintAuthority, to.chain.mintAuthority),
    authoritySentence('freeze authority', from.chain.freezeAuthority, to.chain.freezeAuthority),
    sourceFailureSentence(from, to),
    caveatCountSentence(from, to),
  ];

  const summary = sentences.filter((sentence): sentence is string => sentence !== null);
  if (fields.length === 0) {
    summary.push('No field tracked by this diff changed between the two records.');
  }
  return summary;
}

/* ----------------------------------------------------------------- entry point */

/**
 * Compare two stored records.
 *
 * `from` is treated as the earlier record and `to` as the later one; the caller decides which is
 * which, and the diff reports what it is given rather than reordering by timestamp, so a
 * deliberately reversed comparison still works.
 *
 * Field order is fixed: scalars in the declared order of `SCALAR_FIELDS`, then top-ten holders,
 * pools, source calls and caveats. Unchanged fields are left out entirely.
 */
export function diffRecords(from: StoredRecord, to: StoredRecord): RecordDiff {
  const left = from.record;
  const right = to.record;

  const fields: DiffField[] = [];
  for (const spec of SCALAR_FIELDS) {
    const before = spec.read(left);
    const after = spec.read(right);
    if (sameValue(before, after)) continue;
    fields.push(field(spec, before, after));
  }
  fields.push(...diffTopHolders(left, right));
  fields.push(...diffPools(left, right));
  fields.push(...diffSources(left, right));
  fields.push(...diffCaveats(left, right));

  return {
    from: { recordId: left.recordId, capturedAt: left.capturedAt, hash: from.hash },
    to: { recordId: right.recordId, capturedAt: right.capturedAt, hash: to.hash },
    fields,
    summary: buildSummary(left, right, fields),
  };
}
