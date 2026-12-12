import { definePlugin } from 'trek-plugin-sdk';
import { migrate } from './db/migrations';
import { Db } from './db/sql';
import { toRoutes } from './http/ops';
import { ops } from './ops';

export default definePlugin({
  routes: toRoutes(ops),
  exports: {},
  async onLoad(ctx) {
    await migrate(await Db.from(ctx.db));
  },
});
