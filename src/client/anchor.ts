/** Where a popup fixed to the window opens: below its trigger, on the side the trigger sits. */
export type Anchor = { top: string; left?: string; right?: string };

export function anchorBelow(el: HTMLElement): Anchor {
  const r = el.getBoundingClientRect();
  const top = `${r.bottom + 4}px`;
  // A trigger in the left half opens to the right, so the popup never leaves the frame on the left.
  return r.left < window.innerWidth / 2 ? { top, left: `${r.left}px` } : { top, right: `${window.innerWidth - r.right}px` };
}
