import type { ComponentChildren } from 'preact';

/**
 * A glass card section named for assistive tech by `title`; the title shows as its
 * h3 unless the page heading above already says it (`showTitle={false}`).
 */
export function Card({
  title,
  showTitle = true,
  children,
}: {
  title: string;
  showTitle?: boolean;
  children: ComponentChildren;
}) {
  return (
    <section class="trek-glass trek-stack gc-card" style="padding:12px" aria-label={title}>
      {showTitle && <h3 class="trek-subtitle gc-group-title">{title}</h3>}
      {children}
    </section>
  );
}
