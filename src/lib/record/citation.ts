/**
 * Citations for a record, in the forms people actually paste somewhere.
 *
 * A record is only useful to a researcher, a journalist or a court filing if it can be cited
 * like any other dated source, so every form carries the same five things: the catalogue number,
 * the capture instant in UTC, the record URL, the verification URL, and CoinGecko's credit. The
 * hash is included too, so a citation remains checkable even if the page ever moves.
 *
 * These are citations, not claims: nothing here characterises the token or says what the record
 * means.
 */

import type { StoredRecord } from './types';
import { COINGECKO_ATTRIBUTION } from './normalise';
import { utcParts } from './time';

/** The same citation in five renderings, plus the two URLs they all point at. */
export interface CitationSet {
  plain: string;
  apa: string;
  chicago: string;
  markdown: string;
  bibtex: string;
  /** Canonical record page. */
  url: string;
  /** Wallet-free verification page for this record. */
  verifyUrl: string;
}

/** How BibTeX wants each of the characters it treats specially. */
const BIBTEX_ESCAPES: Readonly<Record<string, string>> = {
  '\\': '\\textbackslash{}',
  '&': '\\&',
  '%': '\\%',
  $: '\\$',
  '#': '\\#',
  _: '\\_',
  '{': '\\{',
  '}': '\\}',
  '~': '\\textasciitilde{}',
  '^': '\\textasciicircum{}',
};

/**
 * Escape the characters BibTeX treats specially, so a token name cannot break a bibliography.
 *
 * One pass over the string, not a chain of replacements: a chain re-escapes the braces its own
 * earlier steps introduced, turning `\textbackslash{}` into `\textbackslash\{\}`.
 */
function escapeBibtex(value: string): string {
  return value.replace(/[\\&%$#_{}~^]/g, (char) => BIBTEX_ESCAPES[char] ?? char);
}

/** A BibTeX citation key: catalogue numbers are already safe, but this keeps it that way. */
function bibtexKey(recordId: string): string {
  return `holotype-${recordId.replace(/[^A-Za-z0-9-]/g, '')}`;
}

/** How the token is named in prose: `Name (SYMBOL)`, whichever of the two is known. */
function subject(stored: StoredRecord): string {
  const { name, symbol } = stored.record.identity;
  if (name !== null && symbol !== null) return `${name} (${symbol})`;
  if (name !== null) return name;
  if (symbol !== null) return symbol;
  return 'Unnamed Solana token';
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Build the citation forms for a stored record.
 *
 * `baseUrl` is the public origin the record is served from; a trailing slash is tolerated. It
 * throws if `capturedAt` is not a UTC ISO 8601 timestamp, which a schema-validated record always
 * is — a citation with a guessed date would be worse than an error.
 */
export function buildCitations(stored: StoredRecord, baseUrl: string): CitationSet {
  const base = baseUrl.trim().replace(/\/+$/, '');
  const { recordId, capturedAt, identity } = stored.record;
  const url = `${base}/records/${recordId}`;
  const verifyUrl = `${base}/verify?record=${recordId}`;
  const parts = utcParts(capturedAt);
  const clock = `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
  const who = subject(stored);
  const note = COINGECKO_ATTRIBUTION.note;
  const hash = stored.hash;

  const plain =
    `Holotype. Record ${recordId}: ${who}, Solana mint ${identity.mint}. ` +
    `Captured ${capturedAt} (UTC). SHA-256 ${hash}. ${note}. ` +
    `Record: ${url}. Verify: ${verifyUrl}.`;

  const apa =
    `Holotype. (${parts.year}, ${parts.monthName} ${parts.day}). ${who} token record ` +
    `(${recordId}) [Dated token record]. Captured ${capturedAt} UTC; SHA-256 ${hash}. ` +
    `${note}. ${url} (verification: ${verifyUrl})`;

  // The exact instant follows the readable date in every form, so a citation pasted anywhere can
  // still be matched back to the record it names without reformatting a date.
  const chicago =
    `Holotype. "${who} Token Record." Catalogue ${recordId}, captured ${parts.monthName} ` +
    `${parts.day}, ${parts.year}, ${clock} UTC (${capturedAt}). SHA-256 ${hash}. ${note}. ` +
    `${url}. Verification: ${verifyUrl}.`;

  const markdown =
    `[Holotype record ${recordId}](${url}) — ${who}, Solana mint \`${identity.mint}\`, ` +
    `captured ${capturedAt} UTC, SHA-256 \`${hash}\`. [Verify](${verifyUrl}). ` +
    `${note} ([coingecko.com](${COINGECKO_ATTRIBUTION.url})).`;

  const bibtex = [
    `@misc{${bibtexKey(recordId)},`,
    `  author       = {{Holotype}},`,
    `  title        = {{${escapeBibtex(who)} token record}},`,
    `  year         = {${parts.year}},`,
    `  month        = {${pad(parts.month)}},`,
    `  day          = {${parts.day}},`,
    `  howpublished = {\\url{${url}}},`,
    `  note         = {Catalogue ${recordId}; Solana mint ${escapeBibtex(identity.mint)}; ` +
      `captured ${capturedAt} UTC; SHA-256 ${hash}; verification \\url{${verifyUrl}}; ${note}},`,
    `}`,
  ].join('\n');

  return { plain, apa, chicago, markdown, bibtex, url, verifyUrl };
}
