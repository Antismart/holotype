import Link from 'next/link';
import type { Metadata } from 'next';

import { Attribution } from '@/app/_components/attribution';
import { formatInstant, truncateMiddle } from '@/app/_lib/format';
import { getStore } from '@/lib/store';
import type { StoredRecord } from '@/lib/record/types';

import { CaptureForm } from './capture-form';

export const metadata: Metadata = {
  title: 'Holotype — dated, sourced records of Solana token state',
};

export const dynamic = 'force-dynamic';

/** Reads the recent-records index, reporting a store failure instead of showing an empty list. */
async function loadRecent(): Promise<
  { ok: true; records: StoredRecord[] } | { ok: false; error: string }
> {
  try {
    const records = await getStore().listRecent(20);
    return { ok: true, records };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'unknown store error' };
  }
}

/** The home page: what the product does, the capture form, and the recent-records index. */
export default async function HomePage() {
  const recent = await loadRecent();

  return (
    <>
      <h1 className="page-title">A record of what was reported, at the moment it was reported</h1>
      <p className="lead">
        Paste a Solana token mint and Holotype asks CoinGecko eight questions about it and the
        Solana chain one, writes down every answer and every failure, hashes the result, and anchors
        that hash in a Solana memo transaction. What you get back is a dated specimen label: the
        figures, the endpoints they came from, the endpoints that did not answer, and a hash anyone
        can recompute later to show the record has not been edited since.
      </p>

      <section aria-labelledby="capture-heading" className="section">
        <div className="section__head">
          <span aria-hidden="true" className="section__num">
            01
          </span>
          <h2 className="section__title" id="capture-heading">
            Capture
          </h2>
        </div>
        <CaptureForm />
        <p className="note mt-4">
          A capture never fails quietly. If an endpoint times out or returns an error, the fields it
          would have filled stay empty and the failure is written into the record beside them, so a
          reader can tell a missing figure from a zero one.
        </p>
      </section>

      <section aria-labelledby="recent-heading" className="section">
        <div className="section__head">
          <span aria-hidden="true" className="section__num">
            02
          </span>
          <h2 className="section__title" id="recent-heading">
            Recent records
          </h2>
          <span className="section__hint">Newest first</span>
        </div>

        {!recent.ok ? (
          <p className="form-error" role="alert">
            <span className="form-error__word">Index not available</span>
            The record store could not be read, so this list is empty for that reason and not
            because no records exist. Reported cause: {recent.error}
          </p>
        ) : recent.records.length === 0 ? (
          <p className="prose muted">
            No records yet. Capture one above and it will appear here with its catalogue number.
          </p>
        ) : (
          <ul className="record-list">
            {recent.records.map((stored) => {
              const { record } = stored;
              const name = record.identity.name ?? record.identity.symbol ?? 'Unnamed token';
              const captured = formatInstant(record.capturedAt) ?? record.capturedAt;
              const anchored =
                stored.anchor === null
                  ? 'no anchor recorded'
                  : stored.anchor.mode === 'none'
                    ? 'hash computed, not broadcast'
                    : stored.anchor.signature
                      ? 'anchored on Solana'
                      : 'anchor attempted, no signature';
              return (
                <li className="record-list__item" key={record.recordId}>
                  <Link className="record-list__id" href={`/records/${record.recordId}`}>
                    {record.recordId}
                  </Link>
                  <span className="record-list__meta">
                    <span>{name}</span>
                    <span className="mono" title={record.identity.mint}>
                      {truncateMiddle(record.identity.mint, 6, 6)}
                    </span>
                    <span>{captured}</span>
                    <span>
                      {record.capture.dataSource === 'fixture' ? 'fixture data' : 'live data'}
                    </span>
                    <span>{anchored}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="limits-heading" className="section">
        <div className="section__head">
          <span aria-hidden="true" className="section__num">
            03
          </span>
          <h2 className="section__title" id="limits-heading">
            What a record does and does not establish
          </h2>
        </div>
        <div className="panel panel--sunk prose">
          <p>
            A Holotype record establishes that these exact figures were written down at this exact
            time, and that nobody has altered them since: the hash in the memo transaction commits
            to the bytes, and the <Link href="/verify">verify page</Link> recomputes it in your own
            browser.
          </p>
          <p>
            It does not establish that the figures were correct. They are what CoinGecko and one
            Solana RPC node reported. Holotype adds no score, no rating and no prediction, and draws
            no conclusion about any token or any wallet owner.
          </p>
        </div>
      </section>

      <Attribution note="Market figures on record pages are supplied by CoinGecko. Chain facts are read from a Solana RPC node." />
    </>
  );
}
