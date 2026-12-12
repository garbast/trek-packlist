import { t, type MessageKey } from './i18n';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const STATUS_CODES: Record<number, string> = {
  400: 'bad_request',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
};

let currency: string | undefined;

/** Sets the display currency sent with every call; anything but an ISO 4217 shape is dropped. */
export function setCurrency(value: string | undefined): void {
  currency = value && /^[A-Z]{3}$/.test(value) ? value : undefined;
}

function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  const e = (err ?? {}) as { code?: unknown; body?: { error?: unknown; message?: unknown }; message?: unknown };
  // The host rejects with the HTTP status as `code` and drops the response body;
  // an `{ error, message }` body is honoured should a host version forward it.
  const body = e.body;
  if (body && typeof body.error === 'string') {
    return new ApiError(body.error, typeof body.message === 'string' ? body.message : body.error);
  }
  const code = typeof e.code === 'number' ? (STATUS_CODES[e.code] ?? 'internal') : 'internal';
  return new ApiError(code, t(`error.${code}` as MessageKey));
}

export async function call<T>(op: string, input: unknown): Promise<T> {
  try {
    const response = (await trek.invoke(`/${op}`, {
      method: 'POST',
      body: currency ? { currency, input } : { input },
    })) as { data: T };
    return response.data;
  } catch (err) {
    throw toApiError(err);
  }
}
