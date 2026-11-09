// Transactional email (outbox + Postmark), Expo push, in-app notifications, support hours.

import type { Db } from './db.ts';
import { encryptField, decryptField } from './crypto.ts';
import { getObject } from './storage.ts';
import { addDays, dateInZone, dayOfWeek, type ISODate, zonedTimeToUtc } from './dates.ts';
import { isBusinessDay } from './holidays.ts';

export interface Attachment {
  filename: string;
  ref: string;
  contentType: string;
}

export async function queueEmail(
  q: Db,
  m: { userId: string | null; to: string; kind: string; subject: string; text: string; attachments?: Attachment[] },
) {
  await q`
    insert into app.email_outbox (user_id, to_email_enc, kind, subject, body_text_enc, attachments)
    values (${m.userId}, ${await encryptField(m.to)}, ${m.kind}, ${m.subject}, ${await encryptField(m.text)},
            ${q.json((m.attachments ?? []) as never)})`;
}

function b64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Sends queued email through Postmark when POSTMARK_SERVER_TOKEN is set; otherwise marks it "logged". */
export async function sendQueuedEmail(q: Db, limit = 25): Promise<{ sent: number; logged: number; failed: number }> {
  const token = Deno.env.get('POSTMARK_SERVER_TOKEN');
  const from = Deno.env.get('EMAIL_FROM') ?? 'support@example.com';
  const rows = await q<Array<{ id: string; to_email_enc: string; subject: string; body_text_enc: string; attachments: Attachment[]; attempts: number }>>`
    select id, to_email_enc, subject, body_text_enc, attachments, attempts
    from app.email_outbox where status = 'queued' and attempts < 5 order by created_at limit ${limit}`;
  const result = { sent: 0, logged: 0, failed: 0 };
  for (const row of rows) {
    if (!token) {
      await q`update app.email_outbox set status = 'logged', sent_at = now() where id = ${row.id}`;
      result.logged += 1;
      continue;
    }
    try {
      const attachments = [];
      for (const a of row.attachments ?? []) {
        attachments.push({ Name: a.filename, Content: b64(await getObject(a.ref)), ContentType: a.contentType });
      }
      const res = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Postmark-Server-Token': token },
        body: JSON.stringify({
          From: from,
          To: await decryptField(row.to_email_enc),
          Subject: row.subject,
          TextBody: await decryptField(row.body_text_enc),
          Attachments: attachments,
          MessageStream: 'outbound',
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`Postmark ${res.status}: ${body?.Message ?? 'error'}`);
      await q`update app.email_outbox set status = 'sent', sent_at = now(), provider_message_id = ${body.MessageID ?? null}
              where id = ${row.id}`;
      result.sent += 1;
    } catch (err) {
      await q`update app.email_outbox set attempts = attempts + 1, last_error = ${String((err as Error).message).slice(0, 300)},
              status = case when attempts + 1 >= 5 then 'failed' else 'queued' end where id = ${row.id}`;
      result.failed += 1;
    }
  }
  return result;
}

/** Expo push (works with the Expo push token the app registers). Factual copy only — no urgency. */
export async function sendPush(token: string, title: string, body: string, data: Record<string, unknown> = {}) {
  try {
    const res = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ to: token, title, body, data, sound: 'default' }),
    });
    return res.ok ? 'sent' : `failed_${res.status}`;
  } catch {
    return 'failed';
  }
}

export async function notify(
  q: Db,
  n: { userId: string; disputeId?: string | null; kind: string; dedupeKey: string; title: string; body: string },
): Promise<boolean> {
  const rows = await q`
    insert into app.notifications (user_id, dispute_id, kind, dedupe_key, title, body)
    values (${n.userId}, ${n.disputeId ?? null}, ${n.kind}, ${n.dedupeKey}, ${n.title}, ${n.body})
    on conflict (dedupe_key) do nothing returning id`;
  return rows.length > 0;
}

// ------------------------------------------------------------------------------------------------
// Support hours (Screen 9): stated honestly, shown in the user's own timezone.
// ------------------------------------------------------------------------------------------------
interface Hours {
  tz: string;
  days: number[];
  start: string;
  end: string;
}

function hours(): Hours {
  try {
    return { tz: 'America/New_York', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00', ...JSON.parse(Deno.env.get('SUPPORT_HOURS') ?? '{}') };
  } catch {
    return { tz: 'America/New_York', days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' };
  }
}

function timeLabel(instant: Date, tz: string) {
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(instant);
}

export function supportHours(userTz: string, now = new Date()) {
  const h = hours();
  const names = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  let ref = dateInZone(now, h.tz);
  while (!h.days.includes(dayOfWeek(ref))) ref = addDays(ref, 1);
  const [sh, sm] = h.start.split(':').map(Number);
  const [eh, em] = h.end.split(':').map(Number);
  const start = zonedTimeToUtc(ref, h.tz, sh, sm);
  const end = zonedTimeToUtc(ref, h.tz, eh, em);
  const days = h.days.length === 5 && h.days.join() === '1,2,3,4,5'
    ? 'Monday to Friday'
    : h.days.map((d) => names[d]).join(', ');
  const tzName = new Intl.DateTimeFormat('en-US', { timeZone: userTz, timeZoneName: 'long' })
    .formatToParts(start).find((p) => p.type === 'timeZoneName')?.value ?? userTz;
  return {
    label: `${days}, ${timeLabel(start, userTz)} – ${timeLabel(end, userTz)} (${tzName})`,
    responseTarget: 'A person aims to reply within 1 business day.',
    holidays: 'Closed on federal holidays.',
  };
}

/** First-response target: end of the next business day after the message (federal holidays excluded). */
export function responseDueBy(createdAt: Date): ISODate {
  const h = hours();
  let d = addDays(dateInZone(createdAt, h.tz), 1);
  while (!isBusinessDay(d) || dayOfWeek(d) === 6) d = addDays(d, 1);
  return d;
}
