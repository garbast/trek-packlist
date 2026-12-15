// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createOffline, type OfflineStore, type PendingEdit, type SendResult } from '../../src/client/offline';

const edit = (key: string, input: Record<string, unknown> = {}, label = key): PendingEdit => ({
  key,
  op: 'op',
  input,
  label,
});

let session: { get: ReturnType<typeof vi.fn>; set: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
let stores: OfflineStore[];

function make(send: (e: PendingEdit) => Promise<SendResult>, probe: () => Promise<boolean> = async () => false) {
  const store = createOffline({ send, probe });
  stores.push(store);
  return store;
}

const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  stores = [];
  session = { get: vi.fn(async () => undefined), set: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) };
  (globalThis as { trek?: unknown }).trek = { session };
});

afterEach(() => {
  stores.forEach((s) => s.dispose());
  vi.useRealTimers();
  delete (globalThis as { trek?: unknown }).trek;
});

describe('offline queue', () => {
  it('merges edits with the same key and keeps the first position', () => {
    const store = make(async () => 'ok');
    store.markOffline();
    store.enqueue(edit('a', { qty: 2 }));
    store.enqueue(edit('b'));
    store.enqueue(edit('a', { worn: 1 }));
    expect(store.pending().map((e) => [e.key, e.input])).toEqual([
      ['a', { qty: 2, worn: 1 }],
      ['b', {}],
    ]);
    expect(store.state().pending).toBe(2);
  });

  it('filters pending edits by op', () => {
    const store = make(async () => 'ok');
    store.markOffline();
    store.enqueue({ ...edit('a'), op: 'x' });
    store.enqueue({ ...edit('b'), op: 'y' });
    expect(store.pending('y').map((e) => e.key)).toEqual(['b']);
  });

  it('flushes in order and empties the queue', async () => {
    const sent: string[] = [];
    const store = make(async (e) => {
      sent.push(e.key);
      return 'ok';
    });
    store.markOffline();
    store.enqueue(edit('a'));
    store.enqueue(edit('b'));
    store.markOnline();
    await flushPromises();
    expect(sent).toEqual(['a', 'b']);
    expect(store.pending()).toEqual([]);
    expect(store.state().connection).toBe('online');
  });

  it('sends at once while online', async () => {
    const send = vi.fn(async (): Promise<SendResult> => 'ok');
    const store = make(send);
    store.enqueue(edit('a'));
    await flushPromises();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('stops on offline and keeps the rest', async () => {
    const store = make(async (e) => (e.key === 'b' ? 'offline' : 'ok'));
    store.markOffline();
    store.enqueue(edit('a'));
    store.enqueue(edit('b'));
    store.enqueue(edit('c'));
    store.markOnline();
    await flushPromises();
    expect(store.pending().map((e) => e.key)).toEqual(['b', 'c']);
    expect(store.state().connection).toBe('offline');
  });

  it('drops rejected edits and continues', async () => {
    let reject = 'b';
    const store = make(async (e) => (e.key === reject ? 'rejected' : 'ok'));
    store.markOffline();
    store.enqueue(edit('a'));
    store.enqueue(edit('b', {}, 'Longsleeve'));
    store.markOnline();
    await flushPromises();
    expect(store.pending()).toEqual([]);
    expect(store.state().rejected).toEqual(['Longsleeve']);
    reject = 'c';
    store.enqueue(edit('c', {}, 'Buff'));
    await flushPromises();
    expect(store.state().rejected).toEqual(['Longsleeve', 'Buff']);
    store.dismissRejected();
    expect(store.state().rejected).toEqual([]);
  });

  it('keeps an edit changed during its send', async () => {
    let release: (r: SendResult) => void = () => {};
    const inputs: unknown[] = [];
    const store = make((e) => {
      inputs.push(e.input);
      return inputs.length === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve('ok');
    });
    store.enqueue(edit('a', { worn: 1 }));
    await flushPromises();
    store.enqueue(edit('a', { worn: 2 }));
    release('ok');
    await flushPromises();
    await flushPromises();
    expect(inputs).toEqual([{ worn: 1 }, { worn: 2 }]);
    expect(store.pending()).toEqual([]);
  });

  it('does not resend a newer edit equal to the one just sent', async () => {
    let release: (r: SendResult) => void = () => {};
    const inputs: unknown[] = [];
    const store = make((e) => {
      inputs.push(e.input);
      return inputs.length === 1 ? new Promise((resolve) => (release = resolve)) : Promise.resolve('ok');
    });
    store.enqueue(edit('a', { packed: true }));
    await flushPromises();
    store.enqueue(edit('a', { packed: false }));
    store.enqueue(edit('a', { packed: true }));
    release('ok');
    await flushPromises();
    await flushPromises();
    expect(inputs).toEqual([{ packed: true }]);
    expect(store.pending()).toEqual([]);
  });

  it('keeps sent edits in the overlay until settled', async () => {
    const store = make(async () => 'ok');
    store.markOffline();
    store.enqueue({ ...edit('a', { packed: true }), op: 'setPacked' });
    store.markOnline();
    await flushPromises();
    expect(store.pending()).toEqual([]);
    expect(store.overlay('setPacked').map((e) => e.input)).toEqual([{ packed: true }]);
    store.settle();
    expect(store.overlay('setPacked')).toEqual([]);
  });

  it('drops refused edits from the overlay at once', async () => {
    const store = make(async () => 'rejected');
    store.enqueue(edit('a'));
    await flushPromises();
    expect(store.overlay()).toEqual([]);
  });

  it('lists queued edits after sent ones in the overlay, the queued value winning', async () => {
    const store = make(async () => 'ok');
    store.enqueue(edit('a', { v: 1 }));
    await flushPromises();
    store.markOffline();
    store.enqueue(edit('a', { v: 2 }));
    store.enqueue(edit('b'));
    expect(store.overlay().map((e) => [e.key, e.input])).toEqual([
      ['a', { v: 2 }],
      ['b', {}],
    ]);
  });

  it('stays quiet while sending edits made online', async () => {
    let release: (r: SendResult) => void = () => {};
    const store = make(() => new Promise((resolve) => (release = resolve)));
    store.enqueue(edit('a'));
    await flushPromises();
    expect(store.state().connection).toBe('online');
    release('ok');
    await flushPromises();
  });

  it('says flushing while catching up after being offline', async () => {
    let release: (r: SendResult) => void = () => {};
    const store = make(() => new Promise((resolve) => (release = resolve)));
    store.markOffline();
    store.enqueue(edit('a'));
    store.markOnline();
    await flushPromises();
    expect(store.state().connection).toBe('flushing');
    release('ok');
    await flushPromises();
    expect(store.state().connection).toBe('online');
  });

  it('reset drops everything, also a send that never answers', async () => {
    const store = make(() => new Promise(() => {}));
    store.enqueue(edit('a'));
    await flushPromises();
    store.reset();
    expect(store.pending()).toEqual([]);
    expect(store.state()).toMatchObject({ connection: 'online', pending: 0, rejected: [], hint: null });
  });

  it('mirrors to the session and drops the mirror over 1 KB', () => {
    const store = make(async () => 'ok');
    store.markOffline();
    store.enqueue(edit('a'));
    expect(session.set).toHaveBeenLastCalledWith('pending', [edit('a')]);
    expect(store.state().persisted).toBe(true);
    store.enqueue(edit('b', {}, 'x'.repeat(1024)));
    expect(session.remove).toHaveBeenLastCalledWith('pending');
    expect(store.state().persisted).toBe(false);
  });

  it('removes the mirror once the queue is empty', async () => {
    const store = make(async () => 'ok');
    store.enqueue(edit('a'));
    await flushPromises();
    expect(session.remove).toHaveBeenLastCalledWith('pending');
  });

  it('restores edits from the session under the edits in memory', async () => {
    session.get.mockResolvedValue([edit('a', { worn: 1 }), edit('b')]);
    const sent: unknown[] = [];
    const store = make(async (e) => {
      sent.push([e.key, e.input]);
      return 'ok';
    });
    store.markOffline();
    store.enqueue(edit('a', { worn: 2 }));
    await store.restore();
    expect(session.get).toHaveBeenCalledWith('pending');
    expect(store.pending().map((e) => [e.key, e.input])).toEqual([
      ['a', { worn: 2 }],
      ['b', {}],
    ]);
    store.markOnline();
    await flushPromises();
    expect(sent).toEqual([
      ['a', { worn: 2 }],
      ['b', {}],
    ]);
  });

  it('ignores a malformed session value', async () => {
    session.get.mockResolvedValue([{ key: 1 }, 'x', null]);
    const store = make(async () => 'ok');
    store.markOffline();
    await store.restore();
    expect(store.pending()).toEqual([]);
  });

  it('probes every 30 s while offline and visible', async () => {
    vi.useFakeTimers();
    const probe = vi.fn(async () => true);
    const store = make(async () => 'ok', probe);
    store.markOffline();
    await vi.advanceTimersByTimeAsync(29_999);
    expect(probe).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(store.state().connection).toBe('online');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('does not probe while the document is hidden', async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const probe = vi.fn(async () => true);
    const store = make(async () => 'ok', probe);
    store.markOffline();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).not.toHaveBeenCalled();
    visibility.mockRestore();
  });

  it('flushes on the online event', async () => {
    const send = vi.fn(async (): Promise<SendResult> => 'ok');
    const store = make(send);
    store.markOffline();
    store.enqueue(edit('a'));
    expect(send).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    await flushPromises();
    expect(send).toHaveBeenCalledTimes(1);
    expect(store.state().connection).toBe('online');
  });

  it('goes offline on the offline event', () => {
    const store = make(async () => 'ok');
    window.dispatchEvent(new Event('offline'));
    expect(store.state().connection).toBe('offline');
  });

  it('fires onFlushed once per flush that sent something', async () => {
    const store = make(async () => 'ok');
    const flushed = vi.fn();
    store.onFlushed(flushed);
    store.markOffline();
    store.enqueue(edit('a'));
    store.enqueue(edit('b'));
    store.markOnline();
    await flushPromises();
    expect(flushed).toHaveBeenCalledTimes(1);
    store.markOnline();
    await flushPromises();
    expect(flushed).toHaveBeenCalledTimes(1);
  });

  it('shows a hint for 3 s', async () => {
    vi.useFakeTimers();
    const store = make(async () => 'ok');
    store.showHint('Needs a connection');
    expect(store.state().hint).toBe('Needs a connection');
    await vi.advanceTimersByTimeAsync(3000);
    expect(store.state().hint).toBeNull();
  });

  it('stops probing when a flush empties the queue after an offline event', async () => {
    vi.useFakeTimers();
    let release: (r: SendResult) => void = () => {};
    const probe = vi.fn(async () => false);
    const store = make(() => new Promise((resolve) => (release = resolve)), probe);
    store.enqueue(edit('a'));
    await vi.advanceTimersByTimeAsync(0);
    window.dispatchEvent(new Event('offline'));
    release('ok');
    await vi.advanceTimersByTimeAsync(0);
    expect(store.state().connection).toBe('online');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(probe).not.toHaveBeenCalled();
  });

  it('starts offline when the browser says so', () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const store = make(async () => 'ok');
    expect(store.state().connection).toBe('offline');
    onLine.mockRestore();
  });

  it('probes at once when the document becomes visible while offline', async () => {
    const probe = vi.fn(async () => true);
    const store = make(async () => 'ok', probe);
    store.markOffline();
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(store.state().connection).toBe('online');
  });

  it('does not probe on visibilitychange while online', async () => {
    const probe = vi.fn(async () => true);
    make(async () => 'ok', probe);
    document.dispatchEvent(new Event('visibilitychange'));
    await flushPromises();
    expect(probe).not.toHaveBeenCalled();
  });

  it('keeps sent edits drawn when a view reloads while flushing', async () => {
    let release: (r: SendResult) => void = () => {};
    const store = make(() => new Promise((resolve) => (release = resolve)));
    store.markOffline();
    store.enqueue(edit('a', { v: 1 }));
    store.enqueue(edit('b', { v: 2 }));
    store.markOnline();
    await flushPromises();
    release('ok');
    await flushPromises();
    expect(store.state().connection).toBe('flushing');
    store.settle();
    expect(store.overlay().map((e) => e.key)).toEqual(['a', 'b']);
    release('ok');
    await flushPromises();
    store.settle();
    expect(store.overlay()).toEqual([]);
  });

  it('lists a refusal once when restore lands during its send', async () => {
    let release: (r: SendResult) => void = () => {};
    const send = vi.fn(() => new Promise<SendResult>((resolve) => (release = resolve)));
    const store = make(send);
    store.enqueue(edit('a', { v: 1 }));
    await flushPromises();
    session.get.mockResolvedValue([edit('a', { v: 1 })]);
    await store.restore();
    release('rejected');
    await flushPromises();
    expect(store.state().rejected).toEqual(['a']);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not resend a stored edit that was sent before restore answered', async () => {
    const send = vi.fn(async (): Promise<SendResult> => 'ok');
    let answer: (v: unknown) => void = () => {};
    session.get.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const store = make(send);
    const restoring = store.restore();
    store.enqueue(edit('a', { v: 1 }));
    await flushPromises();
    answer([edit('a', { v: 1 })]);
    await restoring;
    await flushPromises();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('hands the refusal of an edit made online to a handler that takes it', async () => {
    const error = new Error('conflict');
    const store = make(async () => {
      throw error;
    });
    const handler = vi.fn(() => true);
    store.onRefused(handler);
    store.enqueue(edit('a'));
    await flushPromises();
    expect(handler).toHaveBeenCalledWith(edit('a'), error);
    expect(store.state().rejected).toEqual([]);
  });

  it('lists a refusal no handler takes', async () => {
    const store = make(async () => 'rejected');
    store.onRefused(() => false);
    store.enqueue(edit('a'));
    await flushPromises();
    expect(store.state().rejected).toEqual(['a']);
  });

  it('lists refusals while catching up, handler or not', async () => {
    const store = make(async () => 'rejected');
    const handler = vi.fn(() => true);
    store.onRefused(handler);
    store.markOffline();
    store.enqueue(edit('a'));
    store.markOnline();
    await flushPromises();
    expect(handler).not.toHaveBeenCalled();
    expect(store.state().rejected).toEqual(['a']);
  });

  it('notifies subscribers', () => {
    const store = make(async () => 'ok');
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.markOffline();
    expect(listener).toHaveBeenCalled();
    unsubscribe();
    listener.mockClear();
    store.markOnline();
    expect(listener).not.toHaveBeenCalled();
  });
});
