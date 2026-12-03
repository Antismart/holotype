'use client';

import { useCallback, useRef, useState } from 'react';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * A button that copies an exact string to the clipboard.
 *
 * Interactive, so it is the one client component on the record page. The result is announced in
 * words through a polite live region as well as shown on the button, because a colour change
 * alone tells a screen reader nothing. On failure it says so rather than claiming success.
 */
export function CopyButton({
  value,
  label,
  what,
}: {
  /** The exact text to place on the clipboard — never a truncated display form. */
  value: string;
  /** Visible button text, e.g. `Copy hash`. */
  label: string;
  /** What was copied, for the live-region sentence, e.g. `the record hash`. */
  what?: string;
}) {
  const [state, setState] = useState<CopyState>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onCopy = useCallback(async () => {
    if (timer.current !== null) clearTimeout(timer.current);
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
    } catch {
      setState('failed');
    }
    timer.current = setTimeout(() => setState('idle'), 4000);
  }, [value]);

  const subject = what ?? label.replace(/^copy\s+/i, '');

  return (
    <>
      <button className="copy" onClick={onCopy} type="button">
        <span>{label}</span>
        {state === 'copied' ? <span className="copy__state">copied</span> : null}
        {state === 'failed' ? <span className="copy__state">not copied</span> : null}
      </button>
      <span aria-live="polite" className="visually-hidden">
        {state === 'copied' ? `Copied ${subject} to the clipboard.` : null}
        {state === 'failed'
          ? `Could not copy ${subject}. Select the text and copy it manually.`
          : null}
      </span>
    </>
  );
}
