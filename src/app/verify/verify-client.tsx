'use client';

import { useId, useState } from 'react';

import { StatusTag } from '@/app/_components/status';

/** What the verify page knows before the reader touches anything. */
export interface VerifySeed {
  recordId: string | null;
  /** The canonical JSON of a loaded record, or an empty string when none was loaded. */
  recordJson: string;
  /** The hash stored alongside that record, or an empty string. */
  expectedHash: string;
  signature: string | null;
  anchorMode: 'memo' | 'none' | null;
  explorerUrl: string | null;
  /** Link to the exact bytes that were hashed, for a reader who wants to fetch them again. */
  rawUrl: string | null;
}

interface ServerIntegrity {
  ok: boolean;
  computedHash: string;
  expectedHash: string;
  error: string | null;
  source: string;
}

interface ServerAnchor {
  checked: boolean;
  reason: string | null;
  result: {
    ok: boolean;
    signature: string;
    expectedHash: string;
    memoHash: string | null;
    slot: number | null;
    blockTime: string | null;
    error: string | null;
  } | null;
}

interface ServerVerifyResponse {
  recordId?: string | null;
  integrity?: ServerIntegrity;
  anchor?: ServerAnchor;
  error?: string;
}

type Phase = 'idle' | 'working' | 'done' | 'error';

function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function tidyHash(value: string): string {
  return value
    .trim()
    .replace(/^sha256:/i, '')
    .toLowerCase();
}

/**
 * The verification workbench.
 *
 * The browser-side SHA-256 is the whole point of this component: it runs in the reader's own
 * machine with `crypto.subtle`, over the exact text in the textarea, so a passing result does not
 * depend on trusting this server's arithmetic. The server round trip is offered separately and
 * labelled as such, because reading the Solana transaction needs an RPC node the browser does not
 * have. The two verdicts are never merged into one word.
 */
export function VerifyClient({ seed }: { seed: VerifySeed }) {
  const [recordJson, setRecordJson] = useState(seed.recordJson);
  const [expectedHash, setExpectedHash] = useState(seed.expectedHash);
  const [signature, setSignature] = useState(seed.signature ?? '');

  const [browserPhase, setBrowserPhase] = useState<Phase>('idle');
  const [computedHash, setComputedHash] = useState<string | null>(null);
  const [browserError, setBrowserError] = useState<string | null>(null);

  const [serverPhase, setServerPhase] = useState<Phase>('idle');
  const [serverResult, setServerResult] = useState<ServerVerifyResponse | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const jsonId = useId();
  const hashId = `${jsonId}-hash`;
  const fileId = `${jsonId}-file`;
  const sigId = `${jsonId}-signature`;

  async function recompute() {
    setBrowserError(null);
    setComputedHash(null);

    if (recordJson.trim() === '') {
      setBrowserPhase('error');
      setBrowserError('There is no record JSON to hash. Paste it, or load a file.');
      return;
    }
    if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
      setBrowserPhase('error');
      setBrowserError(
        'This browser does not expose crypto.subtle on this page, so the hash cannot be ' +
          'computed here. Open the page over HTTPS, or hash the canonical JSON with a local ' +
          'tool such as sha256sum.',
      );
      return;
    }

    setBrowserPhase('working');
    try {
      const bytes = new TextEncoder().encode(recordJson);
      const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
      setComputedHash(toHex(digest));
      setBrowserPhase('done');
    } catch (error) {
      setBrowserPhase('error');
      setBrowserError(
        error instanceof Error ? error.message : 'The browser could not compute the hash.',
      );
    }
  }

  async function onFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBrowserPhase('idle');
    setComputedHash(null);
    setBrowserError(null);
    try {
      const text = await file.text();
      setRecordJson(text);
    } catch {
      setBrowserPhase('error');
      setBrowserError('That file could not be read in this browser.');
    }
  }

  async function checkServerSide() {
    setServerError(null);
    setServerResult(null);
    setServerPhase('working');
    try {
      const response = await fetch('/api/verify', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          recordId: seed.recordId ?? undefined,
          recordJson: recordJson.trim() === '' ? undefined : recordJson,
          hash: expectedHash.trim() === '' ? undefined : tidyHash(expectedHash),
          signature: signature.trim() === '' ? undefined : signature.trim(),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as ServerVerifyResponse;
      if (!response.ok) {
        setServerPhase('error');
        setServerError(
          typeof payload.error === 'string'
            ? payload.error
            : `The check could not be run (HTTP ${response.status}).`,
        );
        return;
      }
      setServerResult(payload);
      setServerPhase('done');
    } catch {
      setServerPhase('error');
      setServerError('The request could not be sent. Check your connection and try again.');
    }
  }

  const tidiedExpected = tidyHash(expectedHash);
  const haveExpected = tidiedExpected !== '';
  const match = computedHash !== null && haveExpected && computedHash === tidiedExpected;
  const mismatch = computedHash !== null && haveExpected && computedHash !== tidiedExpected;

  const verdictClass = match
    ? 'verdict verdict--match'
    : mismatch
      ? 'verdict verdict--mismatch'
      : 'verdict verdict--pending';
  const verdictWord = match
    ? 'Match'
    : mismatch
      ? 'Mismatch'
      : computedHash !== null
        ? 'Hash computed'
        : 'Not yet checked';
  const verdictMark = match ? '✓' : mismatch ? '×' : '—';

  const anchor = serverResult?.anchor;
  const anchorResult = anchor?.result ?? null;

  return (
    <div className="stack">
      <div aria-live="polite" className={verdictClass}>
        <p className="verdict__word">
          <span aria-hidden="true" className="verdict__mark">
            {verdictMark}
          </span>
          <span>{verdictWord}</span>
        </p>
        <div className="verdict__body">
          {match ? (
            <p>
              The SHA-256 your browser just computed over this JSON equals the hash you are checking
              it against. This record has not changed since it was captured and hashed.
            </p>
          ) : null}
          {mismatch ? (
            <p>
              The SHA-256 your browser just computed does not equal the hash you are checking it
              against. Either the JSON is not the document that hash commits to, or it has been
              altered. Whitespace and key order count: the hashed document is the canonical form,
              with keys sorted and no spaces.
            </p>
          ) : null}
          {computedHash !== null && !haveExpected ? (
            <p>
              Your browser computed a hash, but no expected hash was given to compare it with. Paste
              the hash from the record page or a citation into the field below.
            </p>
          ) : null}
          {computedHash === null ? (
            <p>
              Nothing has been checked yet. Press &ldquo;Recompute the hash in this browser&rdquo;
              below and the SHA-256 is calculated on your machine, not ours.
            </p>
          ) : null}
          <p className="note">
            What a match proves: the record has not changed since capture. What it does not prove:
            that Holotype reported CoinGecko&rsquo;s answers honestly at capture time. The hash
            commits to the bytes we wrote down; it cannot vouch for whether we wrote them down
            faithfully. That is the known limit of this product.
          </p>
        </div>
      </div>

      {browserError !== null ? (
        <p className="form-error" role="alert">
          <span className="form-error__word">Not computed</span>
          {browserError}
        </p>
      ) : null}

      <table className="table--fields">
        <caption>
          The two hashes, side by side. The computed hash is produced by this browser from the text
          in the field below; the expected hash is whatever you are checking against.
        </caption>
        <tbody>
          <tr>
            <th scope="row">Computed in your browser</th>
            <td>
              {computedHash === null ? (
                <span className="unavailable">
                  <span className="unavailable__word">not computed yet</span>
                </span>
              ) : (
                <code className="hash">{computedHash}</code>
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">Expected</th>
            <td>
              {haveExpected ? (
                <code className="hash">{tidiedExpected}</code>
              ) : (
                <span className="unavailable">
                  <span className="unavailable__word">not supplied</span>
                </span>
              )}
            </td>
          </tr>
          <tr>
            <th scope="row">Result</th>
            <td>
              {match ? <StatusTag tone="ok" word="Match" /> : null}
              {mismatch ? <StatusTag tone="bad" word="Mismatch" /> : null}
              {computedHash === null || !haveExpected ? (
                <StatusTag tone="neutral" word="Not compared" />
              ) : null}
            </td>
          </tr>
        </tbody>
      </table>

      <div className="field">
        <label className="field__label" htmlFor={jsonId}>
          Record JSON — the exact bytes that were hashed
        </label>
        <span className="field__hint">
          {seed.rawUrl
            ? 'Loaded from this record’s canonical JSON. You can replace it with your own copy.'
            : 'Paste the canonical JSON of a record, or load a file below.'}{' '}
          {seed.rawUrl ? (
            <a href={seed.rawUrl}>Fetch the canonical JSON again</a>
          ) : (
            'The canonical form has sorted keys and no whitespace; re-formatting it changes the hash.'
          )}
        </span>
        <textarea
          id={jsonId}
          onChange={(event) => {
            setRecordJson(event.target.value);
            setBrowserPhase('idle');
            setComputedHash(null);
          }}
          spellCheck={false}
          value={recordJson}
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={fileId}>
          Or load a record JSON file
        </label>
        <span className="field__hint">
          The file is read in your browser and is not uploaded by this control.
        </span>
        <input
          accept="application/json,.json,text/plain"
          id={fileId}
          onChange={onFile}
          type="file"
        />
      </div>

      <div className="field">
        <label className="field__label" htmlFor={hashId}>
          Expected hash (SHA-256, hex)
        </label>
        <span className="field__hint">
          From the record page, a citation, or the memo payload after its <code>holotype:v1:</code>{' '}
          prefix.
        </span>
        <input
          autoCapitalize="off"
          autoComplete="off"
          id={hashId}
          onChange={(event) => setExpectedHash(event.target.value)}
          spellCheck={false}
          type="text"
          value={expectedHash}
        />
      </div>

      <div className="row">
        <button
          className="button"
          disabled={browserPhase === 'working'}
          onClick={recompute}
          type="button"
        >
          {browserPhase === 'working' ? 'Hashing' : 'Recompute the hash in this browser'}
        </button>
        <span aria-live="polite" className="note">
          {browserPhase === 'working' ? 'Computing SHA-256 on your machine.' : null}
        </span>
      </div>

      <hr />

      <h2 className="section__title">The anchor transaction</h2>
      <p className="prose">
        The hash above is also written into a Solana memo transaction. Reading that transaction
        needs an RPC node, which your browser does not have, so this part of the check runs on the
        server and is reported separately. A reader who does not want to take our word for it can
        open the transaction on an explorer and read the memo themselves.
      </p>

      <div className="field">
        <label className="field__label" htmlFor={sigId}>
          Transaction signature
        </label>
        <span className="field__hint">
          {seed.anchorMode === 'none'
            ? 'This record was captured with anchoring switched off, so there is no transaction to read.'
            : 'Taken from the record when one was loaded. You can paste a different signature.'}
        </span>
        <input
          autoCapitalize="off"
          autoComplete="off"
          id={sigId}
          onChange={(event) => setSignature(event.target.value)}
          spellCheck={false}
          type="text"
          value={signature}
        />
      </div>

      <div className="row">
        <button
          className="button button--quiet"
          disabled={serverPhase === 'working'}
          onClick={checkServerSide}
          type="button"
        >
          {serverPhase === 'working' ? 'Reading the chain' : 'Check the anchor on Solana'}
        </button>
        {seed.explorerUrl ? (
          <a
            className="button button--quiet button--small"
            href={seed.explorerUrl}
            rel="noreferrer noopener external"
            target="_blank"
          >
            Open the transaction on an explorer
          </a>
        ) : null}
        <span aria-live="polite" className="note">
          {serverPhase === 'working' ? 'Asking the server to read the transaction.' : null}
        </span>
      </div>

      {serverError !== null ? (
        <p className="form-error" role="alert">
          <span className="form-error__word">Not checked</span>
          {serverError}
        </p>
      ) : null}

      {serverPhase === 'done' && serverResult !== null ? (
        <table className="table--fields">
          <caption>
            The server&rsquo;s two answers, kept apart. The first repeats the integrity check on the
            server; the second is the only one your browser could not do alone.
          </caption>
          <tbody>
            <tr>
              <th scope="row">Integrity, re-checked on the server</th>
              <td>
                {serverResult.integrity ? (
                  <>
                    <StatusTag
                      tone={serverResult.integrity.ok ? 'ok' : 'bad'}
                      word={serverResult.integrity.ok ? 'Match' : 'Mismatch'}
                    />
                    <code className="hash">{serverResult.integrity.computedHash}</code>
                    {serverResult.integrity.error ? (
                      <span className="value">{serverResult.integrity.error}</span>
                    ) : null}
                  </>
                ) : (
                  <span className="muted">The server returned no integrity result.</span>
                )}
              </td>
            </tr>
            <tr>
              <th scope="row">Solana transaction</th>
              <td>
                {anchor === undefined ? (
                  <span className="muted">The server returned no anchor result.</span>
                ) : !anchor.checked ? (
                  <>
                    <StatusTag tone="neutral" word="Not checked" />
                    <span className="value">{anchor.reason}</span>
                  </>
                ) : anchorResult === null ? (
                  <>
                    <StatusTag tone="neutral" word="Not checked" />
                    <span className="value">The transaction check reported no result.</span>
                  </>
                ) : (
                  <>
                    <StatusTag
                      tone={anchorResult.ok ? 'ok' : 'bad'}
                      word={anchorResult.ok ? 'Memo matches the hash' : 'Memo does not match'}
                    />
                    <span className="mono-small">
                      memo hash: {anchorResult.memoHash ?? 'none found in the transaction'}
                    </span>
                    {anchorResult.slot !== null ? (
                      <span className="mono-small">slot: {anchorResult.slot}</span>
                    ) : null}
                    {anchorResult.blockTime !== null ? (
                      <span className="mono-small">block time: {anchorResult.blockTime}</span>
                    ) : null}
                    {anchorResult.error !== null ? (
                      <span className="value">{anchorResult.error}</span>
                    ) : null}
                  </>
                )}
              </td>
            </tr>
          </tbody>
        </table>
      ) : null}
    </div>
  );
}
