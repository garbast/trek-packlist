import { afterEach, describe, expect, it } from 'vitest';
import { Db, sql } from '../../../src/server/db/sql';
import { engines, makeHarness } from '../../Support/harness';
import { sqliteCtxDb } from '../../Support/sqliteDb';

describe('sql tag', () => {
  it('renders ? placeholders on sqlite', () => {
    expect(sql`a = ${1} AND b = ${'x'}`.render('sqlite')).toEqual({ text: 'a = ? AND b = ?', args: [1, 'x'] });
  });

  it('renders $n placeholders on postgres', () => {
    expect(sql`a = ${1} AND b = ${'x'}`.render('postgres')).toEqual({
      text: 'a = $1 AND b = $2',
      args: [1, 'x'],
    });
  });

  it('numbers nested fragments in order on postgres', () => {
    expect(sql`x ${sql`= ${1}`} y ${2}`.render('postgres')).toEqual({ text: 'x = $1 y $2', args: [1, 2] });
  });

  it('expands sql.in', () => {
    expect(sql`id IN ${sql.in([1, 2])}`.render('sqlite')).toEqual({ text: 'id IN (?, ?)', args: [1, 2] });
    expect(sql`id IN ${sql.in([])}`.render('sqlite')).toEqual({ text: 'id IN (NULL)', args: [] });
  });

  it('joins fragments', () => {
    const f = sql.join([sql`a = ${1}`, sql`b = ${2}`], ' AND ');
    expect(f.render('postgres')).toEqual({ text: 'a = $1 AND b = $2', args: [1, 2] });
  });

  it('tx rejects more than 100 statements', async () => {
    const db = await Db.from(sqliteCtxDb());
    await expect(db.tx(Array.from({ length: 101 }, () => sql`SELECT 1`))).rejects.toThrow(/100/);
  });
});

describe.each(engines())('$name engine', ({ name, make }) => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    await Promise.all(closers.splice(0).map((close) => close()));
  });

  const make2 = async () => {
    const ctxDb = await make();
    if ('close' in ctxDb) closers.push((ctxDb as { close(): Promise<void> }).close);
    return ctxDb;
  };

  it('round-trips a row through all/one/run/tx', async () => {
    const ctxDb = await make();
    if ('close' in ctxDb) closers.push((ctxDb as { close(): Promise<void> }).close);
    const db = await Db.from(ctxDb);
    await db.migrate('t1', {
      sqlite: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
      postgres: 'CREATE TABLE t (id TEXT PRIMARY KEY, n BIGINT NOT NULL)',
    });
    await db.migrate('t1', { sqlite: 'BROKEN', postgres: 'BROKEN' });

    expect(await db.run(sql`INSERT INTO t (id, n) VALUES (${'a'}, ${1})`)).toBe(1);
    await db.tx([sql`INSERT INTO t (id, n) VALUES (${'b'}, ${2})`, sql`UPDATE t SET n = n + 1 WHERE id = ${'a'}`]);

    expect(await db.one<{ n: number }>(sql`SELECT n FROM t WHERE id = ${'a'}`)).toEqual({ n: 2 });
    expect(await db.one(sql`SELECT n FROM t WHERE id = ${'zzz'}`)).toBeNull();
    expect(await db.all<{ id: string }>(sql`SELECT id FROM t WHERE id IN ${sql.in(['a', 'b'])} ORDER BY id`)).toEqual([
      { id: 'a' },
      { id: 'b' },
    ]);

    await expect(
      db.tx([sql`DELETE FROM t WHERE id = ${'a'}`, sql`INSERT INTO t (id, n) VALUES (${'b'}, ${9})`]),
    ).rejects.toThrow();
    expect(await db.one(sql`SELECT n FROM t WHERE id = ${'a'}`)).not.toBeNull();
  });

  it('run returns the deleted row count', async () => {
    const db = await Db.from(await make2());
    await db.migrate('t2', {
      sqlite: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
      postgres: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
    });
    await db.run(sql`INSERT INTO t (id, n) VALUES (${'a'}, ${1})`);
    await db.run(sql`INSERT INTO t (id, n) VALUES (${'b'}, ${2})`);
    expect(await db.run(sql`DELETE FROM t`)).toBe(2);
  });

  it('returns sum() as a number', async () => {
    const db = await Db.from(await make2());
    await db.migrate('t3', {
      sqlite: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
      postgres: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
    });
    await db.run(sql`INSERT INTO t (id, n) VALUES (${'a'}, ${1})`);
    await db.run(sql`INSERT INTO t (id, n) VALUES (${'b'}, ${2})`);
    expect(await db.one(sql`SELECT sum(n) AS s, count(*) AS c FROM t`)).toEqual({ s: 3, c: 2 });
  });

  it('returns rows for INSERT ... RETURNING via all', async () => {
    const db = await Db.from(await make2());
    await db.migrate('t4', {
      sqlite: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
      postgres: 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER NOT NULL)',
    });
    expect(await db.all(sql`INSERT INTO t (id, n) VALUES (${'a'}, ${1}) RETURNING id`)).toEqual([{ id: 'a' }]);
    await db.tx([sql`INSERT INTO t (id, n) VALUES (${'b'}, ${2}) RETURNING id`]);
  });

  it('builds a harness and closes it', async () => {
    const h = await makeHarness({ engine: name });
    expect(h.db.dialect).toBe(name);
    await h.close();
  });
});

describe('Db rate-limit retry', () => {
  const rateLimited = () => new Error('HOST_ERROR: rate limit exceeded — slow down ctx.* calls');
  const fakeDb = (failures: number, error: () => Error = rateLimited) => {
    let calls = 0;
    const db = {
      engine: async () => 'sqlite' as const,
      query: async () => {
        calls++;
        if (calls <= failures) throw error();
        return [{ ok: 1 }];
      },
      exec: async () => ({ changes: 1 }),
      migrate: async () => ({ applied: true }),
      tx: async () => ({ results: [] }),
    };
    return { db, calls: () => calls };
  };

  it('retries a rate-limited call and then succeeds', async () => {
    const f = fakeDb(2);
    const db = await Db.from(f.db as never, { retryDelaysMs: [0, 0, 0] });
    expect(await db.all(sql`SELECT 1`)).toEqual([{ ok: 1 }]);
    expect(f.calls()).toBe(3);
  });

  it('gives up after the configured retries', async () => {
    const f = fakeDb(10);
    const db = await Db.from(f.db as never, { retryDelaysMs: [0, 0] });
    await expect(db.all(sql`SELECT 1`)).rejects.toThrow(/rate limit exceeded/);
    expect(f.calls()).toBe(3);
  });

  it('does not retry other errors', async () => {
    const f = fakeDb(1, () => new Error('SQLITE_CONSTRAINT'));
    const db = await Db.from(f.db as never, { retryDelaysMs: [0, 0] });
    await expect(db.all(sql`SELECT 1`)).rejects.toThrow(/SQLITE_CONSTRAINT/);
    expect(f.calls()).toBe(1);
  });
});
