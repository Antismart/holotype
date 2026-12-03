import type { Metadata } from 'next';
import Link from 'next/link';

import { Attribution } from '@/app/_components/attribution';
import { Section } from '@/app/_components/section';
import { formatBytes, formatInstant, truncateMiddle } from '@/app/_lib/format';
import { canonicalize, isRecordId } from '@/lib/record';
import type { StoredRecord, TokenRecord } from '@/lib/record/types';
import { explorerTxUrl } from '@/lib/solana';
import { getStore } from '@/lib/store';

import { VerifyClient, type VerifySeed } from './verify-client';

export const metadata: Metadata = {
  title: 'Verify a record',
  description:
    'Recompute a Holotype record’s SHA-256 in your own browser and read the Solana memo ' +
    'transaction that commits to it. No wallet, no extension, no account.',
};

export const dynamic = 'force-dynamic';

type RawParam = string | string[] | undefined;

function first(value: RawParam): string | null {
  if (value === undefined) return null;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}

const EMPTY_SEED: VerifySeed = {
  recordId: null,
  recordJson: '',
  expectedHash: '',
  signature: null,
  anchorMode: null,
  explorerUrl: null,
  rawUrl: null,
};

async function loadSeed(
  recordId: string | null,
  signatureOverride: string | null,
): Promise<{
  seed: VerifySeed;
  stored: StoredRecord | null;
  problem: string | null;
  attribution?: TokenRecord['attribution'];
}> {
  if (recordId === null) {
    const seed: VerifySeed = { ...EMPTY_SEED };
    if (signatureOverride !== null) seed.signature = signatureOverride;
    return { seed, stored: null, problem: null };
  }
  if (!isRecordId(recordId)) {
    return {
      seed: { ...EMPTY_SEED },
      stored: null,
      problem: `"${recordId}" is not a Holotype catalogue number, so nothing was loaded.`,
    };
  }
  let stored: StoredRecord | null = null;
  try {
    stored = await getStore().get(recordId);
  } catch (error) {
    return {
      seed: { ...EMPTY_SEED },
      stored: null,
      problem: `The record store could not be read, so ${recordId} was not loaded: ${
        error instanceof Error ? error.message : 'unknown store error'
      }`,
    };
  }
  if (!stored) {
    return {
      seed: { ...EMPTY_SEED },
      stored: null,
      problem: `No record ${recordId} exists, so nothing was loaded. You can still paste a record JSON below.`,
    };
  }

  const signature = signatureOverride ?? stored.anchor?.signature ?? null;
  const explorerUrl =
    stored.anchor?.explorerUrl ??
    (signature !== null && stored.anchor !== null
      ? explorerTxUrl(signature, stored.anchor.cluster)
      : null);

  return {
    seed: {
      recordId: stored.record.recordId,
      recordJson: canonicalize(stored.record),
      expectedHash: stored.hash,
      signature,
      anchorMode: stored.anchor?.mode ?? null,
      explorerUrl,
      rawUrl: `/records/${stored.record.recordId}/raw`,
    },
    stored,
    problem: null,
    attribution: stored.record.attribution,
  };
}

/**
 * The verification page: convince a sceptic without asking them to trust us.
 *
 * The hash is recomputed in the reader's browser from the record text, so the arithmetic is
 * theirs. The page states plainly, above the result and not in a footnote, what a pass proves and
 * what it does not: it proves the record has not changed since capture, and it says nothing about
 * whether we relayed CoinGecko's answers faithfully in the first place.
 */
export default async function VerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ record?: RawParam; signature?: RawParam }>;
}) {
  const params = await searchParams;
  const recordId = first(params.record);
  const signature = first(params.signature);
  const { seed, stored, problem, attribution } = await loadSeed(recordId, signature);

  return (
    <>
      <h1 className="page-title">Verify a record</h1>
      <p className="lead">
        A Holotype record is a document with a SHA-256 hash, and that hash is written into a Solana
        memo transaction. Recompute the hash here, in your own browser, and compare it with the one
        we published. No wallet, no extension and no account is involved.
      </p>

      <Section id="what-this-proves" num="01" title="What this check proves, and what it does not">
        <div className="panel panel--sunk prose">
          <p>
            <strong>It proves</strong> that the record has not changed since it was captured and
            hashed. If a single digit of a single figure had been edited afterwards, the hash your
            browser computes would differ from the published one, and the memo transaction on Solana
            — timestamped by the chain — would still carry the old value.
          </p>
          <p>
            <strong>It does not prove</strong> that Holotype reported CoinGecko&rsquo;s answers
            honestly at capture time. The hash commits to the bytes we wrote down; it cannot vouch
            for whether we wrote them down faithfully. A reader who wants to test that should
            capture the same token themselves and compare, or query CoinGecko directly. This is the
            known limit of the product and we would rather print it here than let anyone over-read a
            green result.
          </p>
          <p className="note">
            It also does not say anything about the token. A record that verifies perfectly can
            still describe a token whose liquidity vanished an hour later.
          </p>
        </div>
      </Section>

      {problem !== null ? (
        <p className="form-error mt-6" role="alert">
          <span className="form-error__word">Not loaded</span>
          {problem}
        </p>
      ) : null}

      {stored !== null ? (
        <Section
          hint={
            <>
              <Link href={`/records/${stored.record.recordId}`}>Open the record page</Link>
            </>
          }
          id="loaded"
          num="02"
          title="Record loaded"
        >
          <table className="table--fields">
            <caption>
              The record this page loaded, and the figures that identify it. The JSON below is the
              canonical form of this record — the exact bytes its hash commits to.
            </caption>
            <tbody>
              <tr>
                <th scope="row">Catalogue number</th>
                <td>
                  <span className="mono">{stored.record.recordId}</span>
                </td>
              </tr>
              <tr>
                <th scope="row">Captured (UTC)</th>
                <td>
                  <time className="num" dateTime={stored.record.capturedAt}>
                    {formatInstant(stored.record.capturedAt) ?? stored.record.capturedAt}
                  </time>
                </td>
              </tr>
              <tr>
                <th scope="row">Token mint</th>
                <td>
                  <span className="mono" title={stored.record.identity.mint}>
                    {truncateMiddle(stored.record.identity.mint, 10, 10)}
                  </span>
                </td>
              </tr>
              <tr>
                <th scope="row">Canonical size</th>
                <td>
                  <span className="num">
                    {formatBytes(stored.canonicalBytes) ?? 'not recorded'}
                  </span>
                </td>
              </tr>
              <tr>
                <th scope="row">Published hash</th>
                <td>
                  <code className="hash">{stored.hash}</code>
                </td>
              </tr>
            </tbody>
          </table>
        </Section>
      ) : null}

      <Section id="check" num={stored !== null ? '03' : '02'} title="Recompute the hash yourself">
        <VerifyClient seed={seed} />
      </Section>

      <Attribution
        attribution={attribution}
        note="The record JSON shown on this page contains market figures supplied by CoinGecko."
      />
    </>
  );
}
