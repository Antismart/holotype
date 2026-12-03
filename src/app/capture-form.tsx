'use client';

import { useRouter } from 'next/navigation';
import { useId, useState } from 'react';

type Phase = 'idle' | 'capturing';

interface CaptureResponse {
  recordId?: unknown;
  error?: unknown;
}

/**
 * The capture form: paste a mint, get a record.
 *
 * A client component for one reason only — it has to show that a capture is in flight, because a
 * capture makes nine upstream calls and can take several seconds. The mint is validated for
 * shape by the browser as a courtesy; `/api/captures` is the authority and its message is what
 * the reader sees on rejection. No API key is involved here, and none is reachable from here.
 */
export function CaptureForm() {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const inputId = useId();
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const mint = String(data.get('mint') ?? '').trim();
    if (mint === '') {
      setError('Enter a token mint address.');
      return;
    }

    setError(null);
    setPhase('capturing');
    try {
      const response = await fetch('/api/captures', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mint }),
      });
      const payload = (await response.json().catch(() => ({}))) as CaptureResponse;
      if (!response.ok) {
        const message =
          typeof payload.error === 'string'
            ? payload.error
            : `The capture failed (HTTP ${response.status}). Nothing was recorded.`;
        setError(message);
        setPhase('idle');
        return;
      }
      if (typeof payload.recordId !== 'string' || payload.recordId === '') {
        setError('The capture succeeded but returned no catalogue number.');
        setPhase('idle');
        return;
      }
      router.push(`/records/${payload.recordId}`);
    } catch {
      setError('The capture request could not be sent. Check your connection and try again.');
      setPhase('idle');
    }
  }

  const busy = phase === 'capturing';

  return (
    <form aria-busy={busy} className="stack" noValidate={false} onSubmit={onSubmit}>
      {error ? (
        <p className="form-error" id={errorId} role="alert">
          <span className="form-error__word">Not captured</span>
          {error}
        </p>
      ) : null}

      <div className="field">
        <label className="field__label" htmlFor={inputId}>
          Solana token mint address
        </label>
        <span className="field__hint" id={hintId}>
          A base58 mint address, 32 to 44 characters. The server makes the upstream calls; your
          browser never sees an API key.
        </span>
        <input
          aria-describedby={error ? `${hintId} ${errorId}` : hintId}
          autoCapitalize="off"
          autoComplete="off"
          disabled={busy}
          id={inputId}
          inputMode="text"
          name="mint"
          pattern="[1-9A-HJ-NP-Za-km-z]{32,44}"
          placeholder="So11111111111111111111111111111111111111112"
          spellCheck={false}
          type="text"
        />
      </div>

      <div className="row">
        <button className="button" disabled={busy} type="submit">
          {busy ? 'Capturing a record' : 'Capture a record'}
        </button>
        <span aria-live="polite" className="note">
          {busy
            ? 'Calling the sources and writing the record. This usually takes a few seconds.'
            : null}
        </span>
      </div>
    </form>
  );
}
