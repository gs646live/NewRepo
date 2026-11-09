import type { Context } from 'npm:hono@4.13.17';
import { db, type Sql } from '../_shared/db.ts';
import { supabaseAdmin } from '../_shared/storage.ts';
import { decryptProfile, loadUser } from '../_shared/profile.ts';
import { ApiError, type Ctx } from '../_shared/services/disputes.ts';
import { todayInZone } from '../_shared/dates.ts';

export { ApiError };

export interface AuthedVars {
  ctx: Ctx;
  sql: Sql;
}

export type AppContext = Context<{ Variables: AuthedVars }>;

export async function authenticate(c: Context): Promise<{ id: string; email: string; provider: 'apple' | 'email' }> {
  const header = c.req.header('Authorization') ?? '';
  const jwt = header.replace(/^Bearer\s+/i, '').trim();
  if (!jwt) throw new ApiError(401, 'unauthorized', 'Please sign in.');
  const { data, error } = await supabaseAdmin().auth.getUser(jwt);
  if (error || !data.user) throw new ApiError(401, 'unauthorized', 'Your session has ended. Please sign in again.');
  const provider = data.user.app_metadata?.provider === 'apple' ? 'apple' : 'email';
  return { id: data.user.id, email: data.user.email ?? '', provider };
}

/** Resolves the signed-in user, creating their app.users row on first contact. */
export async function loadCtx(c: Context): Promise<Ctx> {
  const auth = await authenticate(c);
  const sql = db();
  await sql`insert into app.users (id, email, auth_provider) values (${auth.id}, ${auth.email}, ${auth.provider})
            on conflict (id) do nothing`;
  const user = await loadUser(sql, auth.id);
  if (!user || user.deleted_at) throw new ApiError(403, 'account_deleted', 'This account was deleted.');
  const now = new Date();
  return { user, profile: await decryptProfile(user), today: todayInZone(user.timezone, now), now };
}

export async function body<T = Record<string, unknown>>(c: Context): Promise<T> {
  try {
    return (await c.req.json()) as T;
  } catch {
    return {} as T;
  }
}

export function clientInfo(c: Context) {
  return {
    ip: (c.req.header('x-forwarded-for') ?? '').split(',')[0].trim() || c.req.header('x-real-ip') || null,
    userAgent: (c.req.header('user-agent') ?? '').slice(0, 200) || null,
    device: (c.req.header('x-device') ?? '').slice(0, 120) || null,
  };
}

export function publicBaseUrl(c: Context): string {
  const configured = Deno.env.get('PUBLIC_FUNCTIONS_URL');
  if (configured) return configured.replace(/\/$/, '');
  const fwdHost = c.req.header('x-forwarded-host');
  const proto = c.req.header('x-forwarded-proto') ?? 'http';
  const url = new URL(c.req.url);
  return `${proto}://${fwdHost ?? url.host}/functions/v1`;
}
