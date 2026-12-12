import type { PluginContext } from 'trek-plugin-sdk';

export type Dialect = 'sqlite' | 'postgres';

export interface Stmt {
  text: string;
  args: unknown[];
}

type CtxDb = PluginContext['db'];

const MAX_TX_STATEMENTS = 100;

let makeFragment: (strings: readonly string[], values: readonly unknown[]) => SqlFragment;

/** A SQL string with bound values; only constructible via the `sql` tag, so text comes from literals. */
export class SqlFragment {
  static {
    makeFragment = (strings, values) => new SqlFragment(strings, values);
  }

  private constructor(
    readonly strings: readonly string[],
    readonly values: readonly unknown[],
  ) {}

  render(dialect: Dialect): Stmt {
    const args: unknown[] = [];
    const walk = (f: SqlFragment): string => {
      let text = f.strings[0] ?? '';
      f.values.forEach((value, i) => {
        if (value instanceof SqlFragment) {
          text += walk(value);
        } else {
          args.push(value);
          text += dialect === 'postgres' ? `$${args.length}` : '?';
        }
        text += f.strings[i + 1] ?? '';
      });
      return text;
    };
    const text = walk(this);
    return { text, args };
  }
}

export function sql(strings: TemplateStringsArray, ...values: unknown[]): SqlFragment {
  return makeFragment(strings, values);
}

sql.join = (fragments: SqlFragment[], sep: ', ' | ' AND ' | ' OR ' = ', '): SqlFragment => {
  if (fragments.length === 0) return makeFragment([''], []);
  return makeFragment(['', ...fragments.slice(1).map(() => sep), ''], fragments);
};

sql.in = (values: unknown[]): SqlFragment => {
  if (values.length === 0) return makeFragment(['(NULL)'], []);
  return makeFragment(['(', ...values.slice(1).map(() => ', '), ')'], values);
};

/** The host refuses ctx.* calls past its per-plugin RPC budget (burst 60, 20/s)
 * before running them, so a refused call can safely be retried after a pause. */
const RATE_LIMITED = /rate limit exceeded/i;
const DEFAULT_RETRY_DELAYS_MS = [100, 250, 500, 1000];

export interface DbOptions {
  retryDelaysMs?: number[];
}

export class Db {
  private constructor(
    private readonly ctxDb: CtxDb,
    readonly dialect: Dialect,
    private readonly retryDelaysMs: number[],
  ) {}

  static async from(ctxDb: CtxDb, options: DbOptions = {}): Promise<Db> {
    const delays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    const dialect = await withRetry(() => ctxDb.engine(), delays);
    return new Db(ctxDb, dialect, delays);
  }

  private retry<T>(call: () => Promise<T>): Promise<T> {
    return withRetry(call, this.retryDelaysMs);
  }

  async all<T>(f: SqlFragment): Promise<T[]> {
    const { text, args } = f.render(this.dialect);
    return this.retry(() => this.ctxDb.query<T>(text, ...args));
  }

  async one<T>(f: SqlFragment): Promise<T | null> {
    return (await this.all<T>(f))[0] ?? null;
  }

  async run(f: SqlFragment): Promise<number> {
    const { text, args } = f.render(this.dialect);
    return (await this.retry(() => this.ctxDb.exec(text, ...args))).changes;
  }

  async tx(fs: SqlFragment[]): Promise<void> {
    if (fs.length > MAX_TX_STATEMENTS) {
      throw new Error(`tx limited to ${MAX_TX_STATEMENTS} statements, got ${fs.length}`);
    }
    if (fs.length === 0) return;
    const ops = fs.map((f) => {
      const { text, args } = f.render(this.dialect);
      return { sql: text, args };
    });
    await this.retry(() => this.ctxDb.tx(ops));
  }

  async migrate(id: string, f: { sqlite: string; postgres: string }): Promise<void> {
    await this.retry(() => this.ctxDb.migrate(id, f[this.dialect]));
  }
}

async function withRetry<T>(call: () => Promise<T>, delaysMs: number[]): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (err) {
      const delay = delaysMs[attempt];
      if (delay === undefined || !RATE_LIMITED.test(String((err as Error)?.message ?? err))) throw err;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
