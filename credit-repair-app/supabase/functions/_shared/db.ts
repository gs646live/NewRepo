// Direct Postgres connection for the Edge Functions (bypasses the Data API; the `app` schema is
// private). `prepare: false` keeps it compatible with Supabase's transaction pooler.

import postgres from 'npm:postgres@3.4.9';

export type Sql = postgres.Sql<Record<string, never>>;
export type Tx = postgres.TransactionSql<Record<string, never>>;
export type Db = Sql | Tx;

let sql: Sql | null = null;

export function db(): Sql {
  if (!sql) {
    const url = Deno.env.get('SUPABASE_DB_URL');
    if (!url) throw new Error('SUPABASE_DB_URL is not set');
    sql = postgres(url, {
      prepare: false,
      max: 4,
      idle_timeout: 20,
      connect_timeout: 10,
      onnotice: () => {},
      types: {
        // Calendar dates stay ISO strings ("2026-11-09"); no timezone can shift them.
        date: { to: 1082, from: [1082], serialize: (x: string) => x, parse: (x: string) => x },
        numeric: { to: 1700, from: [1700], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
        bigint: { to: 20, from: [20], serialize: (x: number) => String(x), parse: (x: string) => Number(x) },
      },
    }) as unknown as Sql;
  }
  return sql;
}

export async function audit(
  q: Db,
  entry: { actor: 'user' | 'staff' | 'system'; actorId?: string | null; userId?: string | null; action: string; entity?: string; entityId?: string; meta?: Record<string, unknown> },
) {
  await q`
    insert into app.audit_log (actor_type, actor_id, user_id, action, entity, entity_id, meta)
    values (${entry.actor}, ${entry.actorId ?? null}, ${entry.userId ?? null}, ${entry.action},
            ${entry.entity ?? null}, ${entry.entityId ?? null}, ${q.json((entry.meta ?? {}) as never)})`;
}
