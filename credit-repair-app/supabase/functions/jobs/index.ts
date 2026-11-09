// Scheduled work (pg_cron calls this every 15 minutes with the JOBS_SECRET header):
//   • deadline reminders — 7 days before, on the due date, 5 days after (if nothing recorded)
//   • gentle reminders for letters that are ready to mail, and collector/creditor check-ins
//   • test-mode billing cycles (monthly charges in arrears)
//   • transactional email and push delivery
//   • data purge: parsed data 30 days after account deletion; retained legal records after 2 years
// Every step is idempotent, so a missed or repeated run never double-sends or double-charges.

import { db, type Sql } from '../_shared/db.ts';
import { safeEqual } from '../_shared/crypto.ts';
import { addDays, compareDates, dateInZone, daysBetween, formatMonthDay, type ISODate, todayInZone } from '../_shared/dates.ts';
import { notify, queueEmail, sendPush, sendQueuedEmail } from '../_shared/notify.ts';
import { NON_BUREAU_CHECKIN_DAYS } from '../_shared/deadlines.ts';
import { runTestCharges, type SubscriptionRow } from '../_shared/services/billing.ts';
import { removeObject } from '../_shared/storage.ts';

let scope: string | null = null;

interface Due {
  user_id: string;
  email: string;
  timezone: string;
  notify_email: boolean;
  dispute_id: string;
  recipient_name: string;
  recipient_type: string;
  current_round: number;
  status: string;
  mailed_date: ISODate | null;
  response_due_date: ISODate | null;
  grace_end_date: ISODate | null;
}

async function remind(sql: Sql, d: Pick<Due, 'user_id' | 'email' | 'notify_email' | 'dispute_id'>, kind: string, key: string, title: string, bodyText: string) {
  const created = await notify(sql, { userId: d.user_id, disputeId: d.dispute_id, kind, dedupeKey: key, title, body: bodyText });
  if (created && d.notify_email) {
    await queueEmail(sql, { userId: d.user_id, to: d.email, kind: `reminder_${kind}`, subject: title, text: `${bodyText}\n\nOpen the app to see your timeline. You can change reminder settings in Settings.` });
  }
  return created ? 1 : 0;
}

/** Fires a reminder on its day, or up to 3 days late if a run was missed — never earlier, never twice. */
function onOrJustAfter(today: ISODate, target: ISODate) {
  const diff = daysBetween(target, today);
  return diff >= 0 && diff <= 3;
}

async function reminders(sql: Sql, now: Date) {
  let sent = 0;
  const rows = await sql<Due[]>`
    select d.user_id, u.email, u.timezone, u.notify_email, d.id as dispute_id, d.recipient_name, d.recipient_type, d.current_round, d.status,
           d.mailed_date, d.response_due_date, d.grace_end_date
    from app.disputes d join app.users u on u.id = d.user_id
    where d.deleted_at is null and u.deleted_at is null and d.status in ('awaiting_response', 'mailed')
      and (${scope}::uuid is null or d.user_id = ${scope}::uuid)`;
  for (const d of rows) {
    const today = todayInZone(d.timezone, now);
    const r = d.current_round;
    if (d.recipient_type === 'bureau' && d.response_due_date) {
      const due = d.response_due_date;
      if (onOrJustAfter(today, addDays(due, -7))) {
        sent += await remind(sql, d, 'due_in_7', `due7:${d.dispute_id}:${r}`, `${d.recipient_name}’s response is due in 7 days`, `${d.recipient_name}’s response to your dispute is due ${formatMonthDay(due)}. If their letter arrives, record what it says.`);
      }
      if (onOrJustAfter(today, due)) {
        sent += await remind(sql, d, 'due_today', `due0:${d.dispute_id}:${r}`, `${d.recipient_name}’s response is due today`, `${d.recipient_name}’s response to your dispute is due today. When their letter arrives, record what it says.`);
      }
      if (d.grace_end_date && onOrJustAfter(today, d.grace_end_date)) {
        sent += await remind(sql, d, 'check_outcome', `due5:${d.dispute_id}:${r}`, `Did you hear back from ${d.recipient_name}?`, `Did you hear back from ${d.recipient_name}? Record it so we can draft your next step.`);
      }
    } else if (d.mailed_date && onOrJustAfter(today, addDays(d.mailed_date, NON_BUREAU_CHECKIN_DAYS))) {
      sent += await remind(sql, d, 'collector_checkin', `checkin:${d.dispute_id}:${r}`, `Did you hear back from ${d.recipient_name}?`, `It has been about a month since you mailed your letter to ${d.recipient_name}. If they replied, record it so we can suggest a next step.`);
    }
  }
  // Letters ready to mail for 3+ days: one gentle reminder each. No deadline runs until mailed.
  const ready = await sql<Array<{ letter_id: string; user_id: string; email: string; notify_email: boolean; dispute_id: string; recipient_name: string; generated_at: Date; timezone: string }>>`
    select l.id as letter_id, l.user_id, u.email, u.notify_email, d.id as dispute_id, d.recipient_name, l.generated_at, u.timezone
    from app.letters l join app.disputes d on d.id = l.dispute_id join app.users u on u.id = l.user_id
    where l.mailed_confirmed_at is null and l.superseded_at is null and l.deleted_at is null and d.deleted_at is null and u.deleted_at is null
      and (${scope}::uuid is null or l.user_id = ${scope}::uuid)`;
  for (const l of ready) {
    const age = daysBetween(dateInZone(l.generated_at, l.timezone), todayInZone(l.timezone, now));
    if (age >= 3) {
      sent += await remind(sql, l, 'ready_to_mail', `ready:${l.letter_id}`, `Your letter to ${l.recipient_name} is ready to mail`, `Your letter to ${l.recipient_name} is ready whenever you are. Print it, sign it by hand, and mail it — then tap “Mark as mailed” so we can track the deadline.`);
    }
  }
  return sent;
}

async function billingCycles(sql: Sql, now: Date) {
  const subs = await sql<Array<SubscriptionRow & { timezone: string }>>`
    select s.*, u.timezone from app.subscriptions s join app.users u on u.id = s.user_id
    where s.is_current and s.provider = 'test' and s.cancelled_at is null and s.first_service_performed_at is not null
      and s.status in ('active', 'in_3day_window') and (${scope}::uuid is null or s.user_id = ${scope}::uuid)`;
  let charged = 0;
  for (const s of subs) charged += await runTestCharges(sql, s, s.timezone, now);
  return charged;
}

async function pushes(sql: Sql) {
  const rows = await sql<Array<{ id: string; title: string; body: string; push_token: string; dispute_id: string | null }>>`
    select n.id, n.title, n.body, u.push_token, n.dispute_id from app.notifications n join app.users u on u.id = n.user_id
    where n.push_status is null and u.notify_push and u.push_token is not null and n.created_at > now() - interval '2 days' limit 100`;
  for (const n of rows) {
    const status = await sendPush(n.push_token, n.title, n.body, n.dispute_id ? { dispute_id: n.dispute_id } : {});
    await sql`update app.notifications set push_status = ${status} where id = ${n.id}`;
  }
  await sql`update app.notifications set push_status = 'skipped' where push_status is null and created_at < now() - interval '2 days'`;
  return rows.length;
}

async function purge(sql: Sql, now: Date) {
  let purged = 0;
  // 30 days after deletion: everything read from reports, support messages, notifications, contact details.
  const due = await sql<Array<{ id: string }>>`
    select id from app.users where deleted_at is not null and parsed_data_purged_at is null and deleted_at < ${now}::timestamptz - interval '30 days'
      and (${scope}::uuid is null or id = ${scope}::uuid)`;
  for (const u of due) {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.purge', 'on', true)`;
      const files = await tx<Array<{ file_ref_enc: string | null }>>`select file_ref_enc from app.reports where user_id = ${u.id} and file_ref_enc is not null`;
      for (const f of files) await removeObject(f.file_ref_enc);
      await tx`delete from app.tradelines t where t.user_id = ${u.id} and not exists (select 1 from app.disputes d where d.tradeline_id = t.id)`;
      await tx`update app.tradelines set creditor_address_enc = null, personal_value_enc = null, user_corrected_fields = null where user_id = ${u.id}`;
      await tx`delete from app.reports r where r.user_id = ${u.id} and not exists (select 1 from app.tradelines t where t.report_id = r.id)`;
      await tx`update app.reports set file_ref_enc = null, raw_file_deleted_at = coalesce(raw_file_deleted_at, now()), diff_cache = null where user_id = ${u.id}`;
      await tx`delete from app.support_messages m using app.support_threads t where m.thread_id = t.id and t.user_id = ${u.id}`;
      await tx`delete from app.notifications where user_id = ${u.id}`;
      await tx`update app.users set ssn_last4_enc = null, phone_enc = null, push_token = null, parsed_data_purged_at = now() where id = ${u.id}`;
    });
    purged += 1;
  }
  // 2 years after the relationship ends: the retained legal records go too.
  const expired = await sql<Array<{ id: string }>>`
    select id from app.users where deleted_at is not null and parsed_data_purged_at is not null and deleted_at < ${now}::timestamptz - interval '2 years'
      and (${scope}::uuid is null or id = ${scope}::uuid)`;
  for (const u of expired) {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.purge', 'on', true)`;
      const refs = await tx<Array<{ ref: string | null }>>`
        select pdf_ref_enc as ref from app.letters where user_id = ${u.id}
        union all select signed_pdf_ref_enc from app.legal_acceptances where user_id = ${u.id}
        union all select o.response_document_ref_enc from app.outcomes o join app.disputes d on d.id = o.dispute_id where d.user_id = ${u.id}`;
      for (const r of refs) await removeObject(r.ref);
      await tx`delete from app.outcomes o using app.disputes d where o.dispute_id = d.id and d.user_id = ${u.id}`;
      await tx`delete from app.dispute_events where user_id = ${u.id}`;
      await tx`update app.support_threads set dispute_id = null, letter_id = null, report_id = null, tradeline_id = null where user_id = ${u.id}`;
      await tx`delete from app.letters where user_id = ${u.id}`;
      await tx`delete from app.disputes where user_id = ${u.id}`;
      await tx`delete from app.tradelines where user_id = ${u.id}`;
      await tx`delete from app.reports where user_id = ${u.id}`;
      await tx`delete from app.charges where user_id = ${u.id}`;
      await tx`delete from app.subscriptions where user_id = ${u.id}`;
      await tx`delete from app.legal_acceptances where user_id = ${u.id}`;
      await tx`delete from app.support_threads where user_id = ${u.id}`;
      await tx`delete from app.email_outbox where user_id = ${u.id}`;
      await tx`delete from app.users where id = ${u.id}`;
    });
    purged += 1;
  }
  return purged;
}

Deno.serve(async (req) => {
  const secret = Deno.env.get('JOBS_SECRET');
  if (!secret || !safeEqual(req.headers.get('x-jobs-secret') ?? '', secret)) {
    return new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  }
  const url = new URL(req.url);
  // Tests and local runs may pass ?now=ISO to simulate a later date.
  const nowParam = url.searchParams.get('now');
  const travel = Deno.env.get('ALLOW_JOBS_TIME_TRAVEL') === 'true';
  const now = nowParam && travel ? new Date(nowParam) : new Date();
  // Local test runs can limit a time-travel run to one user so other local data isn't touched.
  scope = travel && /^[0-9a-f-]{36}$/.test(url.searchParams.get('user') ?? '') ? url.searchParams.get('user') : null;
  const sql = db();
  const result = {
    reminders: await reminders(sql, now),
    charges: await billingCycles(sql, now),
    email: await sendQueuedEmail(sql),
    push: await pushes(sql),
    purged: await purge(sql, now),
  };
  console.log(JSON.stringify({ job: 'run', at: now.toISOString(), ...result, email: result.email.sent + result.email.logged }));
  return Response.json(result);
});

export { compareDates };
