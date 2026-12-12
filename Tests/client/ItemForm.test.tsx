// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FormatEnv } from '../../src/client/format';
import { setLanguage } from '../../src/client/i18n';
import { toCentigrams } from '../../src/shared/units';
import { ItemForm } from '../../src/client/views/ItemForm';

const potItem = {
  id: 'i1',
  closetId: 'c1',
  categoryId: null,
  name: 'Pot',
  manufacturer: null,
  product: null,
  weightCg: 2834,
  price: null,
  url: null,
  description: null,
  archived: false,
  inLists: [],
};

const metric: FormatEnv = { locale: 'de-DE', system: 'metric' };
const imperial: FormatEnv = { locale: 'en-US', system: 'imperial' };

afterEach(() => {
  cleanup();
  setLanguage('en');
});

function setup(env = metric, currency: string | undefined = 'CHF', item?: Parameters<typeof ItemForm>[0]['item']) {
  const onSubmit = vi.fn();
  render(
    <ItemForm closetId="c1" categories={[]} env={env} currency={currency} item={item} onSubmit={onSubmit} onCancel={() => {}} />,
  );
  return onSubmit;
}

const type = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } });
const submit = () => fireEvent.submit(screen.getByRole('form'));

describe('ItemForm', () => {
  it('parses "12,5" g into weight 12.5 g on submit', () => {
    const onSubmit = setup();
    type('Name', 'Spork');
    type('Weight', '12,5');
    submit();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0]![0]).toMatchObject({
      closetId: 'c1',
      name: 'Spork',
      weight: { value: 12.5, unit: 'g' },
      price: null,
    });
  });

  it('preselects the context currency', () => {
    const onSubmit = setup();
    expect((screen.getByLabelText('Currency') as HTMLSelectElement).value).toBe('CHF');
    type('Name', 'Tent');
    type('Price', '131,90');
    submit();
    expect(onSubmit.mock.calls[0]![0].price).toEqual({ amount: 131.9, currency: 'CHF' });
  });

  it('rejects ftp:// url before submit', () => {
    const onSubmit = setup();
    type('Name', 'Tent');
    type('URL', 'ftp://example.com/x');
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a valid http(s) URL.')).toBeTruthy();
  });

  it('shows weight in oz for the imperial system', () => {
    setup(imperial, 'USD', {
      id: 'i1',
      closetId: 'c1',
      categoryId: null,
      name: 'Pot',
      manufacturer: null,
      product: null,
      weightCg: 2834,
      price: null,
      url: null,
      description: null,
      archived: false,
      inLists: [],
    });
    expect((screen.getByLabelText('Weight unit') as HTMLSelectElement).value).toBe('oz');
    expect((screen.getByLabelText('Weight') as HTMLInputElement).value).toBe('1');
  });

  it('rejects an empty name and a non-numeric weight', () => {
    const onSubmit = setup();
    type('Weight', 'abc');
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a name.')).toBeTruthy();
    expect(screen.getByText('Enter a valid number.')).toBeTruthy();
  });

  it('submits the exact stored weight when the weight is untouched', () => {
    const onSubmit = setup(imperial, 'USD', potItem);
    submit();
    const { weight } = onSubmit.mock.calls[0]![0];
    expect(toCentigrams(weight.value, weight.unit)).toBe(2834);
  });

  it('converts the untouched stored weight when the unit changes', () => {
    const onSubmit = setup(metric, 'CHF', { ...potItem, weightCg: 28800 });
    const unit = () => screen.getByLabelText('Weight unit');
    const shown = () => (screen.getByLabelText('Weight') as HTMLInputElement).value;
    expect(shown()).toBe('288');
    fireEvent.change(unit(), { target: { value: 'oz' } });
    expect(shown()).toBe('10.16');
    fireEvent.change(unit(), { target: { value: 'kg' } });
    expect(shown()).toBe('0.288');
    submit();
    const { weight } = onSubmit.mock.calls[0]![0];
    expect(toCentigrams(weight.value, weight.unit)).toBe(28800);
  });

  it('keeps a typed weight and submits it in the newly chosen unit', () => {
    const onSubmit = setup();
    type('Name', 'Pot');
    type('Weight', '288');
    fireEvent.change(screen.getByLabelText('Weight unit'), { target: { value: 'oz' } });
    expect((screen.getByLabelText('Weight') as HTMLInputElement).value).toBe('288');
    submit();
    expect(onSubmit.mock.calls[0]![0].weight).toEqual({ value: 288, unit: 'oz' });
  });

  it('rejects an oversized weight', () => {
    const onSubmit = setup();
    type('Name', 'Anvil');
    type('Weight', '10000000');
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a valid number.')).toBeTruthy();
  });

  it.each([
    ['Weight', '-5'],
    ['Price', '-1'],
    ['Price', '10000000'],
  ])('rejects %s "%s"', (label, value) => {
    const onSubmit = setup();
    type('Name', 'X');
    type(label, value);
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Enter a valid number.')).toBeTruthy();
  });

  it('rejects a description over 10000 characters', () => {
    const onSubmit = setup();
    type('Name', 'X');
    type('Description', 'a'.repeat(10001));
    submit();
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('The description is too long.')).toBeTruthy();
  });
});
