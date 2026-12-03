import type { Metadata, Viewport } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';

import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Holotype — dated, sourced records of Solana token state',
    template: '%s — Holotype',
  },
  description:
    'Holotype captures what CoinGecko and the Solana chain reported about a token at one ' +
    'moment, hashes the result, anchors the hash on Solana, and publishes a record anyone can ' +
    're-check.',
  applicationName: 'Holotype',
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  colorScheme: 'light dark',
};

/**
 * The page frame: skip link, wordmark, navigation, main landmark, footer.
 *
 * A server component, like everything that does not need interaction. It carries no data of its
 * own, so the CoinGecko credit lives on the screens that show data rather than here, where it
 * would read as a site-wide badge rather than a credit for the figures on the page.
 */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <div className="page">
          <a className="skip-link" href="#main">
            Skip to main content
          </a>
          <header className="site-header">
            <div className="site-header__inner">
              <Link className="wordmark" href="/">
                Holotype
                <span className="wordmark__tag">Specimen records of Solana token state</span>
              </Link>
              <nav aria-label="Primary" className="site-nav">
                <ul>
                  <li>
                    <Link href="/">Capture</Link>
                  </li>
                  <li>
                    <Link href="/compare">Compare</Link>
                  </li>
                  <li>
                    <Link href="/verify">Verify</Link>
                  </li>
                </ul>
              </nav>
            </div>
          </header>
          <main className="main" id="main">
            <div className="main__inner">{children}</div>
          </main>
          <footer className="site-footer">
            <div className="site-footer__inner">
              <span>
                Holotype records are observations, not advice. Every figure traces to a named source
                call.
              </span>
              <span>
                Market data by{' '}
                <a
                  href="https://www.coingecko.com"
                  rel="noreferrer noopener external"
                  target="_blank"
                >
                  CoinGecko
                </a>
              </span>
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}
