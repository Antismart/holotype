import Link from 'next/link';

import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Not found',
};

/** The 404 page: says what was not found and offers the two ways back in. */
export default function NotFound() {
  return (
    <>
      <h1 className="page-title">No such record</h1>
      <p className="lead">
        There is no record at this address. A catalogue number looks like{' '}
        <span className="mono">HT-20261202-7KQ3F2</span>, and a record exists only if it was
        captured on this deployment&rsquo;s store.
      </p>
      <div className="row mt-6">
        <Link className="button" href="/">
          Capture a record
        </Link>
        <Link className="button button--quiet" href="/verify">
          Verify a record you already hold
        </Link>
      </div>
    </>
  );
}
