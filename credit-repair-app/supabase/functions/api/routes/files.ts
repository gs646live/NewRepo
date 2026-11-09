// Signed, short-lived downloads (letters, bundles, history, legal documents). Links carry an HMAC
// token bound to the user and the resource, so a guessed URL can never fetch someone else's file.

import { Hono } from 'npm:hono@4.13.17';
import { db } from '../../_shared/db.ts';
import { ApiError } from '../context.ts';
import { type Bytes, decryptField, verifyDownloadToken } from '../../_shared/crypto.ts';
import { dateInZone, formatDate, formatInstant, todayInZone } from '../../_shared/dates.ts';
import { decryptProfile, fullName, loadUser, type UserRow } from '../../_shared/profile.ts';
import { getObject } from '../../_shared/storage.ts';
import { bundlePdf, legalPdf, letterPdf, proofOfWorkPdf } from '../../_shared/pdf.ts';
import { mailingChecklist, TEMPLATE_LABELS, type TemplateType } from '../../_shared/templates.ts';
import { documentFor, type LegalDocType } from '../../_shared/legal.ts';
import { threeDayCancelDeadline } from '../../_shared/billing.ts';
import { type Ctx, type DisputeRow, disputeView, type LetterRow, shortItem, type TradelineRow } from '../../_shared/services/disputes.ts';
import { STRATEGY_LABELS } from '../../_shared/strategy.ts';

export const files = new Hono();

function pdfResponse(bytes: Bytes, filename: string) {
  return new Response(bytes, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

async function ctxFor(user: UserRow): Promise<Ctx> {
  const now = new Date();
  return { user, profile: await decryptProfile(user), today: todayInZone(user.timezone, now), now };
}

files.get('/files/:token', async (c) => {
  const claims = await verifyDownloadToken(c.req.param('token'));
  if (!claims) throw new ApiError(403, 'link_expired', 'This download link has expired. Go back to the app and try again.');
  const sql = db();
  const user = await loadUser(sql, claims.sub);
  if (!user) throw new ApiError(403, 'link_expired', 'This download link is no longer valid.');
  const ctx = await ctxFor(user);
  const name = fullName(ctx.profile) || 'Consumer';
  const [kind, arg] = [claims.res.split(':')[0], claims.res.slice(claims.res.indexOf(':') + 1)];

  if (kind === 'letter') {
    const [l] = await sql<LetterRow[]>`select * from app.letters where id = ${arg} and user_id = ${user.id}`;
    if (!l) throw new ApiError(404, 'not_found', 'Letter not found.');
    const bytes = l.pdf_ref_enc ? await getObject(l.pdf_ref_enc) : await letterPdf({ body: (await decryptField(l.rendered_body_enc))!, consumerName: name });
    return pdfResponse(bytes, `letter-${l.round_number > 1 ? `round${l.round_number}-` : ''}${l.id.slice(0, 8)}.pdf`);
  }

  if (kind === 'bundle') {
    const rows = arg === 'all'
      ? await sql<LetterRow[]>`select l.* from app.letters l join app.disputes d on d.id = l.dispute_id where l.user_id = ${user.id} and l.superseded_at is null and l.deleted_at is null and d.deleted_at is null order by l.generated_at`
      : await sql<LetterRow[]>`select * from app.letters where user_id = ${user.id} and id in ${sql(arg.split(','))} order by generated_at`;
    if (!rows.length) throw new ApiError(404, 'not_found', 'No letters to include.');
    const letters = [];
    for (const l of rows) {
      const [d] = await sql<DisputeRow[]>`select * from app.disputes where id = ${l.dispute_id}`;
      const [t] = await sql<TradelineRow[]>`select * from app.tradelines where id = ${d.tradeline_id}`;
      const snap = JSON.parse((await decryptField(l.merge_snapshot_enc)) ?? '{}');
      const address: string[] = d.recipient_type === 'bureau' ? snap.data?.bureau_address_block ?? [] : (d.recipient_type === 'collector' ? snap.data?.collector_address_block : snap.data?.creditor_address_block) ?? [];
      letters.push({
        body: (await decryptField(l.rendered_body_enc))!,
        recipientName: d.recipient_type === 'bureau' ? address[0] ?? d.recipient_name : d.recipient_name,
        recipientAddress: d.recipient_type === 'bureau' ? address.slice(1) : address,
        itemLabel: shortItem(t),
        letterLabel: `${TEMPLATE_LABELS[l.template_type].title}${l.round_number > 1 ? ` (round ${l.round_number})` : ''}`,
      });
    }
    const bytes = await bundlePdf({
      consumerName: name,
      dateLabel: formatDate(ctx.today),
      letters,
      checklist: mailingChecklist(rows.map((r) => r.template_type as TemplateType)),
    });
    return pdfResponse(bytes, `letters-${ctx.today}.pdf`);
  }

  if (kind === 'history' || kind === 'csv') {
    const disputes = await sql<DisputeRow[]>`select * from app.disputes where user_id = ${user.id} and deleted_at is null and status not in ('draft') order by created_at`;
    const views = [];
    for (const d of disputes) views.push(await disputeView(sql, ctx, d, { withHistory: true }) as Awaited<ReturnType<typeof disputeView>> & { history: Array<{ date: string | null; text: string }> });
    if (kind === 'csv') {
      const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = ['item', 'recipient', 'letter_type', 'status', 'round', 'mailed_date', 'response_due_date', 'last_outcome'];
      const lines = [header.join(',')].concat(views.map((v) => [v.item, v.recipient, v.strategy_label, v.status_line, v.round, v.mailed_date ?? '', v.response_due_date ?? '', v.last_outcome ?? ''].map(esc).join(',')));
      return new Response(lines.join('\n') + '\n', {
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="dispute-history-${ctx.today}.csv"`, 'Cache-Control': 'no-store' },
      });
    }
    const removed = new Set(disputes.filter((d) => d.status === 'closed_removed').map((d) => d.tradeline_id)).size;
    const inDispute = new Set(disputes.filter((d) => ['mailed', 'awaiting_response', 'outcome_recorded', 'round2_available'].includes(d.status)).map((d) => d.tradeline_id)).size;
    const [{ sent }] = await sql<Array<{ sent: number }>>`select count(*)::int as sent from app.letters where user_id = ${user.id} and mailed_confirmed_at is not null`;
    const bytes = await proofOfWorkPdf({
      consumerName: name,
      generatedLabel: formatInstant(ctx.now, user.timezone),
      counters: { removed, inDispute, lettersSent: sent },
      disputes: views.map((v) => ({
        title: v.item,
        recipient: v.recipient,
        strategy: STRATEGY_LABELS[v.strategy],
        status: v.status_line,
        rows: (v.history ?? []).map((h) => ({ date: h.date ?? '', text: h.text })),
      })),
      checklist: mailingChecklist(['fcra_dispute_bureau', 'debt_validation_collector']),
    });
    return pdfResponse(bytes, `dispute-history-${ctx.today}.pdf`);
  }

  if (kind === 'legal') {
    const type = arg as LegalDocType;
    if (!['esign_consent', 'disclosure', 'contract', 'privacy_summary'].includes(type)) throw new ApiError(404, 'not_found', 'Unknown document.');
    const [acc] = await sql<Array<{ signed_pdf_ref_enc: string | null }>>`
      select signed_pdf_ref_enc from app.legal_acceptances where user_id = ${user.id} and doc_type = ${type} and signed_pdf_ref_enc is not null
      order by accepted_at desc limit 1`;
    if (acc?.signed_pdf_ref_enc) return pdfResponse(await getObject(acc.signed_pdf_ref_enc), `${type}.pdf`);
    const signedAt = user.contract_signed_at ?? ctx.now;
    const doc = documentFor(type, {
      state: ctx.profile.state,
      fill: { consumerName: user.contract_signed_at ? name : null, signedOn: user.contract_signed_at ? formatInstant(signedAt, user.timezone) : null, cancelDeadline: formatInstant(threeDayCancelDeadline(signedAt, user.timezone).deadline, user.timezone) },
    });
    return pdfResponse(await legalPdf({ document: doc, authorName: name }), `${type}.pdf`);
  }

  throw new ApiError(404, 'not_found', 'Unknown download.');
});

export { dateInZone };
