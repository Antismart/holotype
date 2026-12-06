import type { TokenRecord } from '@/lib/record/types';

/**
 * The CoinGecko credit that every screen showing data must carry.
 *
 * Renders the record's own `attribution` block when one is supplied, so the credit shown is the
 * one that was hashed, and falls back to the fixed provider credit on screens that are not about
 * a single record (the home page, the verify form before a record is loaded).
 */
/** The credit sentence this component renders. Kept here so duplicates can be detected. */
const CREDIT_SENTENCE = 'Data provided by CoinGecko';

export function Attribution({
  attribution,
  inline = false,
  note,
}: {
  attribution?: TokenRecord['attribution'];
  inline?: boolean;
  note?: string;
}) {
  const url = attribution?.url ?? 'https://www.coingecko.com';
  // The record's own attribution note is usually the credit sentence this component already
  // renders, so printing both showed "Data provided by CoinGecko" twice in a row. Show the note
  // only when it adds something the credit line does not already say.
  const trimmedRecordNote = attribution?.note?.trim();
  const recordNote =
    trimmedRecordNote && trimmedRecordNote !== CREDIT_SENTENCE ? trimmedRecordNote : undefined;
  return (
    <div className={inline ? 'attribution attribution--inline' : 'attribution'}>
      <span>
        Data provided by{' '}
        <a href={url} rel="noreferrer noopener external" target="_blank">
          CoinGecko
        </a>
      </span>
      {recordNote ? <span className="attribution__note">{recordNote}</span> : null}
      {note ? <span className="attribution__note">{note}</span> : null}
    </div>
  );
}
