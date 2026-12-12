import { definePlugin } from 'trek-plugin-sdk';
import { migrate } from './db/migrations';
import { Db } from './db/sql';
import { toRoutes } from './http/ops';
import { ops } from './ops';
import { bridgeExports } from './trips/bridge';
import { randomBytes } from 'node:crypto';

export default definePlugin({
  routes: toRoutes(ops),
  exports: bridgeExports,
  actions: {
    generateBridgeSecret: () => ({
      ok: true,
      message: `Bridge secret: ${randomBytes(32).toString('base64url')} — paste it into both plugins.`,
    }),
  },
  async onLoad(ctx) {
    await migrate(await Db.from(ctx.db));
  },
});
