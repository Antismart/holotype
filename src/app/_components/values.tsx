import type { ReactNode } from 'react';

import { truncateMiddle } from '@/app/_lib/format';

/**
 * The absence of a value, written out.
 *
 * A dash in a numeric column reads as zero, and zero liquidity is a very different claim from
 * "the pools endpoint returned 502". So every missing value renders these words, plus the reason
 * taken from the record's own `capture.sources` when one can be resolved.
 */
export function Unavailable({ reason }: { reason?: string | null }) {
  return (
    <span className="unavailable">
      <span className="unavailable__word">not available</span>
      {reason ? <span className="unavailable__reason">{reason}</span> : null}
    </span>
  );
}

/**
 * A formatted figure, or the words "not available" with a reason.
 *
 * Takes an already-formatted string so the formatting rules stay in `_lib/format`; passing
 * `null` is the signal that the record held no value, not that formatting failed.
 */
export function Figure({
  value,
  reason,
  numeric = true,
}: {
  value: string | null;
  reason?: string | null;
  /** Tabular monospace alignment. Turn off for prose-like values. */
  numeric?: boolean;
}) {
  if (value === null) return <Unavailable reason={reason} />;
  return <span className={numeric ? 'num' : 'value'}>{value}</span>;
}

/**
 * A text value, or the words "not available" with a reason.
 *
 * Unlike {@link Figure} it does not align as a number and does not truncate; use it for names,
 * symbols and descriptions.
 */
export function TextValue({
  value,
  reason,
}: {
  value: string | null | undefined;
  reason?: string | null;
}) {
  if (value === null || value === undefined || value.trim() === '') {
    return <Unavailable reason={reason} />;
  }
  return <span className="value">{value}</span>;
}

/**
 * A base58 address or signature, shortened for the eye and complete for the machine.
 *
 * The visible glyphs are truncated; the full value stays in `title` and is what a copy button
 * given the same string would place on the clipboard. Never use the truncated form as data.
 */
export function Address({
  value,
  reason,
  head = 6,
  tail = 6,
  href,
}: {
  value: string | null | undefined;
  reason?: string | null;
  head?: number;
  tail?: number;
  /** Optional explorer link. Omitted when the record has no cluster context. */
  href?: string | null;
}) {
  if (value === null || value === undefined || value === '') {
    return <Unavailable reason={reason} />;
  }
  const short = truncateMiddle(value, head, tail);
  const body = (
    <span className="trunc" title={value}>
      {short}
    </span>
  );
  if (href) {
    return (
      <a href={href} rel="noreferrer noopener external" target="_blank">
        {body}
      </a>
    );
  }
  return body;
}

/** A full-width hash or memo string, wrapped rather than truncated so it can be read off. */
export function HashText({ value, reason }: { value: string | null; reason?: string | null }) {
  if (value === null || value === '') return <Unavailable reason={reason} />;
  return <code className="hash">{value}</code>;
}

/**
 * An authority slot on the mint account: an address, or the fact that it is unset.
 *
 * `null` here is a chain fact and not a gap in our data, so it is stated plainly rather than
 * reported as "not available" — but only when the mint read itself succeeded. When it failed the
 * caller passes `read: 'failed'` and gets the absence wording instead.
 */
export function AuthorityValue({
  value,
  read,
  reason,
  href,
}: {
  value: string | null;
  read: 'ok' | 'failed';
  reason?: string | null;
  href?: string | null;
}) {
  if (read === 'failed') return <Unavailable reason={reason} />;
  if (value === null) {
    return <span className="value">none — the authority has been revoked</span>;
  }
  return <Address href={href} value={value} />;
}

/** A labelled key/value pair for the header grid of a specimen label. */
export function HeadCell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="specimen-head__cell">
      <span className="label">{label}</span>
      <span className="value">{children}</span>
    </div>
  );
}
