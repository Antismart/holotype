import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';

import { Attribution } from '@/app/_components/attribution';
import { CopyButton } from '@/app/_components/copy-button';
import { FieldTable, TableScroll, type FieldRow } from '@/app/_components/field-table';
import { Section } from '@/app/_components/section';
import { StatusTag } from '@/app/_components/status';
import {
  Address,
  AuthorityValue,
  Figure,
  HashText,
  HeadCell,
  TextValue,
  Unavailable,
} from '@/app/_components/values';
import {
  formatBytes,
  formatCount,
  formatDuration,
  formatInstant,
  formatPct,
  formatScore,
  formatSignedPct,
  formatTokenAmount,
  formatUsd,
} from '@/app/_lib/format';
import {
  SOURCE_KEYS,
  allOk,
  indexSources,
  resolveBlame,
  resolveSource,
  statusWord,
  unavailableReason,
  type SourceIndex,
} from '@/app/_lib/sources';
import { loadConfig } from '@/lib/config/env';
import { buildCitations, isRecordId } from '@/lib/record';
import type { SourceCall, StoredRecord } from '@/lib/record/types';
import { explorerAddressUrl, explorerTxUrl } from '@/lib/solana';
import { getStore } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** How many rows of an unbounded list the page shows before deferring to the canonical JSON. */
const ROW_LIMIT = 50;

/** How many holder-count history points the page shows inline. */
const HISTORY_LIMIT = 30;

/** What a record lookup can come back with. A store failure is not the same as "no such record". */
type RecordLoad =
  | { kind: 'found'; stored: StoredRecord }
  | { kind: 'missing' }
  | { kind: 'store-error'; message: string };

/**
 * Loads one record, keeping "does not exist" and "could not be read" apart.
 *
 * A store that cannot be reached must not render as a 404, because that would tell a reader the
 * record never existed.
 */
async function loadRecord(recordId: string): Promise<RecordLoad> {
  if (!isRecordId(recordId)) return { kind: 'missing' };
  try {
    const stored = await getStore().get(recordId);
    return stored ? { kind: 'found', stored } : { kind: 'missing' };
  } catch (error) {
    return {
      kind: 'store-error',
      message: error instanceof Error ? error.message : 'unknown store error',
    };
  }
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ recordId: string }>;
}): Promise<Metadata> {
  const { recordId } = await params;
  const load = await loadRecord(recordId).catch((): RecordLoad => ({ kind: 'missing' }));
  if (load.kind !== 'found') return { title: `Record ${recordId} not found` };
  const stored = load.stored;
  const name = stored.record.identity.name ?? stored.record.identity.symbol ?? 'unnamed token';
  return {
    title: `${stored.record.recordId} — ${name}`,
    description:
      `Holotype record ${stored.record.recordId}: what CoinGecko and the Solana chain reported ` +
      `about ${name} at ${stored.record.capturedAt}, with the hash that commits to it.`,
  };
}

/**
 * The reason text for a missing value, taken from the record's own source calls.
 *
 * Picks the call that best explains the gap — a failure over a skip over a success — so the reader
 * is told the strongest true reason rather than the first one.
 */
function why(index: SourceIndex, keys: readonly string[]): string | null {
  return unavailableReason(resolveBlame(index, keys));
}

/** True when every call behind a field is recorded as having returned data. */
function callOk(index: SourceIndex, keys: readonly string[]): boolean {
  return allOk(index, keys);
}

/**
 * A list that distinguishes "the source published none" from "we could not ask".
 *
 * An empty array after a successful call is a fact about the token; an empty array after a failed
 * call is a gap in our data. The two must not render the same way.
 */
function listOrAbsence(
  items: readonly string[],
  index: SourceIndex,
  keys: readonly string[],
  emptyWording: string,
  render: (item: string) => ReactNode,
): ReactNode {
  if (items.length === 0) {
    if (!callOk(index, keys)) return <Unavailable reason={why(index, keys)} />;
    return <span className="value muted">{emptyWording}</span>;
  }
  return (
    <ul className="stack-tight plain-list">
      {items.map((item) => (
        <li key={item}>{render(item)}</li>
      ))}
    </ul>
  );
}

/** A plain-English count of how the capture's source calls went. */
function describeCalls(sources: readonly SourceCall[]): string {
  const ok = sources.filter((call) => call.status === 'ok').length;
  const failed = sources.filter((call) => call.status === 'error').length;
  const skipped = sources.filter((call) => call.status === 'skipped').length;
  const parts = [`${ok} returned data`];
  if (failed > 0) parts.push(`${failed} failed`);
  if (skipped > 0) parts.push(`${skipped} not called`);
  return `${sources.length} source calls: ${parts.join(', ')}`;
}

/** How the anchor stands, in words, for the header grid. */
function describeAnchor(stored: StoredRecord): string {
  const { anchor } = stored;
  if (anchor === null) return 'No anchor was recorded for this capture';
  if (anchor.mode === 'none') return 'Hash computed, deliberately not broadcast';
  if (anchor.error !== null && anchor.signature === null) return 'Anchor attempted and failed';
  if (anchor.signature === null) return 'Anchor attempted, no signature recorded';
  return 'Anchored in a Solana memo transaction';
}

/**
 * The record page: a specimen label for one token at one moment.
 *
 * Reads top to bottom as a label does — catalogue number, capture time, then what was observed,
 * then what was not, then the hash that commits to all of it. Every absent value carries the
 * reason it is absent. Nothing on this page is computed from the record except presentation.
 */
export default async function RecordPage({ params }: { params: Promise<{ recordId: string }> }) {
  const { recordId } = await params;
  const load = await loadRecord(recordId);
  if (load.kind === 'missing') notFound();
  if (load.kind === 'store-error') {
    return (
      <>
        <h1 className="page-title">Record {recordId} could not be read</h1>
        <p className="form-error" role="alert">
          <span className="form-error__word">Store not available</span>
          The record store could not be read, so this page cannot say what record {recordId} holds —
          or whether it exists at all. Reported cause: {load.message}
        </p>
        <p className="note mt-5">
          Nothing has been lost: a record is immutable once written, and this page will show it
          again once the store is reachable.
        </p>
      </>
    );
  }

  const stored = load.stored;
  const { record, anchor } = stored;
  const index = indexSources(record.capture.sources);
  const config = loadConfig();
  const citations = buildCitations(stored, config.baseUrl);
  const cluster = anchor?.cluster ?? config.anchor.cluster;

  const identityName = record.identity.name;
  const identitySymbol = record.identity.symbol;
  const heading =
    identityName && identitySymbol
      ? `${identityName} (${identitySymbol})`
      : (identityName ?? identitySymbol ?? 'Token with no name reported');

  const chainCall = resolveSource(index, SOURCE_KEYS.chain);
  const chainRead: 'ok' | 'failed' =
    chainCall !== null
      ? chainCall.status === 'ok'
        ? 'ok'
        : 'failed'
      : record.chain.programId !== null
        ? 'ok'
        : 'failed';
  const chainReason = chainCall
    ? why(index, SOURCE_KEYS.chain)
    : 'no Solana mint-account read is recorded in this capture';

  const identityRows: readonly FieldRow[] = [
    {
      label: 'Name',
      value: <TextValue reason={why(index, SOURCE_KEYS.tokenData)} value={identityName} />,
    },
    {
      label: 'Symbol',
      value: <TextValue reason={why(index, SOURCE_KEYS.tokenData)} value={identitySymbol} />,
    },
    {
      label: 'Decimals',
      value: (
        <Figure
          reason={why(index, SOURCE_KEYS.decimals)}
          value={formatCount(record.identity.decimals)}
        />
      ),
    },
    {
      label: 'Mint address',
      value: (
        <span className="row">
          <Address
            href={explorerAddressUrl(record.identity.mint, cluster)}
            head={10}
            tail={10}
            value={record.identity.mint}
          />
          <CopyButton label="Copy mint" value={record.identity.mint} what="the mint address" />
        </span>
      ),
    },
    { label: 'Network', value: <span className="value">{record.identity.network}</span> },
    {
      label: 'CoinGecko id',
      value: (
        <TextValue reason={why(index, SOURCE_KEYS.tokenData)} value={record.identity.coingeckoId} />
      ),
    },
    {
      label: 'Description',
      value: (
        <TextValue reason={why(index, SOURCE_KEYS.tokenInfo)} value={record.identity.description} />
      ),
    },
    {
      label: 'Websites',
      value: listOrAbsence(
        record.identity.websites,
        index,
        SOURCE_KEYS.tokenInfo,
        'none published by the source',
        (url) => (
          <a href={url} rel="noreferrer noopener external nofollow" target="_blank">
            {url}
          </a>
        ),
      ),
    },
    {
      label: 'Twitter',
      value: (
        <TextValue
          reason={why(index, SOURCE_KEYS.tokenInfo)}
          value={record.identity.socials.twitter}
        />
      ),
    },
    {
      label: 'Telegram',
      value: (
        <TextValue
          reason={why(index, SOURCE_KEYS.tokenInfo)}
          value={record.identity.socials.telegram}
        />
      ),
    },
    {
      label: 'Discord',
      value: (
        <TextValue
          reason={why(index, SOURCE_KEYS.tokenInfo)}
          value={record.identity.socials.discord}
        />
      ),
    },
    {
      label: 'Logo image',
      value: record.identity.imageUrl ? (
        <a href={record.identity.imageUrl} rel="noreferrer noopener external" target="_blank">
          {record.identity.imageUrl}
        </a>
      ) : (
        <Unavailable reason={why(index, SOURCE_KEYS.tokenInfo)} />
      ),
    },
  ];

  const marketReason = why(index, SOURCE_KEYS.tokenData);
  const marketRows: readonly FieldRow[] = [
    {
      label: 'Price (USD)',
      value: <Figure reason={marketReason} value={formatUsd(record.market.priceUsd)} />,
    },
    {
      label: 'Price change, 24 h',
      value: (
        <Figure reason={marketReason} value={formatSignedPct(record.market.priceChange24hPct)} />
      ),
    },
    {
      label: 'Fully diluted valuation (USD)',
      value: <Figure reason={marketReason} value={formatUsd(record.market.fdvUsd)} />,
    },
    {
      label: 'Market capitalisation (USD)',
      value: <Figure reason={marketReason} value={formatUsd(record.market.marketCapUsd)} />,
    },
    {
      label: 'Total pool reserve (USD)',
      value: <Figure reason={marketReason} value={formatUsd(record.market.totalReserveUsd)} />,
    },
    {
      label: 'Trading volume, 24 h (USD)',
      value: <Figure reason={marketReason} value={formatUsd(record.market.volume24hUsd)} />,
    },
  ];

  const holderRows: readonly FieldRow[] = [
    {
      label: 'Holder count',
      value: (
        <Figure
          reason={why(index, SOURCE_KEYS.holderCount)}
          value={formatCount(record.holders.holderCount)}
        />
      ),
    },
    {
      label: 'Share held by top 10',
      value: (
        <Figure
          reason={why(index, SOURCE_KEYS.top10)}
          value={formatPct(record.holders.top10SharePct, 1)}
        />
      ),
    },
    {
      label: 'Top holders returned',
      value: (
        <Figure
          reason={why(index, SOURCE_KEYS.topHolders)}
          value={formatCount(record.holders.topHoldersReturned)}
        />
      ),
    },
    {
      label: 'List capped by the source',
      value: (
        <span className="value">
          {record.holders.topHoldersCapped
            ? 'Yes — the source caps the Solana holder list, so holders beyond the last row below are not in this record'
            : 'No — the source returned the whole list it had'}
        </span>
      ),
    },
  ];

  const qualityRows: readonly FieldRow[] = [
    {
      label: 'GeckoTerminal score',
      value: (
        <Figure
          reason={why(index, SOURCE_KEYS.score)}
          value={formatScore(record.quality.gtScore)}
        />
      ),
    },
    {
      label: 'Pool count',
      value: (
        <Figure
          reason={why(index, SOURCE_KEYS.poolCount)}
          value={formatCount(record.quality.poolCount)}
        />
      ),
    },
  ];

  const chainRows: readonly FieldRow[] = [
    {
      label: 'Owning program',
      value: (
        <Address
          head={10}
          href={record.chain.programId ? explorerAddressUrl(record.chain.programId, cluster) : null}
          reason={chainReason}
          tail={10}
          value={record.chain.programId}
        />
      ),
    },
    {
      label: 'Mint authority',
      value: (
        <AuthorityValue
          href={
            record.chain.mintAuthority
              ? explorerAddressUrl(record.chain.mintAuthority, cluster)
              : null
          }
          read={chainRead}
          reason={chainReason}
          value={record.chain.mintAuthority}
        />
      ),
    },
    {
      label: 'Freeze authority',
      value: (
        <AuthorityValue
          href={
            record.chain.freezeAuthority
              ? explorerAddressUrl(record.chain.freezeAuthority, cluster)
              : null
          }
          read={chainRead}
          reason={chainReason}
          value={record.chain.freezeAuthority}
        />
      ),
    },
    {
      label: 'Supply (base units)',
      value: <Figure reason={chainReason} value={record.chain.supplyRaw} />,
    },
    {
      label: 'Supply (whole tokens)',
      value: (
        <Figure
          reason={chainReason}
          value={formatTokenAmount(record.chain.supplyRaw, record.chain.decimals)}
        />
      ),
    },
    {
      label: 'Decimals (on-chain)',
      value: <Figure reason={chainReason} value={formatCount(record.chain.decimals)} />,
    },
    {
      label: 'Mint initialised',
      value:
        record.chain.isInitialized === null ? (
          <Unavailable reason={chainReason} />
        ) : (
          <span className="value">{record.chain.isInitialized ? 'Yes' : 'No'}</span>
        ),
    },
    {
      label: 'Slot read at',
      value: <Figure reason={chainReason} value={formatCount(record.chain.slot)} />,
    },
  ];

  const trades = record.trades.slice(0, ROW_LIMIT);
  const liquidityEvents = record.liquidityEvents.slice(0, ROW_LIMIT);
  const history = record.holders.holderCountHistory.slice(0, HISTORY_LIMIT);
  const gtDetails = record.quality.gtScoreDetails;
  const gtDetailEntries = gtDetails ? Object.entries(gtDetails) : [];

  const anchorHash = stored.hash;

  return (
    <article>
      <header className="specimen-head">
        <span className="label">Specimen record · schema {record.schema}</span>
        <p className="catalogue">{record.recordId}</p>
        <h1 className="specimen-head__title">{heading}</h1>
        <p className="note">
          Captured {formatInstant(record.capturedAt) ?? record.capturedAt}. Everything below is what
          the named sources reported at that instant, and nothing else.
        </p>

        <div className="specimen-head__grid">
          <HeadCell label="Captured (UTC)">
            <time dateTime={record.capturedAt}>
              {formatInstant(record.capturedAt) ?? record.capturedAt}
            </time>
          </HeadCell>
          <HeadCell label="Token mint">
            <Address
              head={8}
              href={explorerAddressUrl(record.identity.mint, cluster)}
              tail={8}
              value={record.identity.mint}
            />
          </HeadCell>
          <HeadCell label="Data source">
            {record.capture.dataSource === 'fixture'
              ? 'Checked-in fixture — synthetic, not real market data'
              : 'Live CoinGecko API'}
          </HeadCell>
          <HeadCell label="Capture duration">
            <span className="num">
              {formatDuration(record.capture.durationMs) ?? 'not recorded'}
            </span>
          </HeadCell>
          <HeadCell label="Source calls">{describeCalls(record.capture.sources)}</HeadCell>
          <HeadCell label="Record hash (SHA-256)">
            <Address head={10} tail={10} value={anchorHash} />
          </HeadCell>
          <HeadCell label="Canonical size">
            <span className="num">{formatBytes(stored.canonicalBytes) ?? 'not recorded'}</span>
          </HeadCell>
          <HeadCell label="Anchor">{describeAnchor(stored)}</HeadCell>
        </div>

        <div className="row mt-5">
          <a
            className="button button--quiet button--small"
            href={`/records/${record.recordId}/raw`}
          >
            Canonical JSON
          </a>
          <Link
            className="button button--quiet button--small"
            href={`/verify?record=${record.recordId}`}
          >
            Verify this record
          </Link>
          <Link
            className="button button--quiet button--small"
            href={`/compare?to=${record.recordId}`}
          >
            Compare with another record
          </Link>
          <CopyButton label="Copy record URL" value={citations.url} what="the record URL" />
          <CopyButton label="Copy hash" value={anchorHash} what="the record hash" />
        </div>
      </header>

      <Section id="identity" num="01" title="Identity">
        <FieldTable
          caption="What the token says it is. These values are reported by the source and are not verified by Holotype."
          rows={identityRows}
        />
      </Section>

      <Section id="market" num="02" title="Market">
        <FieldTable
          caption="Price and size figures as reported at the capture instant. No figure here is an average, a projection or an estimate."
          rows={marketRows}
        />
      </Section>

      <Section
        hint={`${record.pools.length} pool${record.pools.length === 1 ? '' : 's'} in this record`}
        id="pools"
        num="03"
        title="Liquidity pools"
      >
        {record.pools.length === 0 ? (
          <p className="panel panel--sunk">
            {callOk(index, SOURCE_KEYS.topPools) ? (
              'The pools endpoint answered and reported no pools for this token.'
            ) : (
              <Unavailable reason={why(index, SOURCE_KEYS.topPools)} />
            )}
          </p>
        ) : (
          <TableScroll label="Liquidity pools">
            <table className="table--zebra">
              <caption>
                Every pool the source returned, in the order it returned them. Reserve is the value
                held in the pool at capture time.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Pool</th>
                  <th scope="col">DEX</th>
                  <th scope="col">Reserve (USD)</th>
                  <th scope="col">Volume 24 h (USD)</th>
                  <th scope="col">Change 24 h</th>
                  <th scope="col">Created</th>
                  <th scope="col">Address</th>
                </tr>
              </thead>
              <tbody>
                {record.pools.map((pool) => (
                  <tr key={pool.address}>
                    <th scope="row">
                      <TextValue reason={why(index, SOURCE_KEYS.topPools)} value={pool.name} />
                    </th>
                    <td>
                      <TextValue reason={why(index, SOURCE_KEYS.topPools)} value={pool.dex} />
                    </td>
                    <td>
                      <Figure
                        reason={why(index, SOURCE_KEYS.topPools)}
                        value={formatUsd(pool.reserveUsd)}
                      />
                    </td>
                    <td>
                      <Figure
                        reason={why(index, SOURCE_KEYS.topPools)}
                        value={formatUsd(pool.volume24hUsd)}
                      />
                    </td>
                    <td>
                      <Figure
                        reason={why(index, SOURCE_KEYS.topPools)}
                        value={formatSignedPct(pool.priceChange24hPct)}
                      />
                    </td>
                    <td>
                      <Figure
                        reason={why(index, SOURCE_KEYS.topPools)}
                        value={formatInstant(pool.createdAt)}
                      />
                    </td>
                    <td>
                      <Address
                        href={explorerAddressUrl(pool.address, cluster)}
                        value={pool.address}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Section>

      <Section
        hint={`${record.trades.length} trade${record.trades.length === 1 ? '' : 's'} in this record`}
        id="trades"
        num="04"
        title="Trades observed"
      >
        {record.trades.length === 0 ? (
          <p className="panel panel--sunk">
            {callOk(index, SOURCE_KEYS.trades) ? (
              'The trades endpoint answered and reported no trades in the window it covers.'
            ) : (
              <Unavailable reason={why(index, SOURCE_KEYS.trades)} />
            )}
          </p>
        ) : (
          <>
            <TableScroll label="Trades observed">
              <table className="table--zebra">
                <caption>
                  Trades as reported by the source for the window it covers. This is not a complete
                  trade history and should not be read as one.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Time (UTC)</th>
                    <th scope="col">Direction</th>
                    <th scope="col">Amount (USD)</th>
                    <th scope="col">Price (USD)</th>
                    <th scope="col">Transaction</th>
                  </tr>
                </thead>
                <tbody>
                  {trades.map((trade, position) => (
                    <tr key={`${trade.at}-${trade.txHash ?? position}`}>
                      <th scope="row">
                        <span className="num">{formatInstant(trade.at) ?? trade.at}</span>
                      </th>
                      <td>{trade.kind === 'unknown' ? 'not stated by the source' : trade.kind}</td>
                      <td>
                        <Figure
                          reason={why(index, SOURCE_KEYS.trades)}
                          value={formatUsd(trade.amountUsd)}
                        />
                      </td>
                      <td>
                        <Figure
                          reason={why(index, SOURCE_KEYS.trades)}
                          value={formatUsd(trade.priceUsd)}
                        />
                      </td>
                      <td>
                        {trade.txHash ? (
                          <Address
                            href={explorerTxUrl(trade.txHash, cluster)}
                            value={trade.txHash}
                          />
                        ) : (
                          <Unavailable reason={why(index, SOURCE_KEYS.trades)} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            {record.trades.length > trades.length ? (
              <p className="note mt-4">
                Showing the first {trades.length} of {record.trades.length} trades in this record.
                The remainder are in the{' '}
                <a href={`/records/${record.recordId}/raw`}>canonical JSON</a>, which is the hashed
                document.
              </p>
            ) : null}
          </>
        )}
      </Section>

      <Section
        hint={`${record.liquidityEvents.length} event${record.liquidityEvents.length === 1 ? '' : 's'} in this record`}
        id="liquidity-events"
        num="05"
        title="Liquidity added and removed"
      >
        {record.liquidityEvents.length === 0 ? (
          <p className="panel panel--sunk">
            {callOk(index, SOURCE_KEYS.liquidityEvents) ? (
              'The liquidity-events endpoint answered and reported no events in the window it covers.'
            ) : (
              <Unavailable reason={why(index, SOURCE_KEYS.liquidityEvents)} />
            )}
          </p>
        ) : (
          <>
            <TableScroll label="Liquidity events">
              <table className="table--zebra">
                <caption>
                  Liquidity added to or removed from the token&rsquo;s pools, as reported. Holotype
                  does not infer who performed an event or why.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Time (UTC)</th>
                    <th scope="col">Kind</th>
                    <th scope="col">Amount (USD)</th>
                    <th scope="col">Pool</th>
                    <th scope="col">Transaction</th>
                  </tr>
                </thead>
                <tbody>
                  {liquidityEvents.map((event, position) => (
                    <tr key={`${event.at}-${event.txHash ?? position}`}>
                      <th scope="row">
                        <span className="num">{formatInstant(event.at) ?? event.at}</span>
                      </th>
                      <td>
                        {event.kind === 'unknown'
                          ? 'not stated by the source'
                          : event.kind === 'add'
                            ? 'added'
                            : 'removed'}
                      </td>
                      <td>
                        <Figure
                          reason={why(index, SOURCE_KEYS.liquidityEvents)}
                          value={formatUsd(event.amountUsd)}
                        />
                      </td>
                      <td>
                        {event.poolAddress ? (
                          <Address
                            href={explorerAddressUrl(event.poolAddress, cluster)}
                            value={event.poolAddress}
                          />
                        ) : (
                          <Unavailable reason={why(index, SOURCE_KEYS.liquidityEvents)} />
                        )}
                      </td>
                      <td>
                        {event.txHash ? (
                          <Address
                            href={explorerTxUrl(event.txHash, cluster)}
                            value={event.txHash}
                          />
                        ) : (
                          <Unavailable reason={why(index, SOURCE_KEYS.liquidityEvents)} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
            {record.liquidityEvents.length > liquidityEvents.length ? (
              <p className="note mt-4">
                Showing the first {liquidityEvents.length} of {record.liquidityEvents.length} events
                in this record. The remainder are in the{' '}
                <a href={`/records/${record.recordId}/raw`}>canonical JSON</a>.
              </p>
            ) : null}
          </>
        )}
      </Section>

      <Section id="holders" num="06" title="Holder concentration">
        <FieldTable
          caption="How ownership was distributed at capture time, as reported. The figures are stated; no threshold is applied to them."
          rows={holderRows}
        />

        {record.holders.topHolders.length === 0 ? (
          <p className="panel panel--sunk mt-5">
            {callOk(index, SOURCE_KEYS.topHolders) ? (
              'The holders endpoint answered and returned no addresses.'
            ) : (
              <Unavailable reason={why(index, SOURCE_KEYS.topHolders)} />
            )}
          </p>
        ) : (
          <div className="mt-5">
            <TableScroll label="Top holders">
              <table className="table--zebra">
                <caption>
                  Top holding addresses in the order the source ranked them. A label appears only
                  where CoinGecko published one; Holotype never attributes an address to a person or
                  a company.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Rank</th>
                    <th scope="col">Address</th>
                    <th scope="col">Label as published</th>
                    <th scope="col">Amount</th>
                    <th scope="col">Share of supply</th>
                  </tr>
                </thead>
                <tbody>
                  {record.holders.topHolders.map((holder) => (
                    <tr key={`${holder.rank}-${holder.address}`}>
                      <th scope="row">
                        <span className="num">{holder.rank}</span>
                      </th>
                      <td>
                        <span className="row">
                          <Address
                            href={explorerAddressUrl(holder.address, cluster)}
                            value={holder.address}
                          />
                          <CopyButton
                            label="Copy"
                            value={holder.address}
                            what={`holder ${holder.rank} address`}
                          />
                        </span>
                      </td>
                      <td>
                        {holder.label === null ? (
                          <span className="value muted">none published</span>
                        ) : (
                          <span className="value">{holder.label}</span>
                        )}
                      </td>
                      <td>
                        <Figure
                          reason={why(index, SOURCE_KEYS.topHolders)}
                          value={
                            formatTokenAmount(holder.amount, record.chain.decimals) ?? holder.amount
                          }
                        />
                      </td>
                      <td>
                        <Figure
                          reason={why(index, SOURCE_KEYS.topHolders)}
                          value={formatPct(holder.sharePct, 2)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </div>
        )}

        {history.length > 0 ? (
          <div className="mt-6">
            <TableScroll label="Holder count history">
              <table className="table--zebra">
                <caption>
                  Holder count over time, in the order the source returned the series.
                  {record.holders.holderCountHistory.length > history.length
                    ? ` Showing ${history.length} of ${record.holders.holderCountHistory.length} points; the rest are in the canonical JSON.`
                    : ''}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">At (UTC)</th>
                    <th scope="col">Holder count</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((point) => (
                    <tr key={point.at}>
                      <th scope="row">
                        <span className="num">{formatInstant(point.at) ?? point.at}</span>
                      </th>
                      <td>
                        <span className="num">{formatCount(point.count)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </div>
        ) : (
          <p className="note mt-5">
            No holder-count history is in this record.{' '}
            {why(index, SOURCE_KEYS.holdersChart) ?? 'No series was returned.'}
          </p>
        )}
      </Section>

      <Section id="quality" num="07" title="Quality signals">
        <FieldTable
          caption="Third-party signals passed through untouched. Holotype computes no score of its own and does not weight, grade or interpret these numbers."
          rows={qualityRows}
        />
        {gtDetailEntries.length > 0 ? (
          <div className="mt-5">
            <TableScroll label="Score components as reported">
              <table className="table--zebra">
                <caption>
                  The components of the third-party score, exactly as the source broke them down.
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Component</th>
                    <th scope="col">Value as reported</th>
                  </tr>
                </thead>
                <tbody>
                  {gtDetailEntries.map(([key, value]) => (
                    <tr key={key}>
                      <th scope="row">{key}</th>
                      <td>
                        <Figure reason={why(index, SOURCE_KEYS.score)} value={formatScore(value)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableScroll>
          </div>
        ) : (
          <p className="note mt-5">
            No score breakdown is in this record.{' '}
            {why(index, SOURCE_KEYS.score) ?? 'The source returned no components.'}
          </p>
        )}
      </Section>

      <Section id="chain" num="08" title="Chain facts">
        <FieldTable
          caption="Read directly from the mint account on Solana at the slot shown. A live mint authority means more tokens can still be minted; a live freeze authority means balances can be frozen. Both are stated, neither is judged."
          rows={chainRows}
        />
      </Section>

      <Section
        hint={`${record.caveats.length} caveat${record.caveats.length === 1 ? '' : 's'}`}
        id="caveats"
        num="09"
        title="Caveats"
      >
        {record.caveats.length === 0 ? (
          <div className="panel panel--sunk prose">
            <p>No caveats were recorded for this capture.</p>
            <p className="note">
              That is a statement about this record, not a clearance of the token: a caveat is
              raised only when a specific observation triggers it, and the sections above remain the
              evidence.
            </p>
          </div>
        ) : (
          <div className="panel">
            {record.caveats.map((caveat) => (
              <div
                className={caveat.severity === 'warning' ? 'caveat caveat--warning' : 'caveat'}
                key={caveat.code}
              >
                <div className="caveat__head">
                  <span className="severity">{caveat.severity}</span>
                  <span className="caveat__code">{caveat.code}</span>
                </div>
                <p className="caveat__message">{caveat.message}</p>
                <p className="caveat__evidence">{caveat.evidence}</p>
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section
        hint={describeCalls(record.capture.sources)}
        id="sources"
        num="10"
        title="Source calls"
      >
        {record.capture.sources.length === 0 ? (
          <p className="panel panel--sunk">
            This record lists no source calls. Treat every figure above as unsourced and do not rely
            on it.
          </p>
        ) : (
          <TableScroll label="Source calls">
            <table className="table--zebra">
              <caption>
                Every upstream call this capture made, successful or not, with the path requested
                and the API key removed. A failed call is why a field above says &ldquo;not
                available&rdquo;.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Call</th>
                  <th scope="col">Status</th>
                  <th scope="col">HTTP</th>
                  <th scope="col">Duration</th>
                  <th scope="col">Fetched (UTC)</th>
                  <th scope="col">Endpoint</th>
                  <th scope="col">Reported error</th>
                </tr>
              </thead>
              <tbody>
                {record.capture.sources.map((call) => (
                  <tr key={call.key}>
                    <th scope="row">
                      <span className="mono">{call.key}</span>
                    </th>
                    <td>
                      <StatusTag
                        tone={
                          call.status === 'ok' ? 'ok' : call.status === 'error' ? 'bad' : 'neutral'
                        }
                        word={statusWord(call.status)}
                      />
                    </td>
                    <td>
                      <Figure
                        reason="the call did not reach a response status"
                        value={call.httpStatus === null ? null : String(call.httpStatus)}
                      />
                    </td>
                    <td>
                      <Figure
                        reason="no duration recorded"
                        value={formatDuration(call.durationMs)}
                      />
                    </td>
                    <td>
                      <span className="num">{formatInstant(call.fetchedAt) ?? call.fetchedAt}</span>
                    </td>
                    <td>
                      <span className="mono-small">{call.endpoint}</span>
                    </td>
                    <td>
                      {call.error === null ? (
                        <span className="muted">none</span>
                      ) : (
                        <span className="value">{call.error}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}
      </Section>

      <Section id="anchor" num="11" title="Hash and anchor">
        <div className="panel">
          <p className="label">SHA-256 of the canonical record</p>
          <HashText value={anchorHash} />
          <div className="row mt-4">
            <CopyButton label="Copy hash" value={anchorHash} what="the record hash" />
            <a
              className="button button--quiet button--small"
              href={`/records/${record.recordId}/raw`}
            >
              The exact bytes that were hashed
            </a>
            <Link
              className="button button--quiet button--small"
              href={`/verify?record=${record.recordId}`}
            >
              Recompute it yourself
            </Link>
          </div>
        </div>

        {anchor === null ? (
          <p className="panel panel--sunk mt-5">
            No anchor was recorded for this capture, so the hash above is not committed to any
            chain. It still identifies these bytes, and the verify page will still detect a change
            to them.
          </p>
        ) : (
          <div className="mt-5">
            <FieldTable
              caption="The on-chain commitment to the hash above. The hash covers the record only; these anchor details are learned after hashing and are deliberately outside it."
              rows={[
                {
                  label: 'Anchor mode',
                  value: (
                    <span className="value">
                      {anchor.mode === 'memo'
                        ? 'memo — an SPL Memo transaction carrying the hash'
                        : 'none — the hash was computed and deliberately not broadcast'}
                    </span>
                  ),
                },
                { label: 'Cluster', value: <span className="value">{anchor.cluster}</span> },
                { label: 'Memo payload', value: <HashText value={anchor.memo} /> },
                {
                  label: 'Transaction signature',
                  value:
                    anchor.signature === null ? (
                      <Unavailable
                        reason={
                          anchor.mode === 'none'
                            ? 'this record was captured with anchoring switched off'
                            : (anchor.error ?? 'no signature was recorded')
                        }
                      />
                    ) : (
                      <span className="row">
                        <Address
                          head={12}
                          href={
                            anchor.explorerUrl ?? explorerTxUrl(anchor.signature, anchor.cluster)
                          }
                          tail={12}
                          value={anchor.signature}
                        />
                        <CopyButton
                          label="Copy signature"
                          value={anchor.signature}
                          what="the anchor transaction signature"
                        />
                      </span>
                    ),
                },
                {
                  label: 'Slot',
                  value: (
                    <Figure
                      reason="no slot was recorded for this anchor"
                      value={formatCount(anchor.slot)}
                    />
                  ),
                },
                {
                  label: 'Block time',
                  value: (
                    <Figure
                      reason="no block time was recorded for this anchor"
                      value={formatInstant(anchor.blockTime)}
                    />
                  ),
                },
                {
                  label: 'Explorer',
                  value:
                    anchor.explorerUrl === null ? (
                      <Unavailable reason="no explorer link was recorded for this anchor" />
                    ) : (
                      <a
                        href={anchor.explorerUrl}
                        rel="noreferrer noopener external"
                        target="_blank"
                      >
                        Open the transaction on an explorer
                      </a>
                    ),
                },
                {
                  label: 'Anchoring error',
                  value:
                    anchor.error === null ? (
                      <span className="muted">none</span>
                    ) : (
                      <span className="value">{anchor.error}</span>
                    ),
                },
              ]}
            />
          </div>
        )}
      </Section>

      <Section id="citation" num="12" title="How to cite this record">
        <div className="panel">
          <div className="citation">
            <div className="citation__head">
              <span className="label">Plain</span>
              <CopyButton label="Copy" value={citations.plain} what="the plain citation" />
            </div>
            <p className="citation__text">{citations.plain}</p>
          </div>
          <div className="citation">
            <div className="citation__head">
              <span className="label">APA</span>
              <CopyButton label="Copy" value={citations.apa} what="the APA citation" />
            </div>
            <p className="citation__text">{citations.apa}</p>
          </div>
          <div className="citation">
            <div className="citation__head">
              <span className="label">Chicago</span>
              <CopyButton label="Copy" value={citations.chicago} what="the Chicago citation" />
            </div>
            <p className="citation__text">{citations.chicago}</p>
          </div>
          <div className="citation">
            <div className="citation__head">
              <span className="label">Markdown</span>
              <CopyButton label="Copy" value={citations.markdown} what="the Markdown citation" />
            </div>
            <pre className="citation__text">{citations.markdown}</pre>
          </div>
          <div className="citation">
            <div className="citation__head">
              <span className="label">BibTeX</span>
              <CopyButton label="Copy" value={citations.bibtex} what="the BibTeX entry" />
            </div>
            <pre className="citation__text">{citations.bibtex}</pre>
          </div>
          <div className="citation">
            <div className="citation__head">
              <span className="label">Links</span>
              <CopyButton label="Copy record URL" value={citations.url} what="the record URL" />
            </div>
            <p className="citation__text">
              Record: <a href={citations.url}>{citations.url}</a>
              <br />
              Verification: <a href={citations.verifyUrl}>{citations.verifyUrl}</a>
            </p>
          </div>
        </div>
        <p className="note mt-4">
          Cite the catalogue number and the hash together. The catalogue number names the record;
          the hash is what lets a reader prove the record they are reading is the one you cited.
        </p>
      </Section>

      <Attribution attribution={record.attribution} />
    </article>
  );
}
