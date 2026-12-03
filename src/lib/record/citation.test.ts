import { describe, expect, it } from 'vitest';

import type { CitationSet } from './citation';
import { buildCitations } from './citation';
import type { StoredRecord, TokenRecord } from './types';
import { makeRecord, makeStored, SYNTHETIC_MINT, SYNTHETIC_RECORD_ID } from './test-support';

const BASE_URL = 'https://holotype.example';

function citations(
  change: (record: TokenRecord) => TokenRecord = (record) => record,
  baseUrl = BASE_URL,
): { set: CitationSet; stored: StoredRecord } {
  const stored = makeStored(change(makeRecord()));
  return { set: buildCitations(stored, baseUrl), stored };
}

/** The five prose forms, so the shared requirements can be asserted over all of them. */
const FORMS = ['plain', 'apa', 'chicago', 'markdown', 'bibtex'] as const;

describe('buildCitations — what every form must carry', () => {
  const { set, stored } = citations();

  for (const form of FORMS) {
    it(`${form} carries the catalogue number`, () => {
      expect(set[form]).toContain(SYNTHETIC_RECORD_ID);
    });

    it(`${form} carries the capture timestamp in UTC`, () => {
      expect(set[form]).toContain('2026-12-02T09:41:07.000Z');
      expect(set[form]).toContain('UTC');
    });

    it(`${form} carries the record URL`, () => {
      expect(set[form]).toContain(`${BASE_URL}/records/${SYNTHETIC_RECORD_ID}`);
    });

    it(`${form} carries the verification URL`, () => {
      expect(set[form]).toContain(`${BASE_URL}/verify?record=${SYNTHETIC_RECORD_ID}`);
    });

    it(`${form} credits CoinGecko`, () => {
      expect(set[form]).toContain('Data provided by CoinGecko');
    });

    it(`${form} carries the hash, so it stays checkable if the page moves`, () => {
      expect(set[form]).toContain(stored.hash);
    });
  }

  it('returns the two URLs alongside the prose', () => {
    expect(set.url).toBe(`${BASE_URL}/records/${SYNTHETIC_RECORD_ID}`);
    expect(set.verifyUrl).toBe(`${BASE_URL}/verify?record=${SYNTHETIC_RECORD_ID}`);
  });

  it('names the token and its mint, and makes no claim about it', () => {
    const joined = FORMS.map((form) => set[form]).join(' ');
    expect(joined).toContain('Holotype Synthetic Token (HOLO)');
    expect(joined).toContain(SYNTHETIC_MINT);
    for (const word of ['scam', 'rug', 'risky', 'recommend', 'invest']) {
      expect(joined.toLowerCase()).not.toContain(word);
    }
  });
});

describe('buildCitations — the individual forms', () => {
  const { set, stored } = citations();

  it('writes the plain form as one readable sentence run', () => {
    expect(set.plain).toBe(
      `Holotype. Record ${SYNTHETIC_RECORD_ID}: Holotype Synthetic Token (HOLO), Solana mint ` +
        `${SYNTHETIC_MINT}. Captured 2026-12-02T09:41:07.000Z (UTC). SHA-256 ${stored.hash}. ` +
        `Data provided by CoinGecko. Record: ${set.url}. Verify: ${set.verifyUrl}.`,
    );
  });

  it('writes the APA date as year, month name and day', () => {
    expect(set.apa).toContain('Holotype. (2026, December 2).');
    expect(set.apa).toContain('[Dated token record]');
  });

  it('writes the Chicago form with a quoted title and a clock time', () => {
    expect(set.chicago).toContain('"Holotype Synthetic Token (HOLO) Token Record."');
    expect(set.chicago).toContain('captured December 2, 2026, 09:41:07 UTC');
  });

  it('pads the Chicago clock time', () => {
    const early = citations((record) => ({ ...record, capturedAt: '2026-01-05T04:05:06.000Z' }));
    expect(early.set.chicago).toContain('captured January 5, 2026, 04:05:06 UTC');
  });

  it('writes the markdown form with working links', () => {
    expect(set.markdown).toContain(`[Holotype record ${SYNTHETIC_RECORD_ID}](${set.url})`);
    expect(set.markdown).toContain(`[Verify](${set.verifyUrl})`);
    expect(set.markdown).toContain('[coingecko.com](https://www.coingecko.com)');
    expect(set.markdown).toContain(`\`${SYNTHETIC_MINT}\``);
    expect(set.markdown).toContain(`\`${stored.hash}\``);
  });
});

describe('buildCitations — the BibTeX entry', () => {
  const { set, stored } = citations();

  it('is a well-formed @misc entry with balanced braces', () => {
    expect(set.bibtex.startsWith('@misc{')).toBe(true);
    expect(set.bibtex.trimEnd().endsWith('}')).toBe(true);
    const opens = (set.bibtex.match(/{/g) ?? []).length;
    const closes = (set.bibtex.match(/}/g) ?? []).length;
    expect(opens).toBe(closes);
  });

  it('uses a stable citation key derived from the catalogue number', () => {
    expect(set.bibtex.split('\n')[0]).toBe(`@misc{holotype-${SYNTHETIC_RECORD_ID},`);
    const again = buildCitations(makeStored(makeRecord()), BASE_URL);
    expect(again.bibtex).toBe(set.bibtex);
  });

  it('carries the expected fields, one per line', () => {
    const lines = set.bibtex.split('\n');
    expect(lines.some((line) => line.includes('author       = {{Holotype}}'))).toBe(true);
    expect(
      lines.some((line) =>
        line.includes('title        = {{Holotype Synthetic Token (HOLO) token record}}'),
      ),
    ).toBe(true);
    expect(lines.some((line) => line.includes('year         = {2026}'))).toBe(true);
    expect(lines.some((line) => line.includes('month        = {12}'))).toBe(true);
    expect(lines.some((line) => line.includes('day          = {2}'))).toBe(true);
    expect(set.bibtex).toContain(`howpublished = {\\url{${set.url}}}`);
    expect(set.bibtex).toContain(`verification \\url{${set.verifyUrl}}`);
    expect(set.bibtex).toContain(`SHA-256 ${stored.hash}`);
  });

  it('escapes BibTeX special characters in a token name', () => {
    const awkward = citations((record) => ({
      ...record,
      identity: { ...record.identity, name: 'Cash & Co {100% $afe} #1 ~ ^2 \\ back', symbol: null },
    }));
    expect(awkward.set.bibtex).toContain(
      'Cash \\& Co \\{100\\% \\$afe\\} \\#1 \\textasciitilde{} \\textasciicircum{}2 ' +
        '\\textbackslash{} back token record',
    );
    const opens = (awkward.set.bibtex.match(/{/g) ?? []).length;
    const closes = (awkward.set.bibtex.match(/}/g) ?? []).length;
    expect(opens).toBe(closes);
  });
});

describe('buildCitations — base URL handling', () => {
  it('does not double the slash when the base URL has a trailing one', () => {
    const trailing = buildCitations(makeStored(makeRecord()), 'https://holotype.example/');
    expect(trailing.url).toBe(`https://holotype.example/records/${SYNTHETIC_RECORD_ID}`);
    expect(trailing.verifyUrl).toBe(
      `https://holotype.example/verify?record=${SYNTHETIC_RECORD_ID}`,
    );
    expect(trailing.plain).not.toContain('example//');
  });

  it('tolerates several trailing slashes and surrounding whitespace', () => {
    const messy = buildCitations(makeStored(makeRecord()), '  https://holotype.example///  ');
    expect(messy.url).toBe(`https://holotype.example/records/${SYNTHETIC_RECORD_ID}`);
  });

  it('keeps a path prefix in the base URL', () => {
    const prefixed = buildCitations(makeStored(makeRecord()), 'https://example.invalid/holotype');
    expect(prefixed.url).toBe(`https://example.invalid/holotype/records/${SYNTHETIC_RECORD_ID}`);
    expect(prefixed.verifyUrl).toBe(
      `https://example.invalid/holotype/verify?record=${SYNTHETIC_RECORD_ID}`,
    );
  });

  it('produces root-relative URLs for an empty base URL', () => {
    const relative = buildCitations(makeStored(makeRecord()), '');
    expect(relative.url).toBe(`/records/${SYNTHETIC_RECORD_ID}`);
    expect(relative.verifyUrl).toBe(`/verify?record=${SYNTHETIC_RECORD_ID}`);
  });
});

describe('buildCitations — partial identity', () => {
  it('uses the name alone when there is no symbol', () => {
    const { set } = citations((record) => ({
      ...record,
      identity: { ...record.identity, symbol: null },
    }));
    expect(set.plain).toContain('Record HT-20261202-7KQ3F2: Holotype Synthetic Token, Solana mint');
  });

  it('uses the symbol alone when there is no name', () => {
    const { set } = citations((record) => ({
      ...record,
      identity: { ...record.identity, name: null },
    }));
    expect(set.chicago).toContain('"HOLO Token Record."');
  });

  it('says the token is unnamed rather than inventing a name', () => {
    const { set } = citations((record) => ({
      ...record,
      identity: { ...record.identity, name: null, symbol: null },
    }));
    for (const form of FORMS) expect(set[form]).toContain('Unnamed Solana token');
  });
});

describe('buildCitations — refusals', () => {
  it('throws rather than guess when the capture time is not UTC ISO 8601', () => {
    const stored = makeStored({ ...makeRecord(), capturedAt: '2026-12-02' });
    expect(() => buildCitations(stored, BASE_URL)).toThrow(/UTC ISO 8601/);
  });
});
