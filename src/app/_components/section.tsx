import type { ReactNode } from 'react';

/**
 * One numbered division of a specimen label.
 *
 * The number is catalogue furniture rather than content, so it is hidden from assistive
 * technology; the heading text carries the meaning. `hint` is for a short right-aligned note
 * such as which endpoint fed the section.
 */
export function Section({
  num,
  title,
  id,
  hint,
  children,
}: {
  num: string;
  title: string;
  id: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={`${id}-heading`} className="section" id={id}>
      <div className="section__head">
        <span aria-hidden="true" className="section__num">
          {num}
        </span>
        <h2 className="section__title" id={`${id}-heading`}>
          {title}
        </h2>
        {hint ? <span className="section__hint">{hint}</span> : null}
      </div>
      {children}
    </section>
  );
}
