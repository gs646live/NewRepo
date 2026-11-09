// Admin basics (06-MVP-BUILD-PLAN Phase 1 #11) for support staff listed in app.staff.
// Least privilege: staff see dispute and letter metadata, never report contents — unless the user
// attached a report to a support conversation. Every lookup is written to the audit log.

import { Hono } from 'npm:hono@4.13.17';
import { audit, db } from '../../_shared/db.ts';
import { ApiError, authenticate, body } from '../context.ts';
import { decryptField, encryptField } from '../../_shared/crypto.ts';
import { formatDate, formatInstant } from '../../_shared/dates.ts';
import { queueEmail, notify, responseDueBy } from '../../_shared/notify.ts';
import { ADDRESS_BOOK_CHANGELOG, BUREAU_ADDRESS_BOOK, bureauName } from '../../_shared/bureaus.ts';
import { TEMPLATE_LABELS, TEMPLATE_VERSION } from '../../_shared/templates.ts';
import { CURRENT_VERSIONS, LEGAL_STATUS } from '../../_shared/legal.ts';
import { PARSER_VERSION } from '../../_shared/parser/parse.ts';
import { formatMoney } from '../../_shared/billing.ts';
import { loadUser } from '../../_shared/profile.ts';
import { currentSubscription } from '../../_shared/services/billing.ts';
import { titleCase } from '../../_shared/services/disputes.ts';
import type { Context } from 'npm:hono@4.13.17';

export const admin = new Hono();

interface Staff {
  user_id: string;
  email: string;
  display_name: string;
  role: 'support' | 'admin';
}

async function staff(c: Context): Promise<Staff> {
  const auth = await authenticate(c);
  const [s] = await db()<Staff[]>`select * from app.staff where user_id = ${auth.id}`;
  if (!s) throw new ApiError(403, 'forbidden', 'This area is for support staff.');
  return s;
}

const TZ = 'America/New_York';

admin.get('/admin/me', async (c) => c.json({ staff: await staff(c) }));

admin.get('/admin/support', async (c) => {
  await staff(c);
  const status = c.req.query('status') ?? 'open';
  const sql = db();
  const rows = await sql<Array<Record<string, unknown> & { created_at: Date; last_message_at: Date; first_human_response_at: Date | null }>>`
    select t.id, t.subject, t.topic, t.status, t.is_complaint, t.created_at, t.last_message_at, t.first_human_response_at, u.email,
      (select author_type from app.support_messages m where m.thread_id = t.id order by created_at desc limit 1) as last_author
    from app.support_threads t join app.users u on u.id = t.user_id
    where (${status} = 'all' or t.status = ${status} or (${status} = 'complaints' and t.is_complaint))
    order by t.last_message_at desc limit 200`;
  return c.json({
    threads: rows.map((t) => ({
      ...t,
      created: formatInstant(t.created_at, TZ),
      last: formatInstant(t.last_message_at, TZ),
      first_response_due: t.first_human_response_at ? null : formatDate(responseDueBy(t.created_at)),
      waiting_on_us: t.last_author === 'user',
    })),
  });
});

admin.get('/admin/support/:id', async (c) => {
  const s = await staff(c);
  const sql = db();
  const [t] = await sql<Array<Record<string, string | null> & { user_id: string }>>`select * from app.support_threads where id = ${c.req.param('id')}`;
  if (!t) throw new ApiError(404, 'not_found', 'Thread not found.');
  const msgs = await sql<Array<{ author_type: string; author_name: string | null; body_enc: string; created_at: Date }>>`
    select author_type, author_name, body_enc, created_at from app.support_messages where thread_id = ${t.id} order by created_at`;
  const user = await loadUser(sql, t.user_id);
  const context: Record<string, unknown> = {};
  if (t.dispute_id) {
    const [d] = await sql`select d.recipient_name, d.strategy, d.status, d.current_round, d.mailed_date, d.response_due_date, tl.creditor_name, tl.collector_name
                          from app.disputes d join app.tradelines tl on tl.id = d.tradeline_id where d.id = ${t.dispute_id}`;
    context.dispute = d;
  }
  if (t.letter_id) {
    const [l] = await sql`select template_type, round_number, version, generated_at, exported_at, mailed_confirmed_at from app.letters where id = ${t.letter_id}`;
    context.letter = l;
  }
  if (t.report_id) {
    // The user attached this report to the conversation, so its summary is visible here.
    const [r] = await sql`select bureau, report_date, parser_status, parser_error, source_type from app.reports where id = ${t.report_id}`;
    const items = await sql`select creditor_name, collector_name, item_category, status_text, balance_cents, parser_confidence from app.tradelines where report_id = ${t.report_id} and is_negative`;
    context.report = { ...r, negative_items: items };
  }
  await audit(sql, { actor: 'staff', actorId: s.user_id, userId: t.user_id, action: 'staff.thread_viewed', entity: 'support_thread', entityId: t.id ?? undefined });
  return c.json({
    thread: { id: t.id, subject: t.subject, topic: t.topic, status: t.status, is_complaint: t.is_complaint, user_email: user?.email, user_id: t.user_id },
    messages: await Promise.all(msgs.map(async (m) => ({ author_type: m.author_type, author_name: m.author_name, body: await decryptField(m.body_enc), at: formatInstant(m.created_at, TZ) }))),
    context,
  });
});

admin.post('/admin/support/:id/reply', async (c) => {
  const s = await staff(c);
  const b = await body(c);
  const text = typeof b.body === 'string' ? b.body.trim() : '';
  if (!text) throw new ApiError(400, 'empty', 'Write a reply first.');
  const sql = db();
  const [t] = await sql<Array<{ id: string; user_id: string; subject: string }>>`select id, user_id, subject from app.support_threads where id = ${c.req.param('id')}`;
  if (!t) throw new ApiError(404, 'not_found', 'Thread not found.');
  await sql`insert into app.support_messages (thread_id, author_type, author_name, body_enc) values (${t.id}, 'staff', ${s.display_name}, ${(await encryptField(text))!})`;
  await sql`update app.support_threads set status = 'answered', last_message_at = now(), first_human_response_at = coalesce(first_human_response_at, now()) where id = ${t.id}`;
  const user = await loadUser(sql, t.user_id);
  if (user) {
    await notify(sql, { userId: user.id, kind: 'support_reply', dedupeKey: `support:${t.id}:${Date.now()}`, title: `${s.display_name} from support replied`, body: 'Open Support in the app to read the reply.' });
    if (user.notify_email) await queueEmail(sql, { userId: user.id, to: user.email, kind: 'support_reply', subject: `Reply from ${s.display_name}: ${t.subject}`, text: 'You have a new reply from our support team. Open the app → More → Support to read it.' });
  }
  await audit(sql, { actor: 'staff', actorId: s.user_id, userId: t.user_id, action: 'staff.replied', entity: 'support_thread', entityId: t.id });
  return c.json({ ok: true });
});

admin.post('/admin/support/:id/status', async (c) => {
  const s = await staff(c);
  const b = await body(c);
  const sql = db();
  const status = ['open', 'answered', 'closed'].includes(String(b.status)) ? String(b.status) : null;
  const complaint = typeof b.is_complaint === 'boolean' ? b.is_complaint : null;
  await sql`update app.support_threads set status = coalesce(${status}, status), is_complaint = coalesce(${complaint}::boolean, is_complaint)
            where id = ${c.req.param('id')}`;
  await audit(sql, { actor: 'staff', actorId: s.user_id, action: 'staff.thread_status', entity: 'support_thread', entityId: c.req.param('id'), meta: { status, is_complaint: b.is_complaint } });
  return c.json({ ok: true });
});

admin.get('/admin/users', async (c) => {
  const s = await staff(c);
  const email = (c.req.query('email') ?? '').trim().toLowerCase();
  if (!email) throw new ApiError(400, 'email_required', 'Search by email address.');
  const sql = db();
  const [u] = await sql<Array<{ id: string }>>`select id from app.users where lower(email) = ${email} order by created_at desc limit 1`;
  if (!u) return c.json({ user: null });
  const user = (await loadUser(sql, u.id))!;
  const sub = await currentSubscription(sql, u.id);
  const charges = sub ? await sql<Array<{ id: string; amount_cents: number; charged_at: Date; status: string; period_start: string; period_end: string }>>`
    select id, amount_cents, charged_at, status, period_start, period_end from app.charges where subscription_id = ${sub.id} order by charged_at` : [];
  const disputes = await sql<Array<Record<string, unknown>>>`
    select d.id, d.recipient_name, d.strategy, d.status, d.current_round, d.mailed_date, d.response_due_date, t.creditor_name, t.collector_name, t.bureau
    from app.disputes d join app.tradelines t on t.id = d.tradeline_id where d.user_id = ${u.id} and d.deleted_at is null order by d.created_at`;
  const letters = await sql<Array<Record<string, unknown>>>`
    select id, dispute_id, template_type, round_number, version, generated_at, exported_at, mailed_confirmed_at, superseded_at from app.letters
    where user_id = ${u.id} order by generated_at`;
  const reports = await sql<Array<Record<string, unknown>>>`
    select id, bureau, report_date, parser_status, parser_error, pulled_at, raw_file_deleted_at from app.reports where user_id = ${u.id} order by pulled_at`;
  const threads = await sql<Array<Record<string, unknown>>>`
    select id, subject, topic, status, is_complaint, created_at from app.support_threads where user_id = ${u.id} order by created_at desc`;
  const legal = await sql<Array<Record<string, unknown>>>`
    select doc_type, doc_version, accepted_at, ip_address from app.legal_acceptances where user_id = ${u.id} order by accepted_at`;
  await audit(sql, { actor: 'staff', actorId: s.user_id, userId: u.id, action: 'staff.user_lookup' });
  return c.json({
    user: { id: user.id, email: user.email, created: formatInstant(user.created_at, TZ), account_status: user.account_status, state: user.mailing_state, timezone: user.timezone, deleted_at: user.deleted_at },
    subscription: sub && {
      id: sub.id, status: sub.status, provider: sub.provider, contract_version: sub.contract_version,
      three_day_deadline: formatInstant(sub.three_day_cancel_deadline, user.timezone),
      first_service: sub.first_service_performed_at ? formatInstant(sub.first_service_performed_at, user.timezone) : null,
      first_charge: sub.first_charge_at ? formatInstant(sub.first_charge_at, user.timezone) : null,
      cancelled_at: sub.cancelled_at ? formatInstant(sub.cancelled_at, user.timezone) : null, cancel_reason: sub.cancel_reason,
      guarantee_claim_at: sub.guarantee_claim_at, guarantee_claim_note: sub.guarantee_claim_note, guarantee_outcome: sub.guarantee_outcome,
    },
    charges: charges.map((ch) => ({ ...ch, amount: formatMoney(ch.amount_cents) })),
    disputes: disputes.map((d) => ({ ...d, item: titleCase(String(d.collector_name ?? d.creditor_name)), bureau: bureauName(String(d.bureau)) })),
    letters,
    reports,
    threads,
    legal,
  });
});

admin.post('/admin/users/:id/resend-legal', async (c) => {
  const s = await staff(c);
  const sql = db();
  const user = await loadUser(sql, c.req.param('id'));
  if (!user) throw new ApiError(404, 'not_found', 'User not found.');
  const docs = await sql<Array<{ doc_type: string; signed_pdf_ref_enc: string }>>`
    select distinct on (doc_type) doc_type, signed_pdf_ref_enc from app.legal_acceptances
    where user_id = ${user.id} and doc_type in ('contract', 'disclosure') and signed_pdf_ref_enc is not null order by doc_type, accepted_at desc`;
  if (!docs.length) throw new ApiError(404, 'no_documents', 'This user has no signed documents yet.');
  await queueEmail(sql, {
    userId: user.id, to: user.email, kind: 'legal_resend', subject: 'Copies of your contract and rights disclosure',
    text: 'As requested, here are copies of your signed service contract (with the Notice of Cancellation) and your “Consumer Credit File Rights Under State and Federal Law” disclosure.',
    attachments: docs.map((d) => ({ filename: d.doc_type === 'contract' ? 'service-contract.pdf' : 'consumer-credit-file-rights.pdf', ref: d.signed_pdf_ref_enc, contentType: 'application/pdf' })),
  });
  await audit(sql, { actor: 'staff', actorId: s.user_id, userId: user.id, action: 'staff.legal_resent' });
  return c.json({ ok: true });
});

admin.post('/admin/guarantee/:userId', async (c) => {
  const s = await staff(c);
  const b = await body(c);
  const decision = b.decision === 'approve' ? 'approved_refund' : b.decision === 'deny' ? 'denied_with_explanation' : null;
  if (!decision) throw new ApiError(400, 'invalid_decision', 'Choose approve or deny.');
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 1000) : '';
  if (decision === 'denied_with_explanation' && !note) throw new ApiError(400, 'note_required', 'Explain the decision in plain English.');
  const sql = db();
  const user = await loadUser(sql, c.req.param('userId'));
  const sub = user ? await currentSubscription(sql, user.id) : null;
  if (!user || !sub?.guarantee_claim_at) throw new ApiError(404, 'no_claim', 'No guarantee claim on file.');
  await sql.begin(async (tx) => {
    await tx`update app.subscriptions set guarantee_outcome = ${decision}, guarantee_outcome_note = ${note || null} where id = ${sub.id}`;
    if (decision === 'approved_refund') {
      await tx`update app.charges set status = 'refunded', refunded_at = now(), refund_reason = '90-day guarantee'
               where subscription_id = ${sub.id} and status = 'succeeded'`;
      await tx`update app.subscriptions set status = 'refunded', cancelled_at = coalesce(cancelled_at, now()), next_charge_at = null where id = ${sub.id}`;
      await tx`update app.users set account_status = 'cancelled' where id = ${user.id}`;
    }
    await queueEmail(tx, {
      userId: user.id, to: user.email, kind: 'guarantee_decision',
      subject: decision === 'approved_refund' ? 'Your 90-day guarantee refund is approved' : 'About your 90-day guarantee request',
      text: decision === 'approved_refund'
        ? `Your refund is approved: everything you paid for the subscription is being refunded in full${sub.provider === 'revenuecat' ? ' (Apple purchases are refunded through Apple or directly by us — we will confirm which in a follow-up)' : ''}. Your plan is cancelled, and your letters and history stay available to export for 12 months.${note ? `\n\n${note}` : ''}`
        : `We reviewed your request and couldn’t approve it. Here’s why, in plain English:\n\n${note}\n\nIf you think we got this wrong, reply in the app and a person will take another look.`,
    });
    await audit(tx, { actor: 'staff', actorId: s.user_id, userId: user.id, action: `staff.guarantee_${b.decision}`, entity: 'subscription', entityId: sub.id });
  });
  return c.json({ ok: true });
});

admin.get('/admin/content', async (c) => {
  await staff(c);
  return c.json({
    bureau_addresses: BUREAU_ADDRESS_BOOK,
    address_changelog: ADDRESS_BOOK_CHANGELOG,
    templates: { version: TEMPLATE_VERSION, list: TEMPLATE_LABELS },
    legal: { versions: CURRENT_VERSIONS, status: LEGAL_STATUS },
    parser_version: PARSER_VERSION,
  });
});

admin.get('/admin/outbox', async (c) => {
  await staff(c);
  const rows = await db()`select id, kind, subject, status, attempts, last_error, created_at, sent_at from app.email_outbox order by created_at desc limit 50`;
  return c.json({ emails: rows });
});
