import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';

/**
 * A glass card section named for assistive tech by `title`; the title shows as its
 * h3 unless the page heading above already says it (`showTitle={false}`).
 */
export function Card({
  title,
  showTitle = true,
  class: extra,
  children,
}: {
  title: string;
  showTitle?: boolean;
  class?: string;
  children: ComponentChildren;
}) {
  return (
    <section class={extra ? `trek-glass trek-stack gc-card ${extra}` : 'trek-glass trek-stack gc-card'} style="padding:12px" aria-label={title}>
      {showTitle && <h3 class="trek-subtitle gc-group-title">{title}</h3>}
      {children}
    </section>
  );
}

/**
 * A category card whose title is the toggle that collapses it; `aside` (a count or a sum)
 * stays visible in the header, so a collapsed card still tells what it holds.
 */
export function CollapsibleCard({
  title,
  aside,
  collapsed,
  onCollapse,
  children,
}: {
  title: string;
  aside?: ComponentChildren;
  collapsed: boolean;
  onCollapse(collapsed: boolean): void;
  children: ComponentChildren;
}) {
  const bodyId = useId();
  return (
    <section class="trek-glass trek-stack gc-card" style="padding:12px" aria-label={title}>
      <div class="gc-group-head">
        <h3 class="trek-subtitle gc-group-title">
          <button
            type="button"
            class="gc-group-toggle"
            aria-expanded={!collapsed}
            aria-controls={bodyId}
            onClick={() => onCollapse(!collapsed)}
          >
            <span class="gc-chevron" aria-hidden="true" />
            {title}
          </button>
        </h3>
        {aside !== undefined && <span class="gc-group-aside">{aside}</span>}
      </div>
      <div id={bodyId} class="trek-stack gc-group-body" hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
