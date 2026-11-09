// Screens 5–7: Letter Studio, Dispute Tracker, Progress — and the exports.

import { Hono } from 'npm:hono@4.13.17';
import { db } from '../../_shared/db.ts';
import { ApiError, body, loadCtx, publicBaseUrl } from '../context.ts';
import { signDownloadToken } from '../../_shared/crypto.ts';
import { compareDates, formatDate, type ISODate } from '../../_shared/dates.ts';
import { mailingChecklist } from '../../_shared/templates.ts';
import { putObject } from '../../_shared/storage.ts';
import {
  addNote,
  addTracking,
  closeDispute,
  confirmNoResponse,
  currentLetter,
  type DisputeRow,
  disputeView,
  followUpWithBureaus,
  generateLetter,
  getDispute,
  IN_DISPUTE_STATUSES,
  type LetterRow,
  lettersOverview,
  letterView,
  markMailed,
  recordOutcome,
  shortItem,
  startNextRound,
  updateLetterInputs,
} from '../../_shared/services/disputes.ts';
import { bureauName } from '../../_shared/bureaus.ts';
import type { OutcomeType } from '../../_shared/deadlines.ts';
import { userEntitlements } from '../../_shared/services/billing.ts';

export const letters = new Hono();

async function ownLetter(userId: string, id: string): Promise<LetterRow> {
  const [l] = await db()<LetterRow[]>`select * from app.letters where id = ${id} and user_id = ${userId} and deleted_at is null`;
  if (!l) throw new ApiError(404, 'not_found', 'That letter could not be found.');
  return l;
}

// ------------------------------------------------------------------------------------------------
// Letter Studio
// ------------------------------------------------------------------------------------------------
letters.get('/letters', async (c) => {
  const ctx = await loadCtx(c);
  const list = await lettersOverview(db(), ctx);
  const ready = list.filter((l) => l.state === 'ready_to_mail');
  return c.json({
    letters: list,
    counts: {
      ready_to_mail: ready.length,
      needs_details: list.filter((l) => l.state === 'needs_details').length,
      mailed: list.filter((l) => l.state === 'mailed').length,
    },
    bundle_available: ready.length > 0,
    checklist: mailingChecklist(ready.map((l) => l.template_type)),
  });
});

letters.get('/letters/:id', async (c) => {
  const ctx = await loadCtx(c);
  const l = await ownLetter(ctx.user.id, c.req.param('id'));
  const view = await letterView(db(), ctx, l);
  const current = await currentLetter(db(), l.dispute_id, l.round_number);
  return c.json({ letter: view, is_current: current?.id === l.id, current_id: current?.id ?? null });
});

/** Opens the latest letter for a dispute (or tells the app which details are still missing). */
letters.get('/disputes/:id/letter', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const d = await getDispute(sql, ctx.user.id, c.req.param('id'));
  const round = d.status === 'round2_available' ? d.current_round + 1 : d.current_round;
  const l = (await currentLetter(sql, d.id, round)) ?? (await currentLetter(sql, d.id, d.current_round));
  if (l) return c.json({ letter_id: l.id, missing: [] });
  const r = await generateLetter(sql, ctx, d.id, d.current_round);
  return c.json(r.ok ? { letter_id: r.letterId, missing: [] } : { letter_id: null, missing: r.missing, dispute_id: d.id });
});

/** Bounded edits: reason text, template choices, recipient address → a new letter version (L1). */
letters.patch('/disputes/:id/letter', async (c) => {
  const ctx = await loadCtx(c);
  const input = await body(c);
  const result = await db().begin((tx) => updateLetterInputs(tx as never, ctx, c.req.param('id'), input));
  return c.json(result);
});

async function letterPdfRef(ctx: Awaited<ReturnType<typeof loadCtx>>, l: LetterRow): Promise<string> {
  if (l.pdf_ref_enc) return l.pdf_ref_enc;
  const { letterPdf } = await import('../../_shared/pdf.ts');
  const { decryptField } = await import('../../_shared/crypto.ts');
  const { fullName } = await import('../../_shared/profile.ts');
  const pdf = await letterPdf({ body: (await decryptField(l.rendered_body_enc))!, consumerName: fullName(ctx.profile) });
  const ref = await putObject('letters', `${ctx.user.id}/${l.id}.pdf.enc`, pdf);
  await db()`update app.letters set pdf_ref_enc = ${ref} where id = ${l.id}`;
  return ref;
}

letters.post('/letters/:id/export', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const l = await ownLetter(ctx.user.id, c.req.param('id'));
  const b = await body(c);
  await letterPdfRef(ctx, l);
  if (!l.exported_at) {
    await sql`update app.letters set exported_at = now() where id = ${l.id}`;
    const d = await getDispute(sql, ctx.user.id, l.dispute_id);
    await sql`insert into app.dispute_events (dispute_id, user_id, round_number, event_type, event_date, data)
              values (${d.id}, ${ctx.user.id}, ${l.round_number}, 'letter_exported', ${ctx.today}::date, ${sql.json({ kind: String(b.kind ?? 'download') } as never)})`;
  }
  const token = await signDownloadToken(ctx.user.id, `letter:${l.id}`);
  return c.json({ url: `${publicBaseUrl(c)}/api/files/${token}`, filename: `letter-${l.id.slice(0, 8)}.pdf` });
});

letters.post('/letters/bundle', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const b = await body<{ letter_ids?: string[] }>(c);
  const rows = Array.isArray(b.letter_ids) && b.letter_ids.length
    ? await sql<LetterRow[]>`select * from app.letters where user_id = ${ctx.user.id} and id in ${sql(b.letter_ids)} and superseded_at is null and deleted_at is null`
    : await sql<LetterRow[]>`
        select l.* from app.letters l join app.disputes d on d.id = l.dispute_id
        where l.user_id = ${ctx.user.id} and l.superseded_at is null and l.deleted_at is null and l.mailed_confirmed_at is null and d.deleted_at is null
        order by l.generated_at`;
  if (!rows.length) throw new ApiError(400, 'nothing_to_bundle', 'There are no letters waiting to be mailed.');
  for (const l of rows) {
    if (!l.exported_at) {
      await sql`update app.letters set exported_at = now() where id = ${l.id}`;
      await sql`insert into app.dispute_events (dispute_id, user_id, round_number, event_type, event_date, data)
                values (${l.dispute_id}, ${ctx.user.id}, ${l.round_number}, 'letter_exported', ${ctx.today}::date, ${sql.json({ kind: 'bundle' } as never)})`;
    }
  }
  const token = await signDownloadToken(ctx.user.id, `bundle:${rows.map((r) => r.id).join(',')}`);
  return c.json({ url: `${publicBaseUrl(c)}/api/files/${token}`, count: rows.length });
});

letters.post('/letters/:id/mailed', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const sql = db();
  const result = await sql.begin((tx) => markMailed(tx as never, ctx, c.req.param('id'), {
    mailed_date: typeof b.mailed_date === 'string' ? b.mailed_date : undefined,
    mail_method: typeof b.mail_method === 'string' ? b.mail_method : undefined,
    tracking_number: typeof b.tracking_number === 'string' ? b.tracking_number : undefined,
  }));
  return c.json(result);
});

// ------------------------------------------------------------------------------------------------
// Dispute Tracker
// ------------------------------------------------------------------------------------------------
letters.get('/tracker', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const filter = c.req.query('filter') ?? 'in_progress';
  const sort = c.req.query('sort') ?? 'deadline';
  const rows = await sql<DisputeRow[]>`
    select * from app.disputes where user_id = ${ctx.user.id} and deleted_at is null
      and status not in ('draft', 'ready_to_mail') order by created_at`;
  const views = [];
  for (const d of rows) views.push(await disputeView(sql, ctx, d));
  const done = (s: string) => s.startsWith('closed');
  const filtered = views.filter((v) => (filter === 'done' ? done(v.status) : filter === 'all' ? true : !done(v.status)));
  filtered.sort((a, b) => sort === 'recent' ? String(b.mailed_date ?? '').localeCompare(String(a.mailed_date ?? '')) : String(a.sort_key).localeCompare(String(b.sort_key)));
  const readyToMail = await sql<Array<{ count: number }>>`
    select count(*)::int as count from app.letters l join app.disputes d on d.id = l.dispute_id
    where l.user_id = ${ctx.user.id} and l.superseded_at is null and l.deleted_at is null and l.mailed_confirmed_at is null and d.deleted_at is null`;
  const inProgress = views.filter((v) => IN_DISPUTE_STATUSES.includes(v.status)).length;
  const upcoming = views.filter((v) => v.status === 'awaiting_response' && v.response_due_date && compareDates(v.response_due_date, ctx.today) >= 0).length;
  const removed = new Set(rows.filter((d) => d.status === 'closed_removed').map((d) => d.tradeline_id)).size;
  return c.json({
    strip: { in_progress: inProgress, deadlines_upcoming: upcoming, removed },
    disputes: filtered,
    ready_to_mail: readyToMail[0]?.count ?? 0,
  });
});

letters.get('/disputes/:id', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const d = await getDispute(sql, ctx.user.id, c.req.param('id'));
  return c.json({ dispute: await disputeView(sql, ctx, d, { withHistory: true }) });
});

async function requireTrack(ctx: Awaited<ReturnType<typeof loadCtx>>) {
  const ent = await userEntitlements(db(), ctx.user, ctx.today);
  if (!ent.canTrack) throw new ApiError(403, 'plan_inactive', 'Your plan is cancelled. You can still view and export your history.');
}

letters.post('/disputes/:id/outcome', async (c) => {
  const ctx = await loadCtx(c);
  await requireTrack(ctx);
  const sql = db();
  let input: Record<string, unknown> = {};
  let docRef: string | null = null;
  const type = c.req.header('content-type') ?? '';
  if (type.includes('multipart/form-data')) {
    const form = await c.req.formData();
    input = Object.fromEntries([...form.entries()].filter(([, v]) => typeof v === 'string'));
    const photo = form.get('photo');
    if (photo instanceof File && photo.size > 0) {
      if (photo.size > 15 * 1024 * 1024) throw new ApiError(400, 'too_large', 'The photo can be up to 15 MB.');
      if (!/^image\/|application\/pdf/.test(photo.type)) throw new ApiError(400, 'unsupported_type', 'Attach a photo (JPG/PNG) or PDF of the letter.');
      docRef = await putObject('documents', `${ctx.user.id}/responses/${crypto.randomUUID()}.enc`, new Uint8Array(await photo.arrayBuffer()));
    }
  } else {
    input = await body(c);
  }
  const result = await sql.begin((tx) => recordOutcome(tx as never, ctx, c.req.param('id'), {
    outcome_type: String(input.outcome_type) as OutcomeType,
    outcome_date: typeof input.outcome_date === 'string' && input.outcome_date ? input.outcome_date : undefined,
    note: typeof input.note === 'string' ? input.note : null,
    response_document_ref: docRef,
  }));
  return c.json(result);
});

letters.post('/disputes/:id/no-response', async (c) => {
  const ctx = await loadCtx(c);
  await requireTrack(ctx);
  return c.json(await db().begin((tx) => confirmNoResponse(tx as never, ctx, c.req.param('id'))));
});

letters.post('/disputes/:id/notes', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  await addNote(db(), ctx, c.req.param('id'), String(b.text ?? ''));
  return c.json({ ok: true });
});

letters.post('/disputes/:id/tracking', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const d = await db().begin((tx) => addTracking(tx as never, ctx, c.req.param('id'), {
    tracking_number: typeof b.tracking_number === 'string' ? b.tracking_number : undefined,
    delivered_date: typeof b.delivered_date === 'string' ? b.delivered_date : null,
  }));
  return c.json({ ok: true, response_due_date: d.response_due_date });
});

letters.post('/disputes/:id/round2', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const result = await db().begin((tx) => startNextRound(tx as never, ctx, c.req.param('id'), {
    whats_new: typeof b.whats_new === 'string' ? b.whats_new : undefined,
    reason_text: typeof b.reason_text === 'string' ? b.reason_text : undefined,
  }));
  return c.json(result);
});

letters.post('/disputes/:id/close', async (c) => {
  const ctx = await loadCtx(c);
  return c.json(await db().begin((tx) => closeDispute(tx as never, ctx, c.req.param('id'))));
});

letters.post('/disputes/:id/follow-up-bureaus', async (c) => {
  const ctx = await loadCtx(c);
  return c.json(await db().begin((tx) => followUpWithBureaus(tx as never, ctx, c.req.param('id'))));
});

letters.post('/export/history', async (c) => {
  const ctx = await loadCtx(c);
  const token = await signDownloadToken(ctx.user.id, 'history');
  return c.json({ url: `${publicBaseUrl(c)}/api/files/${token}` });
});

// ------------------------------------------------------------------------------------------------
// Progress (Screen 7) — only real data from uploads and recorded outcomes. No scores of our own.
// ------------------------------------------------------------------------------------------------
letters.get('/progress', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const disputes = await sql<Array<DisputeRow & { creditor_name: string; collector_name: string | null; account_number_masked: string | null; bureau: string }>>`
    select d.*, t.creditor_name, t.collector_name, t.account_number_masked, t.bureau
    from app.disputes d join app.tradelines t on t.id = d.tradeline_id
    where d.user_id = ${ctx.user.id} and d.deleted_at is null`;
  const removedOutcomes = await sql<Array<{ dispute_id: string; outcome_date: ISODate }>>`
    select o.dispute_id, o.outcome_date from app.outcomes o join app.disputes d on d.id = o.dispute_id
    where d.user_id = ${ctx.user.id} and d.deleted_at is null and o.outcome_type in ('removed', 'goodwill_granted')`;
  const mailed = await sql<Array<{ dispute_id: string; mailed_confirmed_at: Date; round_number: number }>>`
    select l.dispute_id, l.mailed_confirmed_at, l.round_number from app.letters l join app.disputes d on d.id = l.dispute_id
    where l.user_id = ${ctx.user.id} and l.mailed_confirmed_at is not null and d.deleted_at is null and l.superseded_at is null`;
  const label = (d: (typeof disputes)[number]) => `${shortItem(d)} · ${d.recipient_name}`;
  const removed = disputes.filter((d) => d.status === 'closed_removed');
  const inDispute = disputes.filter((d) => IN_DISPUTE_STATUSES.includes(d.status));
  const months = new Map<string, number>();
  for (const o of removedOutcomes) months.set(o.outcome_date.slice(0, 7), (months.get(o.outcome_date.slice(0, 7)) ?? 0) + 1);
  const reports = await sql<Array<{ bureau: string; report_date: string | null; score_on_report: number | null; score_source_note: string | null }>>`
    select distinct on (bureau) bureau, report_date, score_on_report, score_source_note from app.reports
    where user_id = ${ctx.user.id} and deleted_at is null and parser_status in ('parsed', 'needs_review') and bureau <> 'unknown_detected'
    order by bureau, report_date desc nulls last, pulled_at desc`;
  const firstMailed = mailed.map((m) => m.mailed_confirmed_at).sort((a, b) => a.getTime() - b.getTime())[0];
  return c.json({
    counters: {
      removed: { value: new Set(removed.map((d) => d.tradeline_id)).size, sources: removed.map((d) => ({ text: label(d), date: removedOutcomes.find((o) => o.dispute_id === d.id)?.outcome_date ? formatDate(removedOutcomes.find((o) => o.dispute_id === d.id)!.outcome_date) : null, dispute_id: d.id })) },
      in_dispute: { value: new Set(inDispute.map((d) => d.tradeline_id)).size, sources: inDispute.map((d) => ({ text: label(d), date: d.mailed_date ? `mailed ${formatDate(d.mailed_date)}` : null, dispute_id: d.id })) },
      letters_sent: { value: mailed.length, sources: mailed.map((m) => { const d = disputes.find((x) => x.id === m.dispute_id)!; return { text: `${label(d)}${m.round_number > 1 ? ` · round ${m.round_number}` : ''}`, date: d.mailed_date ? formatDate(d.mailed_date) : null, dispute_id: d.id }; }) },
    },
    removals_by_month: [...months.entries()].sort().map(([month, count]) => ({ month, count })),
    empty_state: !mailed.length
      ? 'Nothing mailed yet. When you mail your first letter, its deadline and outcome will show up here.'
      : !removed.length
      ? `Nothing removed yet. Your first letter was marked mailed ${formatDate(firstMailed.toISOString().slice(0, 10))} — bureaus usually take about 30 days to investigate.`
      : null,
    reports: reports.map((r) => ({ bureau: bureauName(r.bureau), report_date: r.report_date ? formatDate(r.report_date) : null })),
    scores: reports.filter((r) => r.score_on_report).map((r) => ({ bureau: bureauName(r.bureau), score: r.score_on_report, note: r.score_source_note })),
    share_text: `My dispute progress: ${new Set(removed.map((d) => d.tradeline_id)).size} items removed · ${new Set(inDispute.map((d) => d.tradeline_id)).size} still in dispute · ${mailed.length} letters sent.`,
  });
});
