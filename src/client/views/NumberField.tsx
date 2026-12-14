import { useEffect, useState } from 'preact/hooks';

/** Three digits fit the field; the closet and the list cap entries there (the server allows up to 1000). */
export const MAX_FIELD_QUANTITY = 999;

interface Props {
  /** `undefined` shows an empty field. */
  value: number | undefined;
  min: number;
  max: number;
  label: string;
  disabled?: boolean;
  /** Bumped on every reload, so a draft the server did not take falls back even when `value` stayed the same. */
  rev?: number;
  onCommit(value: number): void;
}

/** A small whole-number field that commits on change or blur; invalid input falls back to `value`. */
export function NumberField({ value, min, max, label, disabled, rev, onCommit }: Props) {
  const shown = value === undefined ? '' : String(value);
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown, rev]);
  const commit = (field: HTMLInputElement) => {
    const raw = field.value;
    const next = Number(raw);
    if (raw.trim() === '' || !Number.isInteger(next) || next < min || next > max) {
      // Set the element too: when the draft never rendered, resetting state alone changes nothing.
      field.value = shown;
      return setDraft(shown);
    }
    if (next !== value) onCommit(next);
  };
  return (
    <input
      type="number"
      class="trek-input gc-qty-input"
      inputMode="numeric"
      min={min}
      max={max}
      aria-label={label}
      value={draft}
      disabled={disabled}
      onInput={(e) => setDraft(e.currentTarget.value)}
      onChange={(e) => commit(e.currentTarget)}
      onBlur={(e) => commit(e.currentTarget)}
    />
  );
}
