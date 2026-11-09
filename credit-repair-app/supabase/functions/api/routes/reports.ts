// Screens 2–4: Upload, Report Analysis, Item Picker.

import { Hono } from 'npm:hono@4.13.17';
import { audit, db } from '../../_shared/db.ts';
import { ApiError, body, loadCtx } from '../context.ts';
import { type Bytes, decryptField, encryptField, sha256Hex } from '../../_shared/crypto.ts';
import { formatDate, isISODate } from '../../_shared/dates.ts';
import { fullName } from '../../_shared/profile.ts';
import { BUREAUS, bureauName, type Bureau } from '../../_shared/bureaus.ts';
import { type ParsedReport, parseExtracted, parseReportPdf, PARSER_ERROR_COPY, PARSER_VERSION } from '../../_shared/parser/parse.ts';
import { maskAccount, parseDate, parseMoney } from '../../_shared/parser/fields.ts';
import { ocrImages, ocrConfigured } from '../../_shared/parser/ocr.ts';
import { putObject, removeObject } from '../../_shared/storage.ts';
import {
  allowedStrategies,
  groupKey,
  letterCount,
  REASON_LABELS,
  type ReasonCode,
  recommend,
  STRATEGY_LABELS,
  STRATEGY_TRADEOFFS,
} from '../../_shared/strategy.ts';
import {
  assertCanCreate,
  balanceLabel,
  createDisputes,
  last4,
  latestReportIds,
  LOW_CONFIDENCE,
  openedLabel,
  type Selection,
  titleCase,
  type TradelineRow,
} from '../../_shared/services/disputes.ts';

export const reports = new Hono();

const MAX_BYTES = 25 * 1024 * 1024;

const CATEGORY_LABELS: Record<string, string> = {
  collection: 'Collections',
  charge_off: 'Charge-offs',
  late_payment: 'Late payments',
  repossession: 'Repossessions, foreclosures and bankruptcies',
  foreclosure: 'Repossessions, foreclosures and bankruptcies',
  bankruptcy: 'Repossessions, foreclosures and bankruptcies',
  hard_inquiry: 'Hard inquiries',
  personal_info_error: 'Personal information errors',
  other_negative: 'Other items that may be hurting your credit',
  duplicate: 'Possible duplicates',
};
const CATEGORY_ORDER = ['collection', 'charge_off', 'late_payment', 'repossession', 'hard_inquiry', 'personal_info_error', 'duplicate', 'other_negative'];

// ------------------------------------------------------------------------------------------------
// Upload (Screen 2)
// ------------------------------------------------------------------------------------------------
reports.post('/reports', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  await assertCanCreate(sql, ctx);
  const form = await c.req.formData().catch(() => null);
  if (!form) throw new ApiError(400, 'no_file', 'Choose a PDF or photos of your report to upload.');
  const slot = String(form.get('bureau_slot') ?? 'unknown');
  if (![...BUREAUS, 'unknown'].includes(slot)) throw new ApiError(400, 'invalid_slot', 'Choose which bureau this report is from.');
  const files = form.getAll('file').filter((f): f is File => f instanceof File);
  if (!files.length) throw new ApiError(400, 'no_file', 'Choose a PDF or photos of your report to upload.');
  const isPdf = files.length === 1 && (files[0].type === 'application/pdf' || files[0].name.toLowerCase().endsWith('.pdf'));
  const isPhotos = files.every((f) => /^image\/(jpeg|png|heic|heif)$/.test(f.type) || /\.(jpe?g|png|heic)$/i.test(f.name));
  if (!isPdf && !isPhotos) throw new ApiError(400, 'unsupported_type', 'Upload a PDF, or JPG/PNG photos of a paper report.');
  if (files.length > 30) throw new ApiError(400, 'too_many_pages', 'Upload up to 30 pages at a time.');
  const total = files.reduce((s, f) => s + f.size, 0);
  if (files.some((f) => f.size > MAX_BYTES) || total > MAX_BYTES * 2) throw new ApiError(400, 'too_large', 'Each file can be up to 25 MB.');

  const buffers: Bytes[] = await Promise.all(files.map(async (f) => new Uint8Array(await f.arrayBuffer())));
  const combined = new Uint8Array(buffers.reduce((s, b) => s + b.length, 0));
  let offset = 0;
  for (const b of buffers) {
    combined.set(b, offset);
    offset += b.length;
  }
  const sha = await sha256Hex(combined);
  const [dup] = await sql<Array<{ id: string; bureau: string; pulled_at: Date }>>`
    select id, bureau, pulled_at from app.reports where user_id = ${ctx.user.id} and file_sha256 = ${sha} and deleted_at is null limit 1`;
  if (dup) {
    throw new ApiError(409, 'duplicate_report', 'This is the same report you already uploaded.', { report_id: dup.id });
  }

  const reportId = crypto.randomUUID();
  const fileRef = isPdf
    ? await putObject('reports', `${ctx.user.id}/${reportId}.pdf.enc`, buffers[0])
    : await putObject('reports', `${ctx.user.id}/${reportId}.photos.enc`, combined);
  await sql`
    insert into app.reports (id, user_id, bureau, bureau_slot, source_type, file_ref_enc, file_sha256, file_page_count,
                             file_size_bytes, parser_status, parser_version)
    values (${reportId}, ${ctx.user.id}, ${slot === 'unknown' ? 'unknown_detected' : slot}, ${slot},
            ${isPdf ? 'pdf_upload' : 'photo_scan'}, ${fileRef}, ${sha}, ${isPdf ? null : files.length}, ${total}, 'parsing', ${PARSER_VERSION})`;

  const parseCtx = {
    userNames: [fullName(ctx.profile), `${ctx.profile.firstName ?? ''} ${ctx.profile.lastName ?? ''}`].filter((s) => s.trim()),
    userAddressLine1: ctx.profile.addressLine1,
    userZip: ctx.profile.zip,
  };
  let parsed: ParsedReport;
  if (isPdf) {
    parsed = await parseReportPdf(buffers[0], parseCtx);
  } else if (ocrConfigured()) {
    const lines = await ocrImages(buffers);
    parsed = lines.length ? parseExtracted(lines, files.length, parseCtx) : { ...emptyParse(files.length), error: 'unreadable_scan' };
    if (parsed.ok) parsed.status = 'needs_review';
  } else {
    await sql`update app.reports set parser_status = 'needs_review', parser_error = 'ocr_unavailable' where id = ${reportId}`;
    throw new ApiError(422, 'ocr_unavailable', 'We saved your photos, but reading photos isn’t switched on yet. Upload the PDF version if you have it, or message support and a person will help.', {
      report_id: reportId,
      action: 'support',
    });
  }

  if (!parsed.ok) {
    await sql`update app.reports set parser_status = 'failed', parser_error = ${parsed.error}, file_page_count = ${parsed.pageCount || null}
              where id = ${reportId}`;
    const copy = PARSER_ERROR_COPY[parsed.error!];
    throw new ApiError(422, parsed.error!, copy.body, { report_id: reportId, title: copy.title, action: copy.action });
  }

  const bureau = parsed.bureau !== 'unknown_detected' ? parsed.bureau : slot === 'unknown' ? 'unknown_detected' : slot;
  const [prev] = bureau === 'unknown_detected' ? [] : await sql<Array<{ id: string }>>`
    select id from app.reports where user_id = ${ctx.user.id} and bureau = ${bureau} and id <> ${reportId} and deleted_at is null
      and parser_status in ('parsed', 'needs_review') order by report_date desc nulls last, pulled_at desc limit 1`;
  await sql.begin(async (tx) => {
    await tx`
      update app.reports set bureau = ${bureau}, report_date = ${parsed.reportDate}::date, parser_status = ${parsed.status},
        parser_confidence = ${parsed.confidence}, file_page_count = ${parsed.pageCount}, score_on_report = ${parsed.score},
        score_source_note = ${parsed.score && parsed.reportDate ? `Printed on your ${bureauName(bureau)} report dated ${formatDate(parsed.reportDate)}` : null},
        supersedes_report_id = ${prev?.id ?? null}
      where id = ${reportId}`;
    if (bureau !== 'unknown_detected') {
      for (const t of parsed.tradelines) {
        await tx`
          insert into app.tradelines (report_id, user_id, bureau, creditor_name, collector_name, account_number_masked, account_type,
            item_category, is_negative, status_text, balance_cents, original_amount_cents, date_opened, date_of_first_delinquency,
            last_reported_date, late_payment_history, inquiry_date, creditor_address_enc, personal_value_enc, parser_confidence,
            field_confidence, flags, group_key)
          values (${reportId}, ${ctx.user.id}, ${bureau}, ${t.creditor_name}, ${t.collector_name}, ${t.account_number_masked},
            ${t.account_type}, ${t.item_category}, ${t.is_negative}, ${t.status_text}, ${t.balance_cents}, ${t.original_amount_cents},
            ${t.date_opened}::date, ${t.date_of_first_delinquency}::date, ${t.last_reported_date}::date,
            ${t.late_payment_history ? tx.json(t.late_payment_history as never) : null}, ${t.inquiry_date}::date,
            ${await encryptField(t.creditor_address)}, ${await encryptField(t.personal_value)}, ${t.parser_confidence},
            ${tx.json(t.field_confidence as never)}, ${t.flags}::text[], ${t.group_key})`;
      }
    }
  });
  await audit(sql, { actor: 'user', actorId: ctx.user.id, userId: ctx.user.id, action: 'report.uploaded', entity: 'report', entityId: reportId, meta: { bureau, status: parsed.status } });
  const negatives = parsed.tradelines.filter((t) => t.is_negative).length;
  return c.json({
    report: { id: reportId, bureau, report_date: parsed.reportDate, status: parsed.status },
    summary: { accounts: parsed.tradelines.filter((t) => t.item_category !== 'personal_info_error' && t.item_category !== 'hard_inquiry').length, negatives },
    bureau_check: bureau === 'unknown_detected'
      ? { needed: true, message: 'We couldn’t tell which bureau this report is from. Which one is it?' }
      : slot !== 'unknown' && slot !== bureau
      ? { needed: false, message: `This looks like a ${bureauName(bureau)} report, so we filed it there. You can change it.` }
      : null,
    replaced_report: prev?.id ?? null,
  });
});

function emptyParse(pageCount: number): ParsedReport {
  return { ok: false, error: 'unreadable_scan', bureau: 'unknown_detected', bureauConfidence: 0, reportDate: null, score: null, scoreNote: null, pageCount, tradelines: [], confidence: 0, status: 'failed', parserVersion: PARSER_VERSION };
}

reports.get('/reports', async (c) => {
  const ctx = await loadCtx(c);
  const rows = await db()<Array<Record<string, unknown>>>`
    select id, bureau, bureau_slot, source_type, report_date, pulled_at, parser_status, parser_error, raw_file_deleted_at,
      (select count(*)::int from app.tradelines t where t.report_id = r.id and t.is_negative) as negatives
    from app.reports r where user_id = ${ctx.user.id} and deleted_at is null order by pulled_at desc`;
  const latest = new Set(await latestReportIds(db(), ctx.user.id));
  return c.json({
    reports: rows.map((r) => ({
      ...r,
      is_latest: latest.has(String(r.id)),
      bureau_name: bureauName(String(r.bureau)),
      report_date_label: r.report_date ? formatDate(String(r.report_date)) : null,
      error: r.parser_error ? PARSER_ERROR_COPY[r.parser_error as keyof typeof PARSER_ERROR_COPY] ?? { title: 'Needs a person', body: 'Message support and we’ll help.', action: 'support' } : null,
    })),
  });
});

reports.patch('/reports/:id', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const bureau = String(b.bureau ?? '');
  if (!BUREAUS.includes(bureau as Bureau)) throw new ApiError(400, 'invalid_bureau', 'Choose Equifax, Experian, or TransUnion.');
  const sql = db();
  const [r] = await sql<Array<{ id: string; bureau: string; file_ref_enc: string | null; parser_status: string }>>`
    select id, bureau, file_ref_enc, parser_status from app.reports where id = ${c.req.param('id')} and user_id = ${ctx.user.id} and deleted_at is null`;
  if (!r) throw new ApiError(404, 'not_found', 'Report not found.');
  const [used] = await sql`select 1 from app.disputes d join app.tradelines t on t.id = d.tradeline_id where t.report_id = ${r.id} and d.deleted_at is null limit 1`;
  if (used) throw new ApiError(409, 'report_in_use', 'Letters were already drafted from this report, so its bureau can’t change.');
  if (r.bureau === 'unknown_detected') {
    // Tradelines were not stored without a bureau: parse again from the encrypted file.
    if (!r.file_ref_enc) throw new ApiError(409, 'file_deleted', 'The original file was deleted. Upload the report again.');
    const { getObject } = await import('../../_shared/storage.ts');
    const parsed = await parseReportPdf(await getObject(r.file_ref_enc), { userNames: [fullName(ctx.profile)] });
    if (!parsed.ok) throw new ApiError(422, parsed.error ?? 'parse_failed', 'We couldn’t read this report again. Message support and a person will help.');
    await sql.begin(async (tx) => {
      await tx`update app.reports set bureau = ${bureau}, report_date = ${parsed.reportDate}::date, parser_status = ${parsed.status === 'failed' ? 'needs_review' : 'parsed'} where id = ${r.id}`;
      for (const t of parsed.tradelines) {
        await tx`
          insert into app.tradelines (report_id, user_id, bureau, creditor_name, collector_name, account_number_masked, account_type,
            item_category, is_negative, status_text, balance_cents, original_amount_cents, date_opened, date_of_first_delinquency,
            last_reported_date, late_payment_history, inquiry_date, creditor_address_enc, personal_value_enc, parser_confidence,
            field_confidence, flags, group_key)
          values (${r.id}, ${ctx.user.id}, ${bureau}, ${t.creditor_name}, ${t.collector_name}, ${t.account_number_masked},
            ${t.account_type}, ${t.item_category}, ${t.is_negative}, ${t.status_text}, ${t.balance_cents}, ${t.original_amount_cents},
            ${t.date_opened}::date, ${t.date_of_first_delinquency}::date, ${t.last_reported_date}::date,
            ${t.late_payment_history ? tx.json(t.late_payment_history as never) : null}, ${t.inquiry_date}::date,
            ${await encryptField(t.creditor_address)}, ${await encryptField(t.personal_value)}, ${t.parser_confidence},
            ${tx.json(t.field_confidence as never)}, ${t.flags}::text[], ${t.group_key})`;
      }
    });
  } else {
    await sql`update app.reports set bureau = ${bureau} where id = ${r.id}`;
    await sql`update app.tradelines set bureau = ${bureau} where report_id = ${r.id}`;
  }
  return c.json({ ok: true });
});

reports.delete('/reports/:id/file', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const [r] = await sql<Array<{ id: string; file_ref_enc: string | null }>>`
    select id, file_ref_enc from app.reports where id = ${c.req.param('id')} and user_id = ${ctx.user.id} and deleted_at is null`;
  if (!r) throw new ApiError(404, 'not_found', 'Report not found.');
  await removeObject(r.file_ref_enc);
  await sql`update app.reports set file_ref_enc = null, raw_file_deleted_at = now() where id = ${r.id}`;
  return c.json({ ok: true });
});

reports.delete('/reports/:id', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const [r] = await sql<Array<{ id: string; file_ref_enc: string | null }>>`
    select id, file_ref_enc from app.reports where id = ${c.req.param('id')} and user_id = ${ctx.user.id} and deleted_at is null`;
  if (!r) throw new ApiError(404, 'not_found', 'Report not found.');
  const [used] = await sql`select 1 from app.disputes d join app.tradelines t on t.id = d.tradeline_id where t.report_id = ${r.id} and d.deleted_at is null limit 1`;
  if (used) throw new ApiError(409, 'report_in_use', 'Letters were drafted from this report, so it stays as part of your record. You can delete the file and keep the results.');
  await removeObject(r.file_ref_enc);
  await sql`update app.reports set deleted_at = now(), file_ref_enc = null, raw_file_deleted_at = coalesce(raw_file_deleted_at, now()) where id = ${r.id}`;
  return c.json({ ok: true });
});

// ------------------------------------------------------------------------------------------------
// Report Analysis (Screen 3)
// ------------------------------------------------------------------------------------------------
const FIELD_LABELS: Record<string, string> = {
  creditor_name: 'Creditor',
  collector_name: 'Collection agency',
  account_number_masked: 'Account number',
  status_text: 'Status',
  balance: 'Balance',
  original_amount: 'Original amount',
  date_opened: 'Date opened',
  date_of_first_delinquency: 'First delinquency',
  last_reported_date: 'Last reported',
  inquiry_date: 'Inquiry date',
  item_category: 'Type of item',
};

async function tradelineFields(t: TradelineRow) {
  const fc = t.field_confidence ?? {};
  const value: Record<string, string | null> = {
    creditor_name: titleCase(t.creditor_name),
    collector_name: t.collector_name ? titleCase(t.collector_name) : null,
    account_number_masked: t.account_number_masked && last4(t.account_number_masked) ? `ending in ${last4(t.account_number_masked)}` : t.account_number_masked ? 'not shown' : null,
    status_text: t.status_text,
    balance: balanceLabel(t.balance_cents),
    original_amount: balanceLabel(t.original_amount_cents),
    date_opened: openedLabel(t.date_opened),
    date_of_first_delinquency: openedLabel(t.date_of_first_delinquency),
    last_reported_date: t.last_reported_date ? formatDate(t.last_reported_date) : null,
    inquiry_date: t.inquiry_date ? formatDate(t.inquiry_date) : null,
  };
  const reviewed = t.user_review_status !== 'unreviewed';
  return Object.entries(value)
    .filter(([, v]) => v !== null)
    .map(([key, v]) => ({
      key,
      label: FIELD_LABELS[key],
      value: v,
      confidence: fc[key] ?? 1,
      check: !reviewed && (fc[key] ?? 1) < LOW_CONFIDENCE,
      corrected: !!(t.user_corrected_fields && key in t.user_corrected_fields),
    }));
}

async function latestTradelines(userId: string): Promise<TradelineRow[]> {
  const sql = db();
  const ids = await latestReportIds(sql, userId);
  if (!ids.length) return [];
  return await sql<TradelineRow[]>`select * from app.tradelines where report_id in ${sql(ids)} order by created_at`;
}

function displayCategory(t: TradelineRow) {
  if (t.flags.includes('possible_duplicate')) return 'duplicate';
  if (['foreclosure', 'bankruptcy'].includes(t.item_category)) return 'repossession';
  return t.item_category;
}

reports.get('/analysis', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const ids = await latestReportIds(sql, ctx.user.id);
  const reportsRows = ids.length
    ? await sql<Array<{ id: string; bureau: string; report_date: string | null; pulled_at: Date; parser_status: string; score_on_report: number | null; score_source_note: string | null }>>`
        select id, bureau, report_date, pulled_at, parser_status, score_on_report, score_source_note from app.reports where id in ${sql(ids)}`
    : [];
  const all = await latestTradelines(ctx.user.id);
  const failed = await sql<Array<{ id: string; bureau: string; parser_error: string | null; pulled_at: Date }>>`
    select distinct on (bureau_slot) id, bureau, parser_error, pulled_at from app.reports
    where user_id = ${ctx.user.id} and deleted_at is null and (parser_status = 'failed' or bureau = 'unknown_detected')
    order by bureau_slot, pulled_at desc`;

  const bureaus = BUREAUS.map((b) => {
    const r = reportsRows.find((x) => x.bureau === b);
    const items = all.filter((t) => t.report_id === r?.id);
    return {
      bureau: b,
      name: bureauName(b),
      report_id: r?.id ?? null,
      report_date: r?.report_date ? formatDate(r.report_date) : null,
      uploaded_on: r ? formatDate(r.pulled_at.toISOString().slice(0, 10)) : null,
      total_accounts: items.filter((t) => !['personal_info_error', 'hard_inquiry'].includes(t.item_category)).length,
      negative_count: items.filter((t) => t.is_negative).length,
      status: r?.parser_status ?? null,
    };
  });

  const groups = new Map<string, TradelineRow[]>();
  for (const t of all.filter((x) => x.is_negative || x.item_category === 'personal_info_error')) {
    const key = t.group_key;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const items = [];
  for (const [key, ts] of groups) {
    const first = ts[0];
    const tradelines = [];
    for (const t of ts) {
      tradelines.push({
        id: t.id,
        bureau: t.bureau,
        bureau_name: bureauName(t.bureau),
        review_status: t.user_review_status,
        fields: await tradelineFields(t),
        personal_value: t.personal_value_enc ? await decryptField(t.personal_value_enc) : null,
        check_needed: t.user_review_status === 'unreviewed' && Number(t.parser_confidence) < LOW_CONFIDENCE,
      });
    }
    const cat = displayCategory(first);
    items.push({
      key,
      category: cat,
      category_label: CATEGORY_LABELS[cat] ?? CATEGORY_LABELS.other_negative,
      title: titleCase(first.collector_name ?? first.creditor_name),
      subtitle: first.collector_name && first.creditor_name !== first.collector_name ? `Original creditor: ${titleCase(first.creditor_name)}` : null,
      is_negative: ts.some((t) => t.is_negative),
      personal_kind: first.flags.find((f) => ['name', 'address', 'employer'].includes(f)) ?? null,
      bureaus: ts.map((t) => bureauName(t.bureau)),
      review_status: first.user_review_status,
      check_needed: tradelines.some((t) => t.check_needed),
      requires_support: first.requires_support_review,
      tradelines,
    });
  }
  items.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
  const negatives = items.filter((i) => i.is_negative && i.category !== 'personal_info_error');
  const scored = reportsRows.filter((r) => r.score_on_report);
  return c.json({
    bureaus,
    summary: {
      negative_items: negatives.length,
      reports: reportsRows.length,
      text: reportsRows.length
        ? `We found ${negatives.length} ${negatives.length === 1 ? 'item that may be hurting your credit' : 'items that may be hurting your credit'} across ${reportsRows.length} ${reportsRows.length === 1 ? 'report' : 'reports'}.`
        : null,
    },
    items: items.filter((i) => i.is_negative || i.category === 'personal_info_error'),
    scores: scored.map((r) => ({ bureau: bureauName(r.bureau), score: r.score_on_report, note: r.score_source_note })),
    needs_attention: failed.map((f) => ({ report_id: f.id, bureau: f.bureau, error: f.parser_error })),
    education: 'Not everything negative is disputable. Accurate, on-time-verified information generally can’t be removed early — but you have the right to dispute anything you believe is inaccurate, incomplete, or that you don’t recognize.',
  });
});

const CORRECTABLE: Record<string, (v: string) => Record<string, unknown> | null> = {
  creditor_name: (v) => (v.trim().length >= 2 && v.length <= 80 ? { creditor_name: v.trim() } : null),
  collector_name: (v) => (v.trim().length >= 2 && v.length <= 80 ? { collector_name: v.trim() } : null),
  status_text: (v) => (v.trim().length >= 2 && v.length <= 120 ? { status_text: v.trim() } : null),
  balance: (v) => {
    const cents = parseMoney(v);
    return cents === null || cents < 0 ? null : { balance_cents: cents };
  },
  original_amount: (v) => {
    const cents = parseMoney(v);
    return cents === null || cents < 0 ? null : { original_amount_cents: cents };
  },
  account_number_masked: (v) => {
    const m = maskAccount(v.length === 4 ? `XXXX${v}` : v);
    return m ? { account_number_masked: m.masked } : null;
  },
  date_opened: (v) => (isISODate(v) ? { date_opened: v } : parseDate(v) ? { date_opened: parseDate(v)!.date } : null),
  date_of_first_delinquency: (v) => (isISODate(v) ? { date_of_first_delinquency: v } : parseDate(v) ? { date_of_first_delinquency: parseDate(v)!.date } : null),
  inquiry_date: (v) => (isISODate(v) ? { inquiry_date: v } : null),
};

reports.patch('/tradelines/:id', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const b = await body(c);
  const [t] = await sql<TradelineRow[]>`select * from app.tradelines where id = ${c.req.param('id')} and user_id = ${ctx.user.id}`;
  if (!t) throw new ApiError(404, 'not_found', 'Item not found.');
  const corrections = (b.corrections ?? {}) as Record<string, string>;
  const updates: Record<string, unknown> = {};
  const audit_: Record<string, unknown> = { ...(t.user_corrected_fields ?? {}) };
  const fc = { ...(t.field_confidence ?? {}) };
  for (const [field, raw] of Object.entries(corrections)) {
    const fn = CORRECTABLE[field];
    if (!fn) throw new ApiError(400, 'invalid_field', `That field can’t be edited.`);
    const parsed = fn(String(raw ?? ''));
    if (!parsed) throw new ApiError(400, 'invalid_value', `Check the value for ${FIELD_LABELS[field] ?? field}.`, { field });
    Object.assign(updates, parsed);
    const column = Object.keys(parsed)[0] as keyof TradelineRow;
    audit_[field] = { parsed: t[column] ?? null, corrected: parsed[column], at: new Date().toISOString() };
    fc[field] = 1;
  }
  let review = t.user_review_status;
  const requested = b.review_status as string | undefined;
  if (requested) {
    if (!['confirmed', 'marked_accurate', 'marked_not_recognized', 'unreviewed'].includes(requested)) throw new ApiError(400, 'invalid_status', 'Unknown action.');
    review = requested;
  } else if (Object.keys(updates).length) {
    review = 'corrected';
  }
  // Reviewing (confirm or correct) clears the "Check this" state for every field on this item.
  const confidence = review === 'unreviewed' ? Math.min(1, ...Object.values(fc).map(Number)) : Math.max(Number(t.parser_confidence), LOW_CONFIDENCE);
  const applyToGroup = b.apply_to_group === true && requested && requested !== 'confirmed';
  const negative = t.item_category === 'personal_info_error' ? review === 'marked_not_recognized' : t.is_negative;
  const ids = applyToGroup
    ? (await sql<Array<{ id: string }>>`select id from app.tradelines where user_id = ${ctx.user.id} and group_key = ${t.group_key}`).map((r) => r.id)
    : [t.id];
  await sql`
    update app.tradelines set
      creditor_name = ${(updates.creditor_name as string) ?? t.creditor_name},
      collector_name = ${(updates.collector_name as string) ?? t.collector_name},
      status_text = ${(updates.status_text as string) ?? t.status_text},
      balance_cents = ${(updates.balance_cents as number) ?? t.balance_cents},
      original_amount_cents = ${(updates.original_amount_cents as number) ?? t.original_amount_cents},
      account_number_masked = ${(updates.account_number_masked as string) ?? t.account_number_masked},
      date_opened = ${((updates.date_opened as string) ?? t.date_opened)}::date,
      date_of_first_delinquency = ${((updates.date_of_first_delinquency as string) ?? t.date_of_first_delinquency)}::date,
      inquiry_date = ${((updates.inquiry_date as string) ?? t.inquiry_date)}::date,
      user_corrected_fields = ${Object.keys(audit_).length ? sql.json(audit_ as never) : null},
      field_confidence = ${sql.json(fc as never)},
      parser_confidence = ${confidence},
      user_review_status = ${review},
      is_negative = ${negative}
    where id = ${t.id}`;
  if (ids.length > 1) {
    await sql`update app.tradelines set user_review_status = ${review}, is_negative = case when item_category = 'personal_info_error' then ${negative} else is_negative end,
              parser_confidence = greatest(parser_confidence, ${LOW_CONFIDENCE}) where id in ${sql(ids)} and id <> ${t.id}`;
  }
  if (updates.creditor_name || updates.collector_name || updates.account_number_masked) {
    const [fresh] = await sql<TradelineRow[]>`select * from app.tradelines where id = ${t.id}`;
    await sql`update app.tradelines set group_key = ${groupKey(fresh as never)} where id = ${t.id}`;
  }
  return c.json({ ok: true, review_status: review });
});

// ------------------------------------------------------------------------------------------------
// Item Picker (Screen 4)
// ------------------------------------------------------------------------------------------------
reports.get('/picker', async (c) => {
  const ctx = await loadCtx(c);
  const all = await latestTradelines(ctx.user.id);
  const sql = db();
  const open = await sql<Array<{ tradeline_id: string; strategy: string; status: string }>>`
    select tradeline_id, strategy, status from app.disputes where user_id = ${ctx.user.id} and deleted_at is null
      and status not in ('closed_removed', 'closed_verified', 'closed_no_response')`;
  const groups = new Map<string, TradelineRow[]>();
  for (const t of all.filter((x) => x.is_negative)) groups.set(t.group_key, [...(groups.get(t.group_key) ?? []), t]);
  const items = [...groups.entries()].map(([key, ts]) => {
    const first = ts[0];
    const item = { item_category: first.item_category as never, user_review_status: first.user_review_status as never, flags: first.flags };
    const rec = recommend(item);
    const allowed = allowedStrategies(item);
    const bureaus = ts.map((t) => bureauName(t.bureau));
    const inProgress = open.filter((d) => ts.some((t) => t.id === d.tradeline_id));
    return {
      key,
      title: titleCase(first.collector_name ?? first.creditor_name),
      subtitle: [
        first.collector_name && first.creditor_name !== first.collector_name ? `Original creditor: ${titleCase(first.creditor_name)}` : null,
        last4(first.account_number_masked) ? `ending in ${last4(first.account_number_masked)}` : null,
        balanceLabel(first.balance_cents),
      ].filter(Boolean).join(' · '),
      category: displayCategory(first),
      category_label: CATEGORY_LABELS[displayCategory(first)] ?? CATEGORY_LABELS.other_negative,
      status_text: first.status_text,
      bureaus,
      cross_bureau_note: bureaus.length > 1
        ? `This ${first.item_category === 'collection' ? 'collection' : 'item'} appears on ${bureaus.slice(0, -1).join(', ')} and ${bureaus.at(-1)}. Bureau disputes are one letter per bureau — that’s how bureau disputes work.`
        : null,
      dimmed: first.user_review_status === 'marked_accurate',
      prioritized: first.user_review_status === 'marked_not_recognized',
      check_needed: ts.some((t) => t.user_review_status === 'unreviewed' && Number(t.parser_confidence) < LOW_CONFIDENCE),
      requires_support: first.requires_support_review,
      in_progress: inProgress.map((d) => ({ strategy: d.strategy, status: d.status })),
      recommendation: {
        strategy: rec.strategy,
        label: rec.strategy ? STRATEGY_LABELS[rec.strategy] : 'Talk to support first',
        then: rec.thenStrategy ? STRATEGY_LABELS[rec.thenStrategy] : null,
        why: rec.why,
        reason_code: rec.reasonCode,
      },
      options: allowed.map((s) => ({ strategy: s, label: STRATEGY_LABELS[s], tradeoff: STRATEGY_TRADEOFFS[s], letters: letterCount(s, ts.length) })),
      reasons: (['not_mine', 'wrong_balance', 'wrong_dates', 'wrong_status', 'duplicate', 'incomplete', 'inaccurate'] as ReasonCode[])
        .concat(first.item_category === 'hard_inquiry' ? ['unauthorized_inquiry'] : [])
        .map((r) => ({ code: r, label: REASON_LABELS[r] })),
    };
  });
  items.sort((a, b) => Number(b.prioritized) - Number(a.prioritized) || Number(a.dimmed) - Number(b.dimmed) || CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category));
  return c.json({
    banner: 'Dispute only what you believe is inaccurate, not yours, incomplete, or unverified. Disputing accurate information as if it were false can backfire and wastes your dispute.',
    items,
  });
});

reports.post('/picker/draft', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body<{ selections?: Selection[] }>(c);
  const selections = Array.isArray(b.selections) ? b.selections : [];
  if (!selections.length) throw new ApiError(400, 'nothing_selected', 'Choose at least one item to dispute.');
  if (selections.length > 40) throw new ApiError(400, 'too_many', 'Choose up to 40 items at a time.');
  const sql = db();
  const result = await sql.begin((tx) => createDisputes(tx as never, ctx, selections));
  return c.json(result);
});

export { STRATEGY_LABELS, fullName };
