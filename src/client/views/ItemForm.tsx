import { useState } from 'preact/hooks';
import type { FormatEnv } from '../format';
import { t, type MessageKey } from '../i18n';
import { fromCentigrams, MAX_CG, parseDecimal, toCentigrams, type WeightUnit } from '../../shared/units';
import type { CategoryDto, ItemDto, SaveItemInput } from '../../server/closet/closetService';

const UNITS: readonly WeightUnit[] = ['g', 'kg', 'oz', 'lb'];
const COMMON_CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'SEK', 'NOK', 'DKK', 'PLN', 'CZK'];
const MAX_NAME = 200;
const MAX_URL = 2000;
const MAX_PRICE = 1e7;
const MAX_DESCRIPTION = 10000;

export const defaultUnit = (env: FormatEnv): WeightUnit => (env.system === 'imperial' ? 'oz' : 'g');

const decimals = (unit: WeightUnit) => (unit === 'g' || unit === 'oz' ? 2 : 3);

function weightText(cg: number, unit: WeightUnit): string {
  return String(Number(fromCentigrams(cg, unit).toFixed(decimals(unit))));
}

function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}

type Field = 'name' | 'weight' | 'price' | 'url' | 'description';
type Errors = Partial<Record<Field, MessageKey>>;

interface Props {
  closetId: string;
  categories: CategoryDto[];
  env: FormatEnv;
  /** Currency preselected for new prices (the TREK display currency). */
  currency?: string;
  item?: ItemDto;
  busy?: boolean;
  /** Message from a rejected save, shown above the buttons. */
  error?: string;
  onSubmit(input: SaveItemInput): void;
  onCancel(): void;
}

export function ItemForm({ closetId, categories, env, currency, item, busy, error, onSubmit, onCancel }: Props) {
  const unitDefault = defaultUnit(env);
  const [name, setName] = useState(item?.name ?? '');
  const [manufacturer, setManufacturer] = useState(item?.manufacturer ?? '');
  const [product, setProduct] = useState(item?.product ?? '');
  const [categoryId, setCategoryId] = useState(item?.categoryId ?? '');
  const [weight, setWeight] = useState(item ? weightText(item.weightCg, unitDefault) : '');
  const [weightTouched, setWeightTouched] = useState(false);
  const [unit, setUnit] = useState<WeightUnit>(unitDefault);
  const [price, setPrice] = useState(item?.price ? String(item.price.cents / 100) : '');
  const [priceCurrency, setPriceCurrency] = useState(item?.price?.currency ?? currency ?? 'EUR');
  const [url, setUrl] = useState(item?.url ?? '');
  const [description, setDescription] = useState(item?.description ?? '');
  const [errors, setErrors] = useState<Errors>({});

  const currencies = [...new Set([priceCurrency, ...(currency ? [currency] : []), ...COMMON_CURRENCIES])];

  const submit = (event: Event) => {
    event.preventDefault();
    const next: Errors = {};
    const trimmedName = name.trim();
    if (trimmedName === '' || trimmedName.length > MAX_NAME) next.name = 'item.error.name';

    // An untouched weight on an existing item is submitted exactly (no round trip through the rounded display value).
    const exact = item && !weightTouched;
    const weightValue = exact ? item.weightCg / 100 : weight.trim() === '' ? 0 : parseDecimal(weight);
    const weightUnit: WeightUnit = exact ? 'g' : unit;
    if (weightValue === null || toCentigrams(weightValue, weightUnit) >= MAX_CG) next.weight = 'item.error.number';

    if (description.length > MAX_DESCRIPTION) next.description = 'item.error.description';

    const priceValue = price.trim() === '' ? null : parseDecimal(price);
    if (price.trim() !== '' && (priceValue === null || priceValue >= MAX_PRICE)) next.price = 'item.error.number';

    const trimmedUrl = url.trim();
    if (trimmedUrl !== '' && (trimmedUrl.length > MAX_URL || !isHttpUrl(trimmedUrl))) next.url = 'item.error.url';

    setErrors(next);
    if (Object.keys(next).length > 0 || weightValue === null) return;

    const payload: SaveItemInput = {
      closetId,
      ...(item ? { id: item.id } : {}),
      name: trimmedName,
      manufacturer: manufacturer.trim(),
      product: product.trim(),
      categoryId: categoryId === '' ? null : categoryId,
      weight: { value: weightValue, unit: weightUnit },
      price: priceValue === null ? null : { amount: priceValue, currency: priceCurrency },
      url: trimmedUrl,
      description,
    };
    onSubmit(payload);
  };

  const fieldError = (field: Field) =>
    errors[field] ? (
      <span class="trek-error" role="alert">
        {t(errors[field])}
      </span>
    ) : null;

  return (
    <form role="form" class="trek-stack" onSubmit={submit} noValidate>
      <label class="trek-stack">
        {t('item.name')}
        <input class="trek-input" value={name} maxLength={MAX_NAME} onInput={(e) => setName(e.currentTarget.value)} />
        {fieldError('name')}
      </label>
      <div class="trek-cluster">
        <label class="trek-stack">
          {t('item.manufacturer')}
          <input class="trek-input" value={manufacturer} maxLength={MAX_NAME} onInput={(e) => setManufacturer(e.currentTarget.value)} />
        </label>
        <label class="trek-stack">
          {t('item.product')}
          <input class="trek-input" value={product} maxLength={MAX_NAME} onInput={(e) => setProduct(e.currentTarget.value)} />
        </label>
      </div>
      <label class="trek-stack">
        {t('item.category')}
        <select class="trek-select" value={categoryId} onChange={(e) => setCategoryId(e.currentTarget.value)}>
          <option value="">{t('item.noCategory')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      <div class="trek-cluster">
        <label class="trek-stack">
          {t('item.weight')}
          <input class="trek-input" inputMode="decimal" value={weight} onInput={(e) => {
              setWeight(e.currentTarget.value);
              setWeightTouched(true);
            }}
          />
          {fieldError('weight')}
        </label>
        <label class="trek-stack">
          {t('item.weightUnit')}
          <select class="trek-select" value={unit} onChange={(e) => {
              const next = e.currentTarget.value as WeightUnit;
              setUnit(next);
              // An untouched stored weight is re-expressed in the new unit (from the exact centigrams);
              // a typed value is the user's number for the unit they pick and stays as typed.
              if (item && !weightTouched) setWeight(weightText(item.weightCg, next));
            }}>
            {UNITS.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="trek-cluster">
        <label class="trek-stack">
          {t('item.price')}
          <input class="trek-input" inputMode="decimal" value={price} onInput={(e) => setPrice(e.currentTarget.value)} />
          {fieldError('price')}
        </label>
        <label class="trek-stack">
          {t('item.currency')}
          <select class="trek-select" value={priceCurrency} onChange={(e) => setPriceCurrency(e.currentTarget.value)}>
            {currencies.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label class="trek-stack">
        {t('item.url')}
        <input class="trek-input" inputMode="url" value={url} onInput={(e) => setUrl(e.currentTarget.value)} />
        {fieldError('url')}
      </label>
      <label class="trek-stack">
        {t('item.description')}
        <textarea class="trek-input" rows={3} value={description} onInput={(e) => setDescription(e.currentTarget.value)} />
        {fieldError('description')}
      </label>
      {error && (
        <p class="trek-error" role="alert">
          {error}
        </p>
      )}
      <div class="trek-cluster">
        <button type="submit" class="trek-btn trek-btn--primary" disabled={busy}>
          {t('common.save')}
        </button>
        <button type="button" class="trek-btn trek-btn--ghost" onClick={onCancel}>
          {t('common.cancel')}
        </button>
      </div>
    </form>
  );
}
