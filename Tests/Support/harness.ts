import { createMockHost, type MockHost, type MockHostOptions } from 'trek-plugin-sdk/testing';
import type { PluginContext } from 'trek-plugin-sdk';
import { migrate } from '../../src/server/db/migrations';
import { Db, type Dialect } from '../../src/server/db/sql';
import { pgCtxDb } from './pgDb';
import { sqliteCtxDb } from './sqliteDb';

type CtxDb = PluginContext['db'];

export function engines(): Array<{ name: Dialect; make(): Promise<CtxDb> }> {
  const list: Array<{ name: Dialect; make(): Promise<CtxDb> }> = [
    { name: 'sqlite', make: async () => sqliteCtxDb() },
  ];
  const url = process.env.PG_URL;
  if (url) list.push({ name: 'postgres', make: () => pgCtxDb(url) });
  return list;
}

export async function makeHarness(
  opts: MockHostOptions & { engine?: Dialect } = {},
): Promise<{ ctx: PluginContext; db: Db; host: MockHost; close(): Promise<void> }> {
  const { engine = 'sqlite', ...hostOpts } = opts;
  const host = createMockHost(hostOpts);
  const found = engines().find((e) => e.name === engine);
  if (!found) throw new Error(`engine "${engine}" is not available (set PG_URL for postgres)`);
  const ctxDb = await found.make();
  const ctx: PluginContext = { ...host.ctx, db: ctxDb };
  const db = await Db.from(ctxDb);
  await migrate(db);
  const close = async () => {
    if ('close' in ctxDb) await (ctxDb as { close(): Promise<void> }).close();
  };
  return { ctx, db, host, close };
}
