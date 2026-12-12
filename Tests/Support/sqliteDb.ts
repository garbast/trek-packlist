import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { PluginContext } from 'trek-plugin-sdk';

type CtxDb = PluginContext['db'];

/** In-memory SQLite behaving like the host's `ctx.db` (booleans come back as 0/1). */
export function sqliteCtxDb(): CtxDb {
  const database = new DatabaseSync(':memory:');
  database.exec('CREATE TABLE _migrations (id TEXT PRIMARY KEY)');

  const bind = (args: unknown[]) => args as SQLInputValue[];
  const query = async <T>(text: string, ...args: unknown[]) =>
    database.prepare(text).all(...bind(args)) as T[];
  const exec = async (text: string, ...args: unknown[]) => {
    if (args.length === 0) {
      database.exec(text);
      return { changes: 0 };
    }
    return { changes: Number(database.prepare(text).run(...bind(args)).changes) };
  };

  return {
    query,
    exec,
    engine: async () => 'sqlite',
    migrate: async (id, script) => {
      const seen = database.prepare('SELECT 1 FROM _migrations WHERE id = ?').get(id);
      if (seen) return { applied: false };
      database.exec('BEGIN');
      try {
        database.exec(script);
        database.prepare('INSERT INTO _migrations (id) VALUES (?)').run(id);
        database.exec('COMMIT');
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
      return { applied: true };
    },
    tx: async (ops) => {
      database.exec('BEGIN');
      try {
        const results = ops.map((op) => {
          const stmt = database.prepare(op.sql);
          const args = bind(op.args ?? []);
          return stmt.columns().length > 0
            ? { rows: stmt.all(...args) as unknown[] }
            : { changes: Number(stmt.run(...args).changes) };
        });
        database.exec('COMMIT');
        return { results };
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
