import type { ReactNode } from 'react';

/** One labelled field in a two-column specimen table. */
export interface FieldRow {
  label: string;
  value: ReactNode;
}

/**
 * A two-column field table: row headers on the left, values on the right.
 *
 * Real `<table>` markup with a `<caption>` and `scope="row"` headers, so the label/value
 * relationship survives a screen reader reading cell by cell. It is not a layout grid and must
 * not be used for anything that is not tabular.
 */
export function FieldTable({ caption, rows }: { caption: string; rows: readonly FieldRow[] }) {
  return (
    <table className="table--fields">
      <caption>{caption}</caption>
      <tbody>
        {rows.map((row) => (
          <tr key={row.label}>
            <th scope="row">{row.label}</th>
            <td>{row.value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * A horizontally scrollable wrapper for wide tables.
 *
 * Focusable and labelled, because a scroll container that cannot be reached by keyboard hides
 * its overflowing columns from anyone not using a pointer.
 */
export function TableScroll({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div aria-label={label} className="table-scroll" role="group" tabIndex={0}>
      {children}
    </div>
  );
}
