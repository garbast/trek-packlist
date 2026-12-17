/** The subset of the design-kit bridge (`window.trek`) this plugin uses. */
export interface TrekHostContext {
  userId: string | null;
  theme?: string;
  locale?: string;
  dir?: 'ltr' | 'rtl';
  user: { name: string; avatar?: string | null; isAdmin?: boolean } | null;
  viewport?: {
    /** TREK sends `'phone'` or `'desktop'`. */
    formFactor?: string;
    [key: string]: unknown;
  };
  formats?: {
    locale?: string;
    currency?: string;
    /** TREK sends `'metric'` or `'imperial'`. */
    distanceUnit?: string;
    [key: string]: unknown;
  };
}

export interface TrekBridge {
  onContext(cb: (ctx: TrekHostContext) => void): () => void;
  invoke(sub: string, opts?: { method?: string; body?: unknown }): Promise<unknown>;
  session: {
    get(key: string): Promise<unknown>;
    set(key: string, value: unknown): Promise<unknown>;
    remove(key: string): Promise<unknown>;
  };
  notify(kind: string, text: string): void;
  /** Asks the host to open an in-app path such as `/dashboard`. */
  navigate(to: string): void;
  /** Asks the host to open an http(s) URL in a new tab (the frame itself may not open popups). */
  openExternal(url: string): void;
  confirm(
    opts: string | { title?: string; message?: string; confirmLabel?: string; cancelLabel?: string; danger?: boolean },
  ): Promise<boolean>;
}

declare global {
  interface Window {
    trek: TrekBridge;
  }
  var trek: TrekBridge;
}
