import { t, type MessageKey } from './i18n';
import { offline, type PendingEdit, type SendResult } from './offline';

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
  // A rejection without an HTTP status (the host sends `'error'`) means the request never got an answer.
  if (e.code !== undefined && e.code !== null && typeof e.code !== 'number') {
    return new ApiError('offline', t('offline.offline'));
  }
  const code = typeof e.code === 'number' ? (STATUS_CODES[e.code] ?? 'internal') : 'internal';
  return new ApiError(code, t(`error.${code}` as MessageKey));
}

export const isOffline = (err: unknown): boolean => err instanceof ApiError && err.code === 'offline';

/** Reads answered from memory while offline: the last success per op and input. */
const READ_CACHE = new Set(['getListView', 'getCloset', 'getClosetSummary', 'listClosets', 'myLists']);
const readCache = new Map<string, unknown>();

export function clearReadCache(): void {
  readCache.clear();
}

async function invoke<T>(op: string, input: unknown): Promise<T> {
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

export async function call<T>(op: string, input: unknown): Promise<T> {
  const cacheKey = READ_CACHE.has(op) ? `${op}:${JSON.stringify(input)}` : null;
  try {
    const data = await invoke<T>(op, input);
    if (offline.state().connection === 'offline') offline.markOnline();
    if (cacheKey) readCache.set(cacheKey, data);
    return data;
  } catch (err) {
    if (!isOffline(err)) throw err;
    offline.markOffline();
    if (cacheKey && readCache.has(cacheKey)) return readCache.get(cacheKey) as T;
    throw err;
  }
}

/**
 * Sends one queued edit; a network failure leaves it queued, any server answer settles it.
 * A refusal is thrown as the ApiError, so the view that made the edit can say why.
 */
export async function sendEdit(edit: PendingEdit): Promise<SendResult> {
  try {
    await call(edit.op, edit.input);
    return 'ok';
  } catch (err) {
    if (isOffline(err)) return 'offline';
    throw err;
  }
}

/** True when the server answers; never served from the read cache. */
export async function probeServer(): Promise<boolean> {
  try {
    await invoke('listClosets', {});
    return true;
  } catch (err) {
    return !isOffline(err);
  }
}
