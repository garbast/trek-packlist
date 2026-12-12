import type { PluginRequest } from 'trek-plugin-sdk';
import { sql, type Db } from './db/sql';
import { AppError } from './http/errors';

export interface Actor {
  userId: number;
  username: string;
  currency: string;
}

export function actorFrom(req: PluginRequest, body: { currency?: string }): Actor {
  if (!req.user) throw new AppError('forbidden', 'Authentication required');
  const currency = typeof body.currency === 'string' && /^[A-Z]{3}$/.test(body.currency) ? body.currency : 'EUR';
  return { userId: req.user.id, username: req.user.username, currency };
}

export async function rememberUser(
  db: Db,
  user: { id: number; username: string; display_name?: string | null },
  now: number = Date.now(),
): Promise<void> {
  await db.run(sql`
    INSERT INTO users (user_id, username, display_name, updated_at)
    VALUES (${user.id}, ${user.username}, ${user.display_name ?? null}, ${now})
    ON CONFLICT (user_id) DO UPDATE SET
      username = excluded.username,
      display_name = coalesce(excluded.display_name, users.display_name),
      updated_at = excluded.updated_at`);
}

export async function displayNames(db: Db, ids: number[]): Promise<Map<number, string>> {
  const unique = [...new Set(ids)];
  const names = new Map<number, string>();
  if (unique.length > 0) {
    const rows = await db.all<{ user_id: number | string; username: string; display_name: string | null }>(
      sql`SELECT user_id, username, display_name FROM users WHERE user_id IN ${sql.in(unique)}`,
    );
    for (const r of rows) names.set(Number(r.user_id), r.display_name ?? r.username);
  }
  return new Map(ids.map((id) => [id, names.get(id) ?? `#${id}`]));
}
