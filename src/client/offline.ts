import { useEffect, useState } from 'preact/hooks';
import { probeServer, sendEdit } from './api';

export type Connection = 'online' | 'offline' | 'flushing';

/** One queued change: the target state for `key`, sent as `op` with `input`. */
export interface PendingEdit {
  key: string;
  op: string;
  input: Record<string, unknown>;
  /** Names the change in the rejection modal. */
  label: string;
}

export type SendResult = 'ok' | 'offline' | 'rejected';

export interface OfflineState {
  connection: Connection;
  pending: number;
  /** False when the queue is too large for the host session and lives in memory only. */
  persisted: boolean;
  rejected: string[];
  hint: string | null;
}

export interface OfflineStore {
  state(): OfflineState;
  subscribe(listener: () => void): () => void;
  enqueue(edit: PendingEdit): void;
  pending(op?: string): readonly PendingEdit[];
  /** What views draw on top of loaded data: queued edits plus sent ones not yet reloaded. */
  overlay(op?: string): readonly PendingEdit[];
  /** A view reloaded from the server: sent edits are in its data now. */
  settle(): void;
  markOffline(): void;
  markOnline(): void;
  flush(): Promise<void>;
  restore(): Promise<void>;
  dismissRejected(): void;
  showHint(text: string): void;
  onFlushed(listener: () => void): () => void;
  /**
   * Offers the server's refusal of an edit made online to the view that made it; a listener
   * returning true takes it, otherwise it goes to the rejection modal like refusals after
   * being offline.
   */
  onRefused(listener: (edit: PendingEdit, error: unknown) => boolean): () => void;
  dispose(): void;
  /** Drops queue, overlay, rejections and any send still on its way (tests). */
  reset(): void;
}

export const PROBE_MS = 30_000;
export const HINT_MS = 3000;
/** The host keeps at most this many bytes per session value. */
const SESSION_MAX_BYTES = 1024;

function isEdit(value: unknown): value is PendingEdit {
  const v = value as PendingEdit | null;
  return (
    !!v &&
    typeof v === 'object' &&
    typeof v.key === 'string' &&
    typeof v.op === 'string' &&
    typeof v.label === 'string' &&
    !!v.input &&
    typeof v.input === 'object'
  );
}

/**
 * Edits that wait for the connection: one target state per key (later edits merge into it
 * and keep its place), sent in order once online, mirrored to the host session so a frame
 * remount in the same app session keeps them.
 */
export function createOffline(opts: {
  send(edit: PendingEdit): Promise<SendResult>;
  probe(): Promise<boolean>;
  sessionKey?: string;
}): OfflineStore {
  const sessionKey = opts.sessionKey ?? 'pending';
  const queue = new Map<string, { edit: PendingEdit; version: number }>();
  const listeners = new Set<() => void>();
  const flushedListeners = new Set<() => void>();
  const refusedListeners = new Set<(edit: PendingEdit, error: unknown) => boolean>();
  let connection: Connection = 'online';
  let persisted = true;
  let rejected: string[] = [];
  let hint: string | null = null;
  let hintTimer: ReturnType<typeof setTimeout> | null = null;
  let probeTimer: ReturnType<typeof setInterval> | null = null;
  let version = 0;
  let flushing = false;
  /** Set when edits made offline are being sent; only then the status says "Saving…". */
  let catchingUp = false;
  /** Bumped by reset(), so a send still on its way cannot touch the new state. */
  let generation = 0;
  const recent = new Map<string, PendingEdit>();
  /** The last input sent per key, so a session copy that restore() reads late is not sent twice. */
  const done = new Map<string, string>();
  let snapshot: OfflineState | null = null;

  const emit = () => {
    snapshot = null;
    listeners.forEach((l) => l());
  };

  const mirror = () => {
    try {
      const edits = [...queue.values()].map((q) => q.edit);
      if (edits.length > 0 && new TextEncoder().encode(JSON.stringify(edits)).length <= SESSION_MAX_BYTES) {
        persisted = true;
        void Promise.resolve(trek.session.set(sessionKey, edits)).catch(() => {});
      } else {
        persisted = edits.length === 0;
        void Promise.resolve(trek.session.remove(sessionKey)).catch(() => {});
      }
    } catch {
      // the session store is a convenience only
    }
  };

  const put = (edit: PendingEdit) => {
    const current = queue.get(edit.key);
    const merged = current ? { ...edit, input: { ...current.edit.input, ...edit.input } } : edit;
    queue.set(edit.key, { edit: merged, version: ++version });
  };

  const probeNow = () => {
    void opts.probe().then(
      (ok) => {
        if (ok && connection === 'offline') store.markOnline();
      },
      () => {},
    );
  };

  const stopProbe = () => {
    if (probeTimer) clearInterval(probeTimer);
    probeTimer = null;
  };

  const store: OfflineStore = {
    state() {
      snapshot ??= { connection, pending: queue.size, persisted, rejected, hint };
      return snapshot;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    enqueue(edit) {
      put(edit);
      mirror();
      emit();
      if (connection === 'online') void store.flush();
    },
    pending(op) {
      const edits = [...queue.values()].map((q) => q.edit);
      return op === undefined ? edits : edits.filter((e) => e.op === op);
    },
    overlay(op) {
      const merged = new Map(recent);
      for (const [key, q] of queue) merged.set(key, q.edit);
      const edits = [...merged.values()];
      return op === undefined ? edits : edits.filter((e) => e.op === op);
    },
    settle() {
      // While flushing, a reload may have started before the latest send landed.
      if (flushing || recent.size === 0) return;
      recent.clear();
      emit();
    },
    markOffline() {
      if (connection !== 'offline') {
        connection = 'offline';
        emit();
      }
      probeTimer ??= setInterval(() => {
        if (document.visibilityState === 'visible') probeNow();
      }, PROBE_MS);
    },
    markOnline() {
      stopProbe();
      if (connection === 'offline') {
        connection = 'online';
        if (queue.size > 0) catchingUp = true;
        emit();
      }
      void store.flush();
    },
    async flush() {
      if (flushing || connection === 'offline' || queue.size === 0) return;
      flushing = true;
      const mine = generation;
      if (catchingUp) connection = 'flushing';
      emit();
      let changed = false;
      while (queue.size > 0) {
        const [key, entry] = queue.entries().next().value as [string, { edit: PendingEdit; version: number }];
        let result: SendResult;
        let error: unknown;
        try {
          result = await opts.send(entry.edit);
        } catch (err) {
          result = 'rejected';
          error = err;
        }
        if (mine !== generation) return;
        if (result === 'offline') break;
        done.set(key, JSON.stringify(entry.edit.input));
        if (result === 'rejected') {
          const taken = !catchingUp && [...refusedListeners].some((l) => l(entry.edit, error));
          if (!taken) rejected = [...rejected, entry.edit.label];
          recent.delete(key);
        } else {
          recent.set(key, entry.edit);
        }
        changed = true;
        const newer = queue.get(key);
        if (newer?.version === entry.version) queue.delete(key);
        else if (result === 'ok' && newer && JSON.stringify(newer.edit.input) === JSON.stringify(entry.edit.input)) {
          // Changed back and forth to what was just saved: nothing left to send.
          queue.delete(key);
        } else if (result === 'ok' && newer) {
          // A newer edit arrived while this one was on its way; send it next, from the back of the line.
          queue.delete(key);
          queue.set(key, newer);
        }
        mirror();
        emit();
      }
      flushing = false;
      if (queue.size > 0) {
        store.markOffline();
      } else {
        stopProbe();
        connection = 'online';
        catchingUp = false;
      }
      emit();
      if (changed) flushedListeners.forEach((l) => l());
    },
    async restore() {
      let stored: unknown;
      try {
        stored = await trek.session.get(sessionKey);
      } catch {
        return;
      }
      if (!Array.isArray(stored)) return;
      const inMemory = new Map(queue);
      queue.clear();
      // Stored order first; an edit made since replaces its stored version and keeps its
      // version, so a send already on its way still settles it.
      for (const edit of stored.filter(isEdit)) {
        const current = inMemory.get(edit.key);
        if (current) queue.set(edit.key, current);
        else if (done.get(edit.key) !== JSON.stringify(edit.input)) put(edit);
        inMemory.delete(edit.key);
      }
      for (const [key, entry] of inMemory) queue.set(key, entry);
      if (queue.size > 0) catchingUp = true;
      mirror();
      emit();
      if (connection === 'online') void store.flush();
    },
    dismissRejected() {
      rejected = [];
      emit();
    },
    showHint(text) {
      if (hintTimer) clearTimeout(hintTimer);
      hint = text;
      emit();
      hintTimer = setTimeout(() => {
        hint = null;
        hintTimer = null;
        emit();
      }, HINT_MS);
    },
    onFlushed(listener) {
      flushedListeners.add(listener);
      return () => flushedListeners.delete(listener);
    },
    onRefused(listener) {
      refusedListeners.add(listener);
      return () => refusedListeners.delete(listener);
    },
    reset() {
      generation++;
      queue.clear();
      recent.clear();
      done.clear();
      rejected = [];
      hint = null;
      if (hintTimer) clearTimeout(hintTimer);
      hintTimer = null;
      stopProbe();
      flushing = false;
      catchingUp = false;
      connection = 'online';
      mirror();
      emit();
    },
    dispose() {
      stopProbe();
      if (hintTimer) clearTimeout(hintTimer);
      globalThis.removeEventListener?.('online', onOnline);
      globalThis.removeEventListener?.('offline', onOffline);
      globalThis.document?.removeEventListener('visibilitychange', onVisible);
    },
  };

  const onOnline = () => store.markOnline();
  const onOffline = () => store.markOffline();
  const onVisible = () => {
    if (connection === 'offline' && document.visibilityState === 'visible') probeNow();
  };
  globalThis.addEventListener?.('online', onOnline);
  globalThis.addEventListener?.('offline', onOffline);
  globalThis.document?.addEventListener('visibilitychange', onVisible);
  if (globalThis.navigator?.onLine === false) store.markOffline();
  return store;
}

/** The app's queue, sending through `api.ts`. */
export const offline: OfflineStore = createOffline({ send: (edit) => sendEdit(edit), probe: () => probeServer() });

export function useOffline(): OfflineState {
  const [state, setState] = useState(offline.state());
  useEffect(() => {
    setState(offline.state());
    return offline.subscribe(() => setState(offline.state()));
  }, []);
  return state;
}
