import { randomBytes } from 'node:crypto';
import pg from 'pg';
import type { PluginContext } from 'trek-plugin-sdk';
import { returnsRows } from './rows';

type CtxDb = PluginContext['db'];

/** Fresh Postgres schema behaving like the host's `ctx.db` (booleans come back as true/false). */
export async function pgCtxDb(url: string): Promise<CtxDb & { close(): Promise<void> }> {
  const schema = `t_${randomBytes(8).toString('hex')}`;
  const client = new pg.Client({ connectionString: url });
  // int8 (count) and numeric (sum over integers) as number, like the host
  pg.types.setTypeParser(20, (value: string) => Number(value));
  pg.types.setTypeParser(1700, (value: string) => Number(value));
  try {
    await client.connect();
    await client.query(`CREATE SCHEMA ${schema}`);
    await client.query(`SET search_path TO ${schema}`);
    await client.query('CREATE TABLE _migrations (id TEXT PRIMARY KEY)');
  } catch (error) {
    await client.end().catch(() => undefined);
    throw error;
  }

  const query = async <T>(text: string, ...args: unknown[]) => (await client.query(text, args)).rows as T[];
  const exec = async (text: string, ...args: unknown[]) => ({
    changes: (await client.query(text, args.length ? args : undefined)).rowCount ?? 0,
  });

  return {
    query,
    exec,
    engine: async () => 'postgres',
    migrate: async (id, script) => {
      await client.query('BEGIN');
      try {
        const inserted = await client.query('INSERT INTO _migrations (id) VALUES ($1) ON CONFLICT DO NOTHING', [id]);
        if (inserted.rowCount === 0) {
          await client.query('ROLLBACK');
          return { applied: false };
        }
        await client.query(script);
        await client.query('COMMIT');
        return { applied: true };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    },
    tx: async (ops) => {
      await client.query('BEGIN');
      try {
        const results: Array<{ changes?: number; rows?: unknown[] }> = [];
        for (const op of ops) {
          const res = await client.query(op.sql, op.args ?? []);
          results.push(returnsRows(op.sql) ? { rows: res.rows } : { changes: res.rowCount ?? 0 });
        }
        await client.query('COMMIT');
        return { results };
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    },
    close: async () => {
      try {
        await client.query(`DROP SCHEMA ${schema} CASCADE`);
      } finally {
        await client.end();
      }
    },
  };
}
