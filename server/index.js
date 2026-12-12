"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/server/index.ts
var index_exports = {};
__export(index_exports, {
  default: () => index_default
});
module.exports = __toCommonJS(index_exports);
var import_trek_plugin_sdk = require("trek-plugin-sdk");

// src/server/db/migrations.ts
var TYPES = {
  sqlite: { id: "TEXT", big: "INTEGER", int: "INTEGER", bool: "INTEGER", false: "0" },
  postgres: { id: "text", big: "bigint", int: "integer", bool: "boolean", false: "false" }
};
var TABLES = [
  {
    name: "users",
    columns: (t) => [
      `user_id ${t.big} PRIMARY KEY`,
      "username TEXT NOT NULL",
      "display_name TEXT",
      `updated_at ${t.big} NOT NULL`
    ]
  },
  {
    name: "closets",
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `owner_id ${t.big} NOT NULL UNIQUE`,
      `created_at ${t.big} NOT NULL`
    ]
  },
  {
    name: "categories",
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `closet_id ${t.id} NOT NULL`,
      "name TEXT NOT NULL",
      `sort_order ${t.int} NOT NULL`,
      "UNIQUE (closet_id, name)"
    ]
  },
  {
    name: "items",
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `closet_id ${t.id} NOT NULL`,
      `category_id ${t.id}`,
      "name TEXT NOT NULL",
      "manufacturer TEXT",
      "product TEXT",
      `weight_cg ${t.int} NOT NULL DEFAULT 0`,
      `price_cent ${t.int}`,
      "price_currency TEXT",
      "url TEXT",
      "description TEXT",
      `archived ${t.bool} NOT NULL DEFAULT ${t.false}`,
      `created_at ${t.big} NOT NULL`,
      `updated_at ${t.big} NOT NULL`
    ],
    indexes: ["closet_id"]
  },
  {
    name: "lists",
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      `owner_id ${t.big} NOT NULL`,
      "name TEXT NOT NULL",
      "description TEXT",
      `created_at ${t.big} NOT NULL`,
      `updated_at ${t.big} NOT NULL`
    ],
    indexes: ["owner_id"]
  },
  {
    name: "list_entries",
    columns: (t) => [
      `list_id ${t.id} NOT NULL`,
      `item_id ${t.id} NOT NULL`,
      `quantity ${t.int} NOT NULL`,
      `worn_quantity ${t.int} NOT NULL`,
      `added_at ${t.big} NOT NULL`,
      "PRIMARY KEY (list_id, item_id)"
    ],
    indexes: ["item_id"]
  },
  {
    name: "grants",
    columns: (t) => [
      `id ${t.id} PRIMARY KEY`,
      // 'list' | 'closet'
      "resource_type TEXT NOT NULL",
      `resource_id ${t.id} NOT NULL`,
      `grantee_id ${t.big} NOT NULL`,
      `created_at ${t.big} NOT NULL`,
      "UNIQUE (resource_type, resource_id, grantee_id)"
    ],
    indexes: ["grantee_id"]
  },
  {
    name: "share_codes",
    columns: (t) => [
      "code_hash TEXT PRIMARY KEY",
      "resource_type TEXT NOT NULL",
      `resource_id ${t.id} NOT NULL`,
      `created_by ${t.big} NOT NULL`,
      `expires_at ${t.big} NOT NULL`,
      `redeemed_at ${t.big}`
    ]
  },
  {
    name: "assignments",
    columns: (t) => [
      `trip_id ${t.big} NOT NULL`,
      `user_id ${t.big} NOT NULL`,
      `list_id ${t.id} NOT NULL`,
      "PRIMARY KEY (trip_id, user_id)"
    ],
    indexes: ["list_id"]
  },
  {
    name: "packed",
    columns: (t) => [
      `trip_id ${t.big} NOT NULL`,
      `user_id ${t.big} NOT NULL`,
      `item_id ${t.id} NOT NULL`,
      "PRIMARY KEY (trip_id, user_id, item_id)"
    ]
  },
  {
    name: "import_batches",
    columns: (t) => [
      `import_id ${t.id} NOT NULL`,
      `batch_no ${t.int} NOT NULL`,
      `user_id ${t.big} NOT NULL`,
      `created_at ${t.big} NOT NULL`,
      "PRIMARY KEY (import_id, batch_no)"
    ]
  }
];
async function migrate(db) {
  for (const table of TABLES) {
    const create = (dialect) => `CREATE TABLE IF NOT EXISTS ${table.name} (
  ${table.columns(TYPES[dialect]).join(",\n  ")}
)`;
    await db.migrate(`001_${table.name}`, { sqlite: create("sqlite"), postgres: create("postgres") });
    for (const column of table.indexes ?? []) {
      const script = `CREATE INDEX IF NOT EXISTS ${table.name}_${column}_idx ON ${table.name} (${column})`;
      await db.migrate(`001_${table.name}_${column}_idx`, { sqlite: script, postgres: script });
    }
  }
}

// src/server/db/sql.ts
var MAX_TX_STATEMENTS = 100;
var makeFragment;
var SqlFragment = class _SqlFragment {
  constructor(strings, values) {
    this.strings = strings;
    this.values = values;
  }
  strings;
  values;
  static {
    makeFragment = (strings, values) => new _SqlFragment(strings, values);
  }
  render(dialect) {
    const args = [];
    const walk = (f) => {
      let text2 = f.strings[0] ?? "";
      f.values.forEach((value, i) => {
        if (value instanceof _SqlFragment) {
          text2 += walk(value);
        } else {
          args.push(value);
          text2 += dialect === "postgres" ? `$${args.length}` : "?";
        }
        text2 += f.strings[i + 1] ?? "";
      });
      return text2;
    };
    const text = walk(this);
    return { text, args };
  }
};
function sql(strings, ...values) {
  return makeFragment(strings, values);
}
sql.join = (fragments, sep = ", ") => {
  if (fragments.length === 0) return makeFragment([""], []);
  return makeFragment(["", ...fragments.slice(1).map(() => sep), ""], fragments);
};
sql.in = (values) => {
  if (values.length === 0) return makeFragment(["(NULL)"], []);
  return makeFragment(["(", ...values.slice(1).map(() => ", "), ")"], values);
};
var Db = class _Db {
  constructor(ctxDb, dialect) {
    this.ctxDb = ctxDb;
    this.dialect = dialect;
  }
  ctxDb;
  dialect;
  static async from(ctxDb) {
    return new _Db(ctxDb, await ctxDb.engine());
  }
  async all(f) {
    const { text, args } = f.render(this.dialect);
    return this.ctxDb.query(text, ...args);
  }
  async one(f) {
    return (await this.all(f))[0] ?? null;
  }
  async run(f) {
    const { text, args } = f.render(this.dialect);
    return (await this.ctxDb.exec(text, ...args)).changes;
  }
  async tx(fs) {
    if (fs.length > MAX_TX_STATEMENTS) {
      throw new Error(`tx limited to ${MAX_TX_STATEMENTS} statements, got ${fs.length}`);
    }
    if (fs.length === 0) return;
    await this.ctxDb.tx(
      fs.map((f) => {
        const { text, args } = f.render(this.dialect);
        return { sql: text, args };
      })
    );
  }
  async migrate(id, f) {
    await this.ctxDb.migrate(id, f[this.dialect]);
  }
};

// src/server/http/errors.ts
var STATUS = {
  bad_request: 400,
  forbidden: 403,
  not_found: 404,
  conflict: 409
};
var AppError = class extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.name = "AppError";
  }
  code;
};

// src/server/http/ops.ts
var json = (status, payload) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(payload)
});
function toRoutes(ops2, getDb = (ctx) => Db.from(ctx.db), now = Date.now) {
  return ops2.map((op) => ({
    method: "POST",
    path: `/${op.name}`,
    auth: true,
    async handler(req, ctx) {
      try {
        const data = await op.run(req, ctx, await getDb(ctx), now);
        return json(200, { data });
      } catch (err) {
        if (err instanceof AppError) return json(STATUS[err.code], { error: err.code, message: err.message });
        ctx.log.error(`op ${op.name} failed: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
        return json(500, { error: "internal", message: "Internal error" });
      }
    }
  }));
}

// src/server/ops/index.ts
var ops = [];

// src/server/index.ts
var index_default = (0, import_trek_plugin_sdk.definePlugin)({
  routes: toRoutes(ops),
  exports: {},
  async onLoad(ctx) {
    await migrate(await Db.from(ctx.db));
  }
});
module.exports = module.exports.default;
