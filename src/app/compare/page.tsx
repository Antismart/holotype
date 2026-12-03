import type { Metadata } from 'next';
import Link from 'next/link';

import { Attribution } from '@/app/_components/attribution';
import { TableScroll } from '@/app/_components/field-table';
import { Section } from '@/app/_components/section';
import { formatDiffValue, formatInstant, formatSignedPct, truncateMiddle } from '@/app/_lib/format';
import { diffRecords } from '@/lib/record';
import type { DiffField, RecordDiff } from '@/lib/record';
import type { StoredRecord } from '@/lib/record/types';
import { getStore } from '@/lib/store';

export const metadata: Metadata = {
  title: 'Compare two records',
  description:
    'Compare two Holotype records of the same token and read the differences as observations, ' +
    'field by field, with the hash of each record.',
};

export const dynamic = 'force-dynamic';

type RawParam = string | string[] | undefined;

/** Takes the first value of a possibly repeated query parameter and trims it. */
function first(value: RawParam): string | null {
  if (value === undefined) return null;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

/** Fields in the order their groups first appeared, so the table reads like the record page. */
function groupFields(fields: readonly DiffField[]): Array<[string, DiffField[]]> {
  const groups = new Map<string, DiffField[]>();
  for (const field of fields) {
    const bucket = groups.get(field.group);
    if (bucket) bucket.push(field);
    else groups.set(field.group, [field]);
  }
  return [...groups.entries()];
}

/** The word for a change kind. Colour never carries this meaning on its own. */
function changeWord(change: DiffField['change']): string {
  switch (change) {
    case 'added':
      return 'Added';
    case 'removed':
      return 'Removed';
    case 'changed':
      return 'Changed';
    default:
      return 'Unknown';
  }
}

/** One record's stamp in the comparison header: catalogue number, capture time, hash. */
function RecordStamp({ label, side }: { label: string; side: RecordDiff['from'] }) {
  return (
    <div className="specimen-head__cell">
      <span className="label">{label}</span>
      <span className="value">
        <Link className="mono" href={`/records/${side.recordId}`}>
          {side.recordId}
        </Link>
      </span>
      <span className="note">
        Captured {formatInstant(side.capturedAt) ?? side.capturedAt}
        <br />
        <span className="mono" title={side.hash}>
          {truncateMiddle(side.hash, 10, 10)}
        </span>
      </span>
    </div>
  );
}

/**
 * The rendered comparison.
 *
 * Split out from the page so the diff is a non-nullable prop here: the summary sentences and the
 * field tables are the whole output, and neither invents a figure the diff did not provide.
 */
function ComparisonView({ diff, sameToken }: { diff: RecordDiff; sameToken: boolean }) {
  return (
    <>
      <div className="specimen-head mt-6">
        <span className="label">Comparison</span>
        <div className="specimen-head__grid">
          <RecordStamp label="Earlier record" side={diff.from} />
          <RecordStamp label="Later record" side={diff.to} />
        </div>
        {!sameToken ? (
          <p className="form-error mt-5" role="alert">
            <span className="form-error__word">Different tokens</span>
            These two records are of different mints, so the differences below are not a change over
            time in one token. Compare records of the same mint for that.
          </p>
        ) : null}
      </div>

      <Section
        hint={`${diff.summary.length} observation${diff.summary.length === 1 ? '' : 's'}`}
        id="summary"
        num="02"
        title="What changed"
      >
        {diff.summary.length === 0 ? (
          <p className="panel panel--sunk">
            No summary observations were generated for this pair.
            {diff.fields.length > 0
              ? ' The field table below still lists every field that differs.'
              : ' No field in either record differs from the other.'}
          </p>
        ) : (
          <ul className="summary-list">
            {diff.summary.map((sentence) => (
              <li key={sentence}>{sentence}</li>
            ))}
          </ul>
        )}
        <p className="note mt-5">
          These sentences describe the numbers and nothing else. A fall in liquidity is a fall in
          liquidity; Holotype does not say what caused it, who caused it, or what it means for
          anyone holding the token.
        </p>
      </Section>

      <Section
        hint={`${diff.fields.length} field${diff.fields.length === 1 ? '' : 's'} differ`}
        id="fields"
        num="03"
        title="Field by field"
      >
        {diff.fields.length === 0 ? (
          <p className="panel panel--sunk">
            Every compared field holds the same value in both records.
          </p>
        ) : (
          groupFields(diff.fields).map(([group, fields]) => (
            <div className="mt-5" key={group}>
              <TableScroll label={`${group} differences`}>
                <table className="table--zebra">
                  <caption>
                    {group}: fields whose value differs between {diff.from.recordId} and{' '}
                    {diff.to.recordId}. &ldquo;Not present&rdquo; means the field held no value in
                    that record, which is not the same as zero.
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Field</th>
                      <th scope="col">Earlier</th>
                      <th scope="col">Later</th>
                      <th scope="col">Change</th>
                      <th scope="col">Difference</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fields.map((field) => (
                      <tr key={field.path}>
                        <th scope="row">
                          {field.label}
                          <br />
                          <span className="mono-small">{field.path}</span>
                        </th>
                        <td className="num">{formatDiffValue(field.before)}</td>
                        <td className="num">{formatDiffValue(field.after)}</td>
                        <td>
                          <span className="change">{changeWord(field.change)}</span>
                        </td>
                        <td>
                          {field.deltaPct === null ? (
                            <span className="muted">not comparable as a percentage</span>
                          ) : (
                            <span className="delta">{formatSignedPct(field.deltaPct, 1)}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </TableScroll>
            </div>
          ))
        )}
      </Section>

      <Section id="verify-both" num="04" title="Check both records yourself">
        <p className="prose">
          Each record carries its own hash. Verify them separately and you have shown that neither
          side of this comparison was edited after capture.
        </p>
        <div className="row mt-4">
          <Link
            className="button button--quiet button--small"
            href={`/verify?record=${diff.from.recordId}`}
          >
            Verify {diff.from.recordId}
          </Link>
          <Link
            className="button button--quiet button--small"
            href={`/verify?record=${diff.to.recordId}`}
          >
            Verify {diff.to.recordId}
          </Link>
        </div>
      </Section>
    </>
  );
}

async function loadPair(
  fromId: string,
  toId: string,
): Promise<{ ok: true; from: StoredRecord; to: StoredRecord } | { ok: false; error: string }> {
  try {
    const store = getStore();
    const [from, to] = await Promise.all([store.get(fromId), store.get(toId)]);
    if (!from && !to) {
      return { ok: false, error: `Neither ${fromId} nor ${toId} exists in the record store.` };
    }
    if (!from) return { ok: false, error: `No record ${fromId} exists in the record store.` };
    if (!to) return { ok: false, error: `No record ${toId} exists in the record store.` };
    return { ok: true, from, to };
  } catch (error) {
    return {
      ok: false,
      error: `The record store could not be read: ${
        error instanceof Error ? error.message : 'unknown store error'
      }`,
    };
  }
}

/** Catalogue numbers offered as autocomplete, so neither field has to be typed from memory. */
async function loadChoices(): Promise<StoredRecord[]> {
  try {
    return await getStore().listRecent(20);
  } catch {
    return [];
  }
}

/**
 * The comparison page: two catalogue numbers in, a list of observations out.
 *
 * The form is a plain GET form, so a comparison is a URL that can be cited and needs no
 * JavaScript. Records that do not exist are reported as missing rather than silently skipped.
 */
export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ from?: RawParam; to?: RawParam }>;
}) {
  const params = await searchParams;
  const fromId = first(params.from);
  const toId = first(params.to);
  const choices = await loadChoices();

  const pair = fromId && toId ? await loadPair(fromId, toId) : null;

  let diff: RecordDiff | null = null;
  let diffError: string | null = null;
  let sameToken = true;
  if (pair !== null && pair.ok) {
    sameToken = pair.from.record.identity.mint === pair.to.record.identity.mint;
    try {
      diff = diffRecords(pair.from, pair.to);
    } catch (error) {
      diffError = error instanceof Error ? error.message : 'the diff could not be computed';
    }
  }

  const attribution = pair !== null && pair.ok ? pair.to.record.attribution : undefined;

  return (
    <>
      <h1 className="page-title">Compare two records</h1>
      <p className="lead">
        Two captures of the same token, side by side. The differences are listed as observations:
        what each source reported, what it reported earlier, and the arithmetic between the two.
        Nothing here interprets a change or suggests a cause.
      </p>

      <Section id="choose" num="01" title="Choose the records">
        <form action="/compare" className="stack" method="get">
          <div className="field">
            <label className="field__label" htmlFor="compare-from">
              Earlier record (catalogue number)
            </label>
            <input
              autoCapitalize="off"
              autoComplete="off"
              defaultValue={fromId ?? ''}
              id="compare-from"
              list="record-choices"
              name="from"
              placeholder="HT-20261202-7KQ3F2"
              spellCheck={false}
              type="text"
            />
          </div>
          <div className="field">
            <label className="field__label" htmlFor="compare-to">
              Later record (catalogue number)
            </label>
            <input
              autoCapitalize="off"
              autoComplete="off"
              defaultValue={toId ?? ''}
              id="compare-to"
              list="record-choices"
              name="to"
              placeholder="HT-20261211-QJ48MX"
              spellCheck={false}
              type="text"
            />
          </div>
          <datalist id="record-choices">
            {choices.map((stored) => (
              <option key={stored.record.recordId} value={stored.record.recordId}>
                {stored.record.identity.name ?? stored.record.identity.mint} ·{' '}
                {formatInstant(stored.record.capturedAt) ?? stored.record.capturedAt}
              </option>
            ))}
          </datalist>
          <div>
            <button className="button" type="submit">
              Compare
            </button>
          </div>
        </form>
      </Section>

      {pair !== null && !pair.ok ? (
        <p className="form-error mt-6" role="alert">
          <span className="form-error__word">Nothing compared</span>
          {pair.error}
        </p>
      ) : null}

      {diffError !== null ? (
        <p className="form-error mt-6" role="alert">
          <span className="form-error__word">Nothing compared</span>
          {diffError}
        </p>
      ) : null}

      {fromId === null || toId === null ? (
        <p className="note mt-6">
          Enter both catalogue numbers to see a comparison.{' '}
          {choices.length > 0
            ? 'The fields suggest recent records as you type.'
            : 'No records are available to suggest yet.'}
        </p>
      ) : null}

      {diff !== null ? <ComparisonView diff={diff} sameToken={sameToken} /> : null}

      <Attribution
        attribution={attribution}
        note="Market figures in both records are supplied by CoinGecko; chain facts are read from a Solana RPC node."
      />
    </>
  );
}
