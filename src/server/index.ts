import { definePlugin } from 'trek-plugin-sdk';
import { migrate } from './db/migrations';
import { Db } from './db/sql';

export default definePlugin({
  routes: [],
  exports: {},
  async onLoad(ctx) {
    await migrate(await Db.from(ctx.db));
  },
});
