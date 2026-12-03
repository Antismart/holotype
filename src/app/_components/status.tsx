/**
 * A status tag whose meaning is carried by its word, not its colour.
 *
 * The tint and the leading mark are redundant decoration: the word inside the tag is the signal,
 * so the tag still reads correctly in monochrome, in print, and to a screen reader.
 */
export function StatusTag({
  tone,
  word,
  mark,
}: {
  tone: 'ok' | 'bad' | 'neutral';
  /** The signal itself, e.g. `OK`, `Failed`, `Not called`, `Match`, `Mismatch`. */
  word: string;
  /** A short typographic mark. Defaults per tone. Never an emoji. */
  mark?: string;
}) {
  const fallback = tone === 'ok' ? '✓' : tone === 'bad' ? '×' : '—';
  return (
    <span className={`status status--${tone}`}>
      <span aria-hidden="true" className="status__mark">
        {mark ?? fallback}
      </span>
      <span>{word}</span>
    </span>
  );
}
