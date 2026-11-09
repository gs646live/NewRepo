// Screen 9 — Support: a real person, in-app. The user can attach a dispute, letter, or report so
// support sees that reference only — never the full report by default.

import { Hono } from 'npm:hono@4.13.17';
import { db } from '../../_shared/db.ts';
import { ApiError, body, loadCtx } from '../context.ts';
import { decryptField, encryptField } from '../../_shared/crypto.ts';
import { formatInstant } from '../../_shared/dates.ts';
import { responseDueBy, supportHours, queueEmail } from '../../_shared/notify.ts';
import { HELP_ARTICLES } from '../../_shared/help.ts';

export const support = new Hono();

const TOPICS = ['general', 'dispute', 'billing', 'cancellation', 'identity_theft', 'court_notice', 'complex_item', 'parsing', 'guarantee'];

support.get('/support', async (c) => {
  const ctx = await loadCtx(c);
  const threads = await db()<Array<{ id: string; subject: string; topic: string; status: string; last_message_at: Date; unread: number }>>`
    select t.id, t.subject, t.topic, t.status, t.last_message_at,
      (select count(*)::int from app.support_messages m where m.thread_id = t.id and m.author_type <> 'user' and m.read_at is null) as unread
    from app.support_threads t where t.user_id = ${ctx.user.id} order by t.last_message_at desc`;
  return c.json({
    hours: supportHours(ctx.user.timezone),
    threads: threads.map((t) => ({ ...t, last_message_label: formatInstant(t.last_message_at, ctx.user.timezone) })),
    articles: HELP_ARTICLES.map(({ slug, title, summary, urgent }) => ({ slug, title, summary, urgent: !!urgent })),
    urgent_topics: [
      { topic: 'court_notice', label: 'A collector is suing me / I got a court notice', article: 'court-notice' },
      { topic: 'identity_theft', label: 'I think someone used my identity', article: 'identity-theft' },
    ],
  });
});

support.post('/support/threads', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const sql = db();
  const topic = TOPICS.includes(String(b.topic)) ? String(b.topic) : 'general';
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (!text) throw new ApiError(400, 'empty', 'Write a short message so we know how to help.');
  if (text.length > 4000) throw new ApiError(400, 'too_long', 'Please keep messages under 4,000 characters.');
  const refs: Record<string, string | null> = { dispute_id: null, letter_id: null, report_id: null, tradeline_id: null };
  const owns = async (key: string, id: string): Promise<boolean> => {
    const uid = ctx.user.id;
    if (key === 'dispute_id') return (await sql`select 1 from app.disputes where id = ${id} and user_id = ${uid}`).length > 0;
    if (key === 'letter_id') return (await sql`select 1 from app.letters where id = ${id} and user_id = ${uid}`).length > 0;
    if (key === 'report_id') return (await sql`select 1 from app.reports where id = ${id} and user_id = ${uid}`).length > 0;
    return (await sql`select 1 from app.tradelines where id = ${id} and user_id = ${uid}`).length > 0;
  };
  for (const key of Object.keys(refs)) {
    const v = b[key];
    if (typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)) {
      if (!(await owns(key, v))) throw new ApiError(404, 'not_found', 'The attached item could not be found.');
      refs[key] = v;
    }
  }
  const subject = typeof b.subject === 'string' && b.subject.trim() ? b.subject.trim().slice(0, 120) : text.slice(0, 80);
  const thread = await sql.begin(async (tx) => {
    const [t] = await tx<Array<{ id: string }>>`
      insert into app.support_threads (user_id, subject, topic, dispute_id, letter_id, report_id, tradeline_id)
      values (${ctx.user.id}, ${subject}, ${topic}, ${refs.dispute_id}, ${refs.letter_id}, ${refs.report_id}, ${refs.tradeline_id}) returning id`;
    await tx`insert into app.support_messages (thread_id, author_type, body_enc) values (${t.id}, 'user', ${(await encryptField(text))!})`;
    if (topic === 'court_notice') {
      await tx`insert into app.support_messages (thread_id, author_type, body_enc) values (${t.id}, 'system',
               ${(await encryptField('If you were served with court papers, respond to the court by the deadline on them — that matters more than anything in this app. A consumer attorney or legal aid office can help. We are not lawyers and we don’t draft court documents. A person here will reply soon.'))!})`;
    }
    const inbox = Deno.env.get('SUPPORT_INBOX');
    if (inbox) {
      await queueEmail(tx, { userId: null, to: inbox, kind: 'support_new_thread', subject: `New support message (${topic})`, text: `A new in-app support conversation is waiting. Reply in the admin console. First response due by end of ${responseDueBy(new Date())}.` });
    }
    return t;
  });
  return c.json({ id: thread.id });
});

support.get('/support/threads/:id', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const [t] = await sql<Array<{ id: string; subject: string; topic: string; status: string; dispute_id: string | null; letter_id: string | null; report_id: string | null }>>`select * from app.support_threads where id = ${c.req.param('id')} and user_id = ${ctx.user.id}`;
  if (!t) throw new ApiError(404, 'not_found', 'Conversation not found.');
  const msgs = await sql<Array<{ id: string; author_type: string; author_name: string | null; body_enc: string; created_at: Date }>>`
    select id, author_type, author_name, body_enc, created_at from app.support_messages where thread_id = ${t.id} order by created_at`;
  await sql`update app.support_messages set read_at = now() where thread_id = ${t.id} and author_type <> 'user' and read_at is null`;
  return c.json({
    thread: { id: t.id, subject: t.subject, topic: t.topic, status: t.status, attached: { dispute_id: t.dispute_id, letter_id: t.letter_id, report_id: t.report_id } },
    messages: await Promise.all(msgs.map(async (m) => ({
      id: m.id,
      author_type: m.author_type,
      author_name: m.author_type === 'staff' ? m.author_name : m.author_type === 'system' ? 'Automatic message' : 'You',
      body: await decryptField(m.body_enc),
      at: formatInstant(m.created_at, ctx.user.timezone),
    }))),
    hours: supportHours(ctx.user.timezone),
  });
});

support.post('/support/threads/:id/messages', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const sql = db();
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (!text) throw new ApiError(400, 'empty', 'Write a message first.');
  if (text.length > 4000) throw new ApiError(400, 'too_long', 'Please keep messages under 4,000 characters.');
  const [t] = await sql<Array<{ id: string }>>`select id from app.support_threads where id = ${c.req.param('id')} and user_id = ${ctx.user.id}`;
  if (!t) throw new ApiError(404, 'not_found', 'Conversation not found.');
  await sql`insert into app.support_messages (thread_id, author_type, body_enc) values (${t.id}, 'user', ${(await encryptField(text))!})`;
  await sql`update app.support_threads set status = 'open', last_message_at = now() where id = ${t.id}`;
  return c.json({ ok: true });
});
