// The app's API: one Supabase Edge Function with internal routing (Hono). Every product rule is
// enforced here and in the database — never only in the app's UI.

import { Hono } from 'npm:hono@4.13.17';
import { cors } from 'npm:hono@4.13.17/cors';
import { ApiError } from './context.ts';
import { account } from './routes/account.ts';
import { reports } from './routes/reports.ts';
import { letters } from './routes/letters.ts';
import { billing } from './routes/billing.ts';
import { support } from './routes/support.ts';
import { files } from './routes/files.ts';
import { admin } from './routes/admin.ts';

const app = new Hono().basePath('/api');

app.use(
  '*',
  cors({
    origin: (origin) => origin ?? '*',
    allowHeaders: ['Authorization', 'Content-Type', 'apikey', 'x-client-info', 'x-device'],
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    exposeHeaders: ['Content-Disposition'],
    maxAge: 600,
  }),
);

// Request log: method, path and status only. Never bodies, never PII, never download tokens.
app.use('*', async (c, next) => {
  const started = Date.now();
  await next();
  const path = c.req.path.replace(/\/files\/[^/]+/, '/files/[token]');
  console.log(JSON.stringify({ method: c.req.method, path, status: c.res.status, ms: Date.now() - started }));
});

app.get('/health', (c) => c.json({ ok: true }));
app.route('/', account);
app.route('/', reports);
app.route('/', letters);
app.route('/', billing);
app.route('/', support);
app.route('/', files);
app.route('/', admin);

app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found.' } }, 404));

app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, err.status as never);
  }
  const e = err as { message?: string; code?: string; constraint_name?: string };
  if (e?.code === '23514' || /Rule (S2|L1)/.test(e?.message ?? '')) {
    console.error(JSON.stringify({ level: 'rule_violation', message: String(e.message).slice(0, 200) }));
    return c.json({ error: { code: 'rule_violation', message: 'That action isn’t allowed. If you think this is a mistake, message support.' } }, 409);
  }
  console.error(JSON.stringify({ level: 'error', path: c.req.path.replace(/\/files\/[^/]+/, '/files/[token]'), message: String(e?.message ?? err).slice(0, 300) }));
  return c.json({ error: { code: 'server_error', message: 'Something went wrong on our side. Please try again — if it keeps happening, message support.' } }, 500);
});

Deno.serve(app.fetch);
