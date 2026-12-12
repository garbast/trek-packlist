import { definePlugin } from 'trek-plugin-sdk';
import { migrate } from './db/migrations';
import { Db } from './db/sql';
import { toRoutes } from './http/ops';
import { ops } from './ops';
import { bridgeExports } from './trips/bridge';
import { randomBytes } from 'node:crypto';
import { deleteUserData, exportUserData, onTripDeleted } from './lifecycle';

export default definePlugin({
  routes: toRoutes(ops),
  exports: bridgeExports,
  actions: {
    generateBridgeSecret: () => ({
      ok: true,
      message: `Bridge secret: ${randomBytes(32).toString('base64url')} — paste it into both plugins.`,
    }),
  },
  async deleteUserData({ userId }, ctx) {
    await deleteUserData(await Db.from(ctx.db), userId);
  },
  exportUserData: async ({ userId }, ctx) => exportUserData(await Db.from(ctx.db), userId),
  events: [
    {
      on: 'trip:deleted',
      handler: async ({ tripId }, ctx) => onTripDeleted(await Db.from(ctx.db), tripId),
    },
  ],
  async onLoad(ctx) {
    await migrate(await Db.from(ctx.db));
  },
});
