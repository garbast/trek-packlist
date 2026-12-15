// @vitest-environment jsdom
// compat is loaded in the app (createPortal), and it maps onChange to the input event.
import 'preact/compat';
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NumberField } from '../../src/client/views/NumberField';

/** A real change event: Testing Library turns fireEvent.change into input once preact/compat is loaded. */
const nativeChange = (field: HTMLElement, value: string) => {
  (field as HTMLInputElement).value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
};

afterEach(cleanup);

const field = () => screen.getByRole('spinbutton') as HTMLInputElement;

describe('NumberField', () => {
  it('does not commit while typing, only on change', () => {
    const onCommit = vi.fn();
    render(<NumberField value={1} min={0} max={999} label="Qty" onCommit={onCommit} />);
    fireEvent.input(field(), { target: { value: '1' } });
    fireEvent.input(field(), { target: { value: '12' } });
    expect(onCommit).not.toHaveBeenCalled();
    nativeChange(field(), '12');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(12);
  });

  it('commits once on blur and keeps the typed value shown', () => {
    const onCommit = vi.fn();
    render(<NumberField value={1} min={0} max={999} label="Qty" onCommit={onCommit} />);
    fireEvent.input(field(), { target: { value: '0' } });
    fireEvent.focusOut(field());
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(0);
    expect(field().value).toBe('0');
  });

  it('resets an invalid value on commit', () => {
    const onCommit = vi.fn();
    render(<NumberField value={2} min={1} max={9} label="Qty" onCommit={onCommit} />);
    fireEvent.input(field(), { target: { value: '0' } });
    fireEvent.focusOut(field());
    expect(onCommit).not.toHaveBeenCalled();
    expect(field().value).toBe('2');
  });

  it('lets the same value be committed again after leaving the field', () => {
    const onCommit = vi.fn();
    // The parent keeps value 1, e.g. because the server refused the change.
    render(<NumberField value={1} min={0} max={9} label="Qty" onCommit={onCommit} />);
    fireEvent.input(field(), { target: { value: '3' } });
    nativeChange(field(), '3');
    fireEvent.focusOut(field());
    expect(onCommit).toHaveBeenCalledTimes(1);
    fireEvent.input(field(), { target: { value: '3' } });
    nativeChange(field(), '3');
    expect(onCommit).toHaveBeenCalledTimes(2);
  });
});
