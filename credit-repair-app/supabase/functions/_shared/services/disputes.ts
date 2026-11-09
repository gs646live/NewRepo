// Disputes, letters and the proof-of-work timeline.

import { audit, type Db } from '../db.ts';
import { decryptField, decryptJson, encryptField, encryptJson } from '../crypto.ts';
import { addDays, compareDates, dateInZone, formatDate, formatMonthDay, isISODate, type ISODate, todayInZone } from '../dates.ts';
import {
  canRecordOutcome,
  computeBureauDeadlines,
  countdown,
  NON_BUREAU_CHECKIN_DAYS,
  OUTCOMES_BY_STRATEGY,
  type OutcomeType,
  recipientTypeFor,
  round2Availability,
  type Strategy,
  statusAfterOutcome,
  SUPPORT_NUDGE_ROUND,
} from '../deadlines.ts';
import { addressId, BUREAU_ADDRESS_BOOK, type Bureau, bureauName } from '../bureaus.ts';
import {
  cleanUserText,
  letterExplainer,
  mailingChecklist,
  type MergeData,
  type MissingField,
  renderTemplate,
  TEMPLATE_LABELS,
  TEMPLATE_VERSION,
  templateForStrategy,
  templateNotices,
  type TemplateOptions,
  type TemplateType,
} from '../templates.ts';
import { allowedStrategies, type ReasonCode, reasonSuggestion, recommend, STRATEGY_LABELS } from '../strategy.ts';
import { dobLabel, fullName, type Profile, type UserRow } from '../profile.ts';
import { formatMoney } from '../billing.ts';
import { recordFirstService, userEntitlements } from './billing.ts';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

export interface Ctx {
  user: UserRow;
  profile: Profile;
  today: ISODate;
  now: Date;
}

export interface TradelineRow {
  id: string;
  report_id: string;
  user_id: string;
  bureau: Bureau;
  creditor_name: string;
  collector_name: string | null;
  account_number_masked: string | null;
  account_type: string;
  item_category: string;
  is_negative: boolean;
  status_text: string | null;
  balance_cents: number | null;
  original_amount_cents: number | null;
  date_opened: ISODate | null;
  date_of_first_delinquency: ISODate | null;
  last_reported_date: ISODate | null;
  late_payment_history: Record<string, number> | null;
  inquiry_date: ISODate | null;
  creditor_address_enc: string | null;
  personal_value_enc: string | null;
  parser_confidence: number;
  field_confidence: Record<string, number>;
  flags: string[];
  group_key: string;
  user_review_status: string;
  user_corrected_fields: Record<string, unknown> | null;
  dispute_reason_user_text: string | null;
  requires_support_review: boolean;
}

export interface DisputeRow {
  id: string;
  user_id: string;
  tradeline_id: string;
  recipient_type: 'bureau' | 'collector' | 'creditor';
  recipient_name: string;
  recipient_address_id: string | null;
  recipient_address_enc: string | null;
  strategy: Strategy;
  reason_code: ReasonCode | null;
  template_options: Record<string, unknown>;
  status: string;
  current_round: number;
  mailed_date: ISODate | null;
  delivery_allowance_days: number;
  received_estimate_date: ISODate | null;
  delivered_date: ISODate | null;
  response_due_date: ISODate | null;
  original_response_due_date: ISODate | null;
  grace_end_date: ISODate | null;
  mail_method: string | null;
  mail_tracking_number: string | null;
  created_at: Date;
}

export interface LetterRow {
  id: string;
  dispute_id: string;
  round_number: number;
  version: number;
  superseded_at: Date | null;
  template_type: TemplateType;
  template_version: string;
  rendered_body_enc: string;
  merge_snapshot_enc: string;
  user_edited_reason: boolean;
  pdf_ref_enc: string | null;
  generated_at: Date;
  exported_at: Date | null;
  mailed_confirmed_at: Date | null;
}

export const LOW_CONFIDENCE = 0.8;

const OPEN_STATUSES = ['draft', 'ready_to_mail', 'mailed', 'awaiting_response', 'outcome_recorded', 'round2_available'];
export const IN_DISPUTE_STATUSES = ['mailed', 'awaiting_response', 'outcome_recorded', 'round2_available'];

export async function getTradeline(q: Db, userId: string, id: string): Promise<TradelineRow> {
  const [t] = await q<TradelineRow[]>`select * from app.tradelines where id = ${id} and user_id = ${userId}`;
  if (!t) throw new ApiError(404, 'not_found', 'That item could not be found.');
  return t;
}

export async function getDispute(q: Db, userId: string, id: string): Promise<DisputeRow> {
  const [d] = await q<DisputeRow[]>`select * from app.disputes where id = ${id} and user_id = ${userId} and deleted_at is null`;
  if (!d) throw new ApiError(404, 'not_found', 'That dispute could not be found.');
  return d;
}

export async function currentLetter(q: Db, disputeId: string, round?: number): Promise<LetterRow | null> {
  const rows = round
    ? await q<LetterRow[]>`select * from app.letters where dispute_id = ${disputeId} and round_number = ${round}
                           and superseded_at is null and deleted_at is null`
    : await q<LetterRow[]>`select * from app.letters where dispute_id = ${disputeId} and superseded_at is null
                           and deleted_at is null order by round_number desc limit 1`;
  return rows[0] ?? null;
}

async function event(q: Db, d: Pick<DisputeRow, 'id' | 'user_id'>, round: number, type: string, date: ISODate | null, data: Record<string, unknown> = {}) {
  await q`insert into app.dispute_events (dispute_id, user_id, round_number, event_type, event_date, data)
          values (${d.id}, ${d.user_id}, ${round}, ${type}, ${date}::date, ${q.json(data as never)})`;
}

// ------------------------------------------------------------------------------------------------
// Formatting helpers
// ------------------------------------------------------------------------------------------------
export function last4(masked: string | null): string | null {
  const m = /(\d{4})$/.exec(masked ?? '');
  return m ? m[1] : null;
}

export function balanceLabel(cents: number | null): string | null {
  if (cents === null || cents === undefined) return null;
  return cents % 100 === 0 ? formatMoney(cents).replace(/\.00$/, '') : formatMoney(cents);
}

export function openedLabel(d: ISODate | null): string | null {
  if (!d) return null;
  if (d.endsWith('-01')) {
    const [y, m] = d.split('-').map(Number);
    return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`;
  }
  return formatDate(d);
}

export function itemLabel(t: Pick<TradelineRow, 'creditor_name' | 'collector_name' | 'account_number_masked'>): string {
  const name = t.collector_name ?? t.creditor_name;
  const l4 = last4(t.account_number_masked);
  return l4 ? `the ${name} account ending in ${l4}` : `the ${name} item`;
}

export function shortItem(t: Pick<TradelineRow, 'creditor_name' | 'collector_name' | 'account_number_masked'>): string {
  const name = t.collector_name ?? t.creditor_name;
  const l4 = last4(t.account_number_masked);
  return l4 ? `${titleCase(name)} ····${l4}` : titleCase(name);
}

export function titleCase(s: string): string {
  if (s !== s.toUpperCase()) return s;
  return s
    .split(/(\s+|\/)/)
    .map((w) => (/^[A-Z]{1,2}$/.test(w) || /^(USA|LLC|INC|SPV|III|CORP|FSB)$/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase()))
    .join('');
}

const REASON_PHRASES: Record<ReasonCode, string> = {
  not_mine: 'not mine',
  wrong_balance: 'reporting the wrong balance',
  wrong_dates: 'reporting the wrong dates',
  wrong_status: 'reporting the wrong status',
  duplicate: 'a duplicate',
  incomplete: 'incomplete',
  unauthorized_inquiry: 'an inquiry I did not authorize',
  personal_info: 'personal information that is not mine',
  failed_validation: 'a debt the collector did not validate',
  inaccurate: 'inaccurate or incomplete',
};

function addressLines(raw: string | null): string[] | null {
  if (!raw) return null;
  const parts = raw.split(/\n|,(?=\s*[A-Za-z .'-]+,?\s+[A-Z]{2}\s+\d{5})/).map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts : null;
}

// ------------------------------------------------------------------------------------------------
// Merge data
// ------------------------------------------------------------------------------------------------
async function roundFacts(q: Db, d: DisputeRow, round: number) {
  const [mailed] = await q<Array<{ event_date: ISODate; data: Record<string, string> }>>`
    select event_date, data from app.dispute_events
    where dispute_id = ${d.id} and round_number = ${round} and event_type = 'mailed' order by id desc limit 1`;
  const [outcome] = await q<Array<{ outcome_type: OutcomeType; outcome_date: ISODate }>>`
    select outcome_type, outcome_date from app.outcomes where dispute_id = ${d.id} and round_number = ${round}
    order by recorded_at desc limit 1`;
  return { mailed, outcome };
}

export async function mergeFor(q: Db, ctx: Ctx, d: DisputeRow, t: TradelineRow, round: number) {
  const p = ctx.profile;
  const opts = (d.template_options ?? {}) as Record<string, unknown>;
  const type = templateForStrategy(d.strategy, round);
  const isCollection = !!t.collector_name;
  const data: MergeData = {
    consumer_full_name: fullName(p) || null,
    consumer_address_line1: p.addressLine1,
    consumer_address_line2: p.addressLine2,
    consumer_city: p.city,
    consumer_state: p.state,
    consumer_zip: p.zip,
    consumer_dob: dobLabel(p),
    consumer_ssn_last4: p.ssnLast4,
    date_today: formatDate(ctx.today),
    account_last4: last4(t.account_number_masked),
    item_status: t.status_text,
    item_balance: balanceLabel(t.balance_cents),
    date_opened: openedLabel(t.date_opened),
    date_of_first_delinquency: openedLabel(t.date_of_first_delinquency),
  };
  if (d.recipient_type === 'bureau') {
    const bureau = (d.recipient_address_id ?? '').split('@')[0] as Bureau;
    const book = BUREAU_ADDRESS_BOOK[bureau];
    data.bureau_name = book?.name ?? null;
    data.bureau_address_block = book?.lines ?? null;
    data.creditor_name = isCollection && t.creditor_name !== t.collector_name
      ? `${t.collector_name} (original creditor: ${t.creditor_name})`
      : t.collector_name ?? t.creditor_name;
  } else {
    const userAddress = await decryptJson<string[]>(d.recipient_address_enc);
    const parsed = addressLines(await decryptField(t.creditor_address_enc));
    const lines = userAddress ?? parsed;
    data.creditor_name = t.creditor_name;
    if (d.recipient_type === 'collector') {
      data.collector_name = d.recipient_name;
      data.collector_address_block = lines;
    } else {
      data.creditor_address_block = lines;
    }
  }
  const reasonText = typeof opts.reason_text === 'string' && opts.reason_text
    ? opts.reason_text
    : t.dispute_reason_user_text ?? reasonSuggestion((d.reason_code ?? 'inaccurate') as ReasonCode);
  data.dispute_reason_user_words = reasonText;
  if (typeof opts.offer_amount_cents === 'number') data.offer_amount = balanceLabel(opts.offer_amount_cents);
  if (typeof opts.validation_letter_date === 'string' && isISODate(opts.validation_letter_date)) {
    data.validation_letter_date = formatDate(opts.validation_letter_date);
  }

  const options: TemplateOptions = {
    enclosing_id_documents: opts.enclosing_id_documents !== false,
    validation_source: (opts.validation_source as TemplateOptions['validation_source']) ?? 'report',
    validation_basis: (opts.validation_basis as TemplateOptions['validation_basis']) ?? 'not_recognized',
    goodwill_story: (opts.goodwill_story as string) ?? undefined,
    goodwill_since_then: (opts.goodwill_since_then as string) ?? undefined,
    p4d_option: opts.p4d_option as TemplateOptions['p4d_option'],
    cnd_mode: opts.cnd_mode as TemplateOptions['cnd_mode'],
    cnd_paired_with_validation: !!opts.cnd_paired_with_validation,
  };

  if (round > 1) {
    const prev = await roundFacts(q, d, round - 1);
    const outcome = prev.outcome?.outcome_type;
    options.round1_outcome = outcome === 'verified' || outcome === 'changed_partial' || outcome === 'no_response' ? outcome : undefined;
    options.round2_whats_new = (opts.round2_whats_new as string) ?? undefined;
    data.round1_mailed_date = prev.mailed?.event_date ? formatDate(prev.mailed.event_date) : null;
    data.round1_received_estimate_date = prev.mailed?.data?.received_estimate ? formatDate(prev.mailed.data.received_estimate) : null;
    const reason = REASON_PHRASES[(d.reason_code ?? 'inaccurate') as ReasonCode] ?? 'inaccurate or incomplete';
    const disputed = `In that letter I disputed ${itemLabel(t).replace(/^the /, 'the ')} as ${reason}`;
    data.round1_summary = outcome === 'verified'
      ? `${disputed}. You responded on ${formatDate(prev.outcome!.outcome_date)} that it was verified.`
      : outcome === 'changed_partial'
      ? `${disputed}. You responded on ${formatDate(prev.outcome!.outcome_date)} with a partial change, and the item is still reported.`
      : `${disputed}, and I have received no response.`;
  }
  return { type, data, options };
}

// ------------------------------------------------------------------------------------------------
// Letter generation (L1, L2, T1, S2 trigger)
// ------------------------------------------------------------------------------------------------
export type GenerateResult =
  | { ok: true; letterId: string; firstService: boolean; purchaseRequired: boolean }
  | { ok: false; missing: MissingField[] };

export async function assertCanCreate(q: Db, ctx: Ctx) {
  const ent = await userEntitlements(q, ctx.user, ctx.today);
  if (!ent.canCreate) {
    throw new ApiError(403, ent.reason === 'onboarding' ? 'onboarding_incomplete' : 'plan_inactive',
      ent.reason === 'onboarding'
        ? 'Finish signing up — your rights, your contract and your plan — before drafting letters.'
        : 'Your plan is cancelled, so new letters can’t be created. You can still view and export everything you have.');
  }
}

/** Rule T1: no letter from an unchecked low-confidence item. */
export function t1Blocked(t: TradelineRow): boolean {
  return t.user_review_status === 'unreviewed' && Number(t.parser_confidence) < LOW_CONFIDENCE;
}

export async function generateLetter(q: Db, ctx: Ctx, disputeId: string, round?: number): Promise<GenerateResult> {
  const d = await getDispute(q, ctx.user.id, disputeId);
  const r = round ?? d.current_round;
  const t = await getTradeline(q, ctx.user.id, d.tradeline_id);
  await assertCanCreate(q, ctx);
  if (t1Blocked(t)) {
    throw new ApiError(409, 'check_item_first', 'Some details on this item were hard to read. Check them against your report on the analysis screen first.');
  }
  if (t.requires_support_review) {
    throw new ApiError(409, 'support_first', 'Bankruptcies, foreclosures and repossessions are complex. Talk to our support team before disputing.');
  }
  const existing = await currentLetter(q, d.id, r);
  if (existing?.mailed_confirmed_at) throw new ApiError(409, 'letter_locked', 'This letter was mailed, so it is locked as your record.');

  const { type, data, options } = await mergeFor(q, ctx, d, t, r);
  const rendered = renderTemplate(type, data, options);
  if (!rendered.ok) {
    if (d.status === 'ready_to_mail' && r === d.current_round && !existing) await q`update app.disputes set status = 'draft' where id = ${d.id}`;
    return { ok: false, missing: rendered.missing };
  }
  const snapshot = {
    data,
    options,
    template_type: type,
    template_version: TEMPLATE_VERSION,
    recipient: { type: d.recipient_type, name: d.recipient_name, address_id: d.recipient_address_id },
  };
  const at = ctx.now;
  if (existing) await q`update app.letters set superseded_at = ${at} where id = ${existing.id}`;
  const [letter] = await q<LetterRow[]>`
    insert into app.letters (dispute_id, user_id, round_number, version, template_type, template_version, rendered_body_enc,
                             merge_snapshot_enc, user_edited_reason, generated_at)
    values (${d.id}, ${ctx.user.id}, ${r}, ${(existing?.version ?? 0) + 1}, ${type}, ${TEMPLATE_VERSION},
            ${(await encryptField(rendered.text))!}, ${(await encryptJson(snapshot))!}, ${!!(d.template_options as Record<string, unknown>)?.reason_edited},
            ${at})
    returning *`;
  await event(q, d, r, existing ? 'letter_updated' : 'letter_created', ctx.today, { letter_id: letter.id, version: letter.version, template: TEMPLATE_LABELS[type].code });
  if (r === d.current_round && ['draft', 'ready_to_mail'].includes(d.status)) {
    await q`update app.disputes set status = 'ready_to_mail' where id = ${d.id}`;
  }
  const billing = await recordFirstService(q, ctx.user, at);
  return { ok: true, letterId: letter.id, firstService: billing.firstTime, purchaseRequired: billing.purchaseRequired };
}

// ------------------------------------------------------------------------------------------------
// Item Picker → disputes
// ------------------------------------------------------------------------------------------------
export interface Selection {
  group_key: string;
  strategy: Strategy;
  reason_code?: ReasonCode | null;
}

export async function latestReportIds(q: Db, userId: string): Promise<string[]> {
  const rows = await q<Array<{ id: string }>>`
    select distinct on (bureau) id from app.reports
    where user_id = ${userId} and deleted_at is null and parser_status in ('parsed', 'needs_review')
      and bureau <> 'unknown_detected'
    order by bureau, report_date desc nulls last, pulled_at desc`;
  return rows.map((r) => r.id);
}

export async function groupTradelines(q: Db, userId: string, groupKey: string): Promise<TradelineRow[]> {
  const reports = await latestReportIds(q, userId);
  if (!reports.length) return [];
  return await q<TradelineRow[]>`
    select * from app.tradelines where user_id = ${userId} and group_key = ${groupKey} and report_id in ${q(reports)}
    order by bureau`;
}

export async function createDisputes(q: Db, ctx: Ctx, selections: Selection[]) {
  await assertCanCreate(q, ctx);
  const created: Array<{ dispute_id: string; recipient: string }> = [];
  for (const sel of selections) {
    const group = await groupTradelines(q, ctx.user.id, sel.group_key);
    if (!group.length) throw new ApiError(404, 'not_found', 'One of the selected items is no longer on your latest reports.');
    const first = group[0];
    if (!group.some((t) => t.is_negative)) throw new ApiError(400, 'not_negative', 'Only items flagged on your report can be disputed.');
    const allowed = allowedStrategies({ item_category: first.item_category as never, user_review_status: first.user_review_status as never, flags: first.flags });
    if (!allowed.includes(sel.strategy)) {
      throw new ApiError(400, 'strategy_not_allowed',
        first.requires_support_review
          ? 'This item needs a conversation with support first.'
          : first.user_review_status === 'marked_accurate' && sel.strategy === 'inaccuracy_dispute'
          ? 'You marked this item as accurate, so it can’t be disputed as wrong. If something on it is actually wrong, undo “This is accurate” first.'
          : 'That letter type doesn’t fit this item.');
    }
    const blocked = group.find(t1Blocked);
    if (blocked) throw new ApiError(409, 'check_item_first', `Check the details of ${shortItem(blocked)} against your report first — some were hard to read.`);
    const reason = sel.strategy === 'inaccuracy_dispute' ? (sel.reason_code ?? recommend(first as never).reasonCode ?? 'inaccurate') : null;
    const recipientType = recipientTypeFor(sel.strategy);
    const targets = recipientType === 'bureau' ? group : [first];
    for (const t of targets) {
      const recipientName = recipientType === 'bureau' ? bureauName(t.bureau) : recipientType === 'collector' ? (t.collector_name ?? t.creditor_name) : t.creditor_name;
      const [dup] = await q<Array<{ id: string }>>`
        select id from app.disputes where user_id = ${ctx.user.id} and tradeline_id = ${t.id} and strategy = ${sel.strategy}
          and recipient_type = ${recipientType} and status in ${q(OPEN_STATUSES)} and deleted_at is null limit 1`;
      if (dup) {
        created.push({ dispute_id: dup.id, recipient: recipientName });
        continue;
      }
      const [d] = await q<Array<{ id: string }>>`
        insert into app.disputes (user_id, tradeline_id, recipient_type, recipient_name, recipient_address_id, strategy, reason_code,
                                  template_options, status)
        values (${ctx.user.id}, ${t.id}, ${recipientType}, ${recipientName},
                ${recipientType === 'bureau' ? addressId(t.bureau) : null}, ${sel.strategy}, ${reason},
                ${q.json({} as never)}, 'draft')
        returning id`;
      created.push({ dispute_id: d.id, recipient: recipientName });
    }
  }
  const results = [];
  let purchaseRequired = false;
  let firstService = false;
  for (const c of created) {
    const r = await generateLetter(q, ctx, c.dispute_id);
    if (r.ok) {
      purchaseRequired ||= r.purchaseRequired;
      firstService ||= r.firstService;
    }
    results.push({ ...c, letter_id: r.ok ? r.letterId : null, missing: r.ok ? [] : r.missing });
  }
  await audit(q, { actor: 'user', actorId: ctx.user.id, userId: ctx.user.id, action: 'letters.drafted', meta: { count: results.length } });
  return { disputes: results, first_service: firstService, purchase_required: purchaseRequired };
}

// ------------------------------------------------------------------------------------------------
// Letter edits (bounded) → new version
// ------------------------------------------------------------------------------------------------
const OPTION_KEYS = [
  'enclosing_id_documents', 'validation_source', 'validation_basis', 'goodwill_since_then', 'p4d_option', 'cnd_mode',
  'cnd_paired_with_validation', 'validation_letter_date',
];

export async function updateLetterInputs(q: Db, ctx: Ctx, disputeId: string, input: Record<string, unknown>) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  const opts: Record<string, unknown> = { ...(d.template_options ?? {}) };
  for (const key of ['reason_text', 'goodwill_story', 'round2_whats_new'] as const) {
    if (input[key] !== undefined) {
      const clean = cleanUserText(input[key]);
      if (!clean.ok) throw new ApiError(400, 'invalid_text', clean.message, { field: key });
      opts[key] = clean.value;
      if (key === 'reason_text') opts.reason_edited = true;
    }
  }
  for (const key of OPTION_KEYS) if (input[key] !== undefined) opts[key] = input[key];
  if (input.goodwill_since_then !== undefined) {
    const clean = cleanUserText(input.goodwill_since_then);
    if (!clean.ok) throw new ApiError(400, 'invalid_text', clean.message, { field: 'goodwill_since_then' });
    opts.goodwill_since_then = clean.value;
  }
  if (input.offer_amount !== undefined) {
    const n = Number(String(input.offer_amount).replace(/[$,\s]/g, ''));
    if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) throw new ApiError(400, 'invalid_amount', 'Enter the amount in dollars, for example 600.');
    opts.offer_amount_cents = Math.round(n * 100);
  }
  if (input.validation_letter_date !== undefined && input.validation_letter_date !== null && !isISODate(input.validation_letter_date)) {
    throw new ApiError(400, 'invalid_date', 'Choose the date you sent your validation request.');
  }
  let addressEnc = d.recipient_address_enc;
  if (input.recipient_address !== undefined) {
    if (d.recipient_type === 'bureau') throw new ApiError(400, 'bureau_address_locked', 'Bureau addresses come from our address book and can’t be edited.');
    const lines = String(input.recipient_address).split('\n').map((l) => l.replace(/[{}[\]<>]/g, '').trim()).filter(Boolean);
    if (lines.length < 2 || lines.length > 5 || lines.some((l) => l.length > 80)) {
      throw new ApiError(400, 'invalid_address', 'Enter the mailing address on 2 to 5 lines — street or P.O. box, then city, state and ZIP.');
    }
    addressEnc = await encryptJson(lines);
  }
  if (d.status !== 'draft' && d.status !== 'ready_to_mail' && d.status !== 'round2_available') {
    throw new ApiError(409, 'letter_locked', 'This letter was mailed, so it is locked as your record.');
  }
  await q`update app.disputes set template_options = ${q.json(opts as never)}, recipient_address_enc = ${addressEnc} where id = ${d.id}`;
  const round = d.status === 'round2_available' ? d.current_round + 1 : d.current_round;
  if (d.status === 'round2_available' && !(await currentLetter(q, d.id, round))) {
    return { ok: false, missing: [] } as GenerateResult;
  }
  return await generateLetter(q, ctx, d.id, round);
}

// ------------------------------------------------------------------------------------------------
// Mailing (R1), tracking, outcomes (O1/O2), rounds (R2)
// ------------------------------------------------------------------------------------------------
export async function markMailed(q: Db, ctx: Ctx, letterId: string, input: { mailed_date?: string; mail_method?: string; tracking_number?: string }) {
  const [letter] = await q<LetterRow[]>`select * from app.letters where id = ${letterId} and user_id = ${ctx.user.id} and deleted_at is null`;
  if (!letter) throw new ApiError(404, 'not_found', 'That letter could not be found.');
  if (letter.superseded_at) throw new ApiError(409, 'old_version', 'This is an older version of the letter. Open the current one to mark it as mailed.');
  if (letter.mailed_confirmed_at) throw new ApiError(409, 'already_mailed', 'This letter is already marked as mailed.');
  if (!letter.exported_at) throw new ApiError(409, 'export_first', 'Download, print, or share the letter before marking it as mailed.');
  const d = await getDispute(q, ctx.user.id, letter.dispute_id);
  const ent = await userEntitlements(q, ctx.user, ctx.today);
  if (!ent.canTrack) throw new ApiError(403, 'plan_inactive', 'Your plan is cancelled, so new mailings can’t be tracked.');
  const mailed = input.mailed_date ?? ctx.today;
  if (!isISODate(mailed)) throw new ApiError(400, 'invalid_date', 'Choose the date you mailed the letter.');
  const generatedOn = dateInZone(letter.generated_at, ctx.user.timezone);
  if (compareDates(mailed, ctx.today) > 0) throw new ApiError(400, 'future_date', 'The mailing date can’t be in the future.');
  if (compareDates(mailed, generatedOn) < 0) throw new ApiError(400, 'too_early', 'The mailing date can’t be before the letter was created.');
  const method = input.mail_method ?? 'certified_return_receipt';
  if (!['certified_return_receipt', 'certified', 'first_class', 'other'].includes(method)) throw new ApiError(400, 'invalid_method', 'Choose how you mailed it.');
  const tracking = input.tracking_number ? String(input.tracking_number).replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || null : null;
  const round = letter.round_number;

  await q`update app.letters set mailed_confirmed_at = ${ctx.now} where id = ${letter.id}`;
  let due: ISODate | null = null;
  if (d.recipient_type === 'bureau') {
    const dl = computeBureauDeadlines({ mailedDate: mailed, deliveryAllowanceDays: d.delivery_allowance_days });
    due = dl.responseDue;
    await q`
      update app.disputes set current_round = ${round}, status = 'awaiting_response', mailed_date = ${mailed}::date,
        received_estimate_date = ${dl.receivedEstimate}::date, delivered_date = null, response_due_date = ${dl.responseDue}::date,
        original_response_due_date = null, grace_end_date = ${dl.graceEnd}::date, mail_method = ${method},
        mail_tracking_number = ${tracking}
      where id = ${d.id}`;
    await event(q, d, round, 'mailed', mailed, { method, tracking, received_estimate: dl.receivedEstimate, response_due: dl.responseDue, grace_end: dl.graceEnd, letter_id: letter.id });
  } else {
    await q`
      update app.disputes set current_round = ${round}, status = 'mailed', mailed_date = ${mailed}::date, received_estimate_date = null,
        response_due_date = null, grace_end_date = null, mail_method = ${method}, mail_tracking_number = ${tracking}
      where id = ${d.id}`;
    await event(q, d, round, 'mailed', mailed, { method, tracking, checkin: addDays(mailed, NON_BUREAU_CHECKIN_DAYS), letter_id: letter.id });
  }
  return { dispute_id: d.id, response_due_date: due };
}

export async function addTracking(q: Db, ctx: Ctx, disputeId: string, input: { tracking_number?: string; delivered_date?: string | null }) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  if (!d.mailed_date) throw new ApiError(409, 'not_mailed', 'Mark the letter as mailed first.');
  if (input.tracking_number !== undefined) {
    const tracking = String(input.tracking_number).replace(/[^A-Za-z0-9]/g, '').slice(0, 40) || null;
    await q`update app.disputes set mail_tracking_number = ${tracking} where id = ${d.id}`;
    await event(q, d, d.current_round, 'tracking_added', ctx.today, { tracking });
  }
  if (input.delivered_date) {
    if (!isISODate(input.delivered_date)) throw new ApiError(400, 'invalid_date', 'Choose the delivery date from your receipt or USPS tracking.');
    if (compareDates(input.delivered_date, d.mailed_date) < 0 || compareDates(input.delivered_date, ctx.today) > 0) {
      throw new ApiError(400, 'invalid_date', 'The delivery date must be between your mailing date and today.');
    }
    if (d.recipient_type === 'bureau' && d.status === 'awaiting_response') {
      const dl = computeBureauDeadlines({ mailedDate: d.mailed_date, deliveryAllowanceDays: d.delivery_allowance_days, deliveredDate: input.delivered_date });
      await q`
        update app.disputes set delivered_date = ${input.delivered_date}::date,
          original_response_due_date = coalesce(original_response_due_date, response_due_date),
          response_due_date = ${dl.responseDue}::date, grace_end_date = ${dl.graceEnd}::date
        where id = ${d.id}`;
      await event(q, d, d.current_round, 'delivery_confirmed', input.delivered_date, {
        previous_due: d.original_response_due_date ?? d.response_due_date,
        response_due: dl.responseDue,
      });
    } else {
      await q`update app.disputes set delivered_date = ${input.delivered_date}::date where id = ${d.id}`;
      await event(q, d, d.current_round, 'delivery_confirmed', input.delivered_date, {});
    }
  }
  return await getDispute(q, ctx.user.id, d.id);
}

export async function recordOutcome(
  q: Db,
  ctx: Ctx,
  disputeId: string,
  input: { outcome_type: OutcomeType; outcome_date?: string; note?: string | null; response_document_ref?: string | null },
) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  const outcomeDate = input.outcome_date ?? ctx.today;
  if (!isISODate(outcomeDate)) throw new ApiError(400, 'invalid_date', 'Choose the date on the response letter.');
  const check = canRecordOutcome({
    strategy: d.strategy,
    status: d.status as never,
    outcome: input.outcome_type,
    today: ctx.today,
    mailedDate: d.mailed_date,
    graceEnd: d.grace_end_date,
    outcomeDate,
  });
  if (!check.allowed) throw new ApiError(400, 'outcome_not_allowed', check.message ?? 'That result can’t be recorded yet.');
  const letter = await currentLetter(q, d.id, d.current_round);
  if (!letter?.mailed_confirmed_at) throw new ApiError(409, 'not_mailed', 'Mark the letter as mailed first.');
  let note: string | null = null;
  if (input.note) {
    const clean = cleanUserText(input.note);
    if (!clean.ok) throw new ApiError(400, 'invalid_text', clean.message);
    note = clean.value;
  }
  await q`
    insert into app.outcomes (dispute_id, letter_id, round_number, outcome_type, outcome_date, response_document_ref_enc, user_note)
    values (${d.id}, ${letter.id}, ${d.current_round}, ${input.outcome_type}, ${outcomeDate}::date, ${input.response_document_ref ?? null}, ${note})`;
  const status = statusAfterOutcome(d.strategy, input.outcome_type);
  await q`update app.disputes set status = ${status} where id = ${d.id}`;
  await event(q, d, d.current_round, 'outcome_recorded', outcomeDate, { outcome: input.outcome_type, has_document: !!input.response_document_ref });
  return { status };
}

export async function startNextRound(q: Db, ctx: Ctx, disputeId: string, input: { whats_new?: string; reason_text?: string }) {
  let d = await getDispute(q, ctx.user.id, disputeId);
  const [lastOutcome] = await q<Array<{ outcome_type: OutcomeType }>>`
    select outcome_type from app.outcomes where dispute_id = ${d.id} and round_number = ${d.current_round} order by recorded_at desc limit 1`;
  const avail = round2Availability({ strategy: d.strategy, status: d.status as never, currentRoundOutcome: lastOutcome?.outcome_type ?? null, today: ctx.today, graceEnd: d.grace_end_date });
  if (!avail.available) throw new ApiError(409, 'round2_unavailable', 'A follow-up letter becomes available after the bureau verifies the item or the deadline and grace period pass.');
  if (avail.needsNoResponseConfirmation) {
    throw new ApiError(409, 'confirm_no_response', 'First confirm that you haven’t received anything from the bureau.');
  }
  const opts: Record<string, unknown> = { ...(d.template_options ?? {}) };
  if (input.whats_new !== undefined) {
    const clean = cleanUserText(input.whats_new);
    if (!clean.ok) throw new ApiError(400, 'invalid_text', clean.message, { field: 'round2_whats_new' });
    opts.round2_whats_new = clean.value;
  }
  if (input.reason_text !== undefined) {
    const clean = cleanUserText(input.reason_text);
    if (!clean.ok) throw new ApiError(400, 'invalid_text', clean.message, { field: 'reason_text' });
    opts.reason_text = clean.value;
  }
  await q`update app.disputes set template_options = ${q.json(opts as never)} where id = ${d.id}`;
  d = await getDispute(q, ctx.user.id, disputeId);
  const result = await generateLetter(q, ctx, d.id, d.current_round + 1);
  if (result.ok) await event(q, d, d.current_round + 1, 'round_started', ctx.today, { round: d.current_round + 1 });
  return result;
}

export async function confirmNoResponse(q: Db, ctx: Ctx, disputeId: string) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  return await recordOutcome(q, ctx, d.id, { outcome_type: 'no_response', outcome_date: ctx.today, note: 'I haven’t received anything.' });
}

export async function closeDispute(q: Db, ctx: Ctx, disputeId: string) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  if (!['round2_available', 'outcome_recorded', 'mailed', 'draft', 'ready_to_mail'].includes(d.status)) {
    throw new ApiError(409, 'cannot_close', 'This dispute can’t be closed right now.');
  }
  const [last] = await q<Array<{ outcome_type: OutcomeType }>>`
    select outcome_type from app.outcomes where dispute_id = ${d.id} order by recorded_at desc limit 1`;
  const status = last?.outcome_type === 'no_response' ? 'closed_no_response' : last ? 'closed_verified' : 'closed_no_response';
  if (['draft', 'ready_to_mail'].includes(d.status)) {
    // Never mailed: remove the draft entirely instead of keeping an empty record.
    const letters = await q<LetterRow[]>`select * from app.letters where dispute_id = ${d.id}`;
    if (letters.some((l) => l.mailed_confirmed_at)) throw new ApiError(409, 'cannot_close', 'This dispute has a mailed letter.');
    await q`update app.letters set deleted_at = now() where dispute_id = ${d.id}`;
    await q`update app.disputes set deleted_at = now() where id = ${d.id}`;
    return { status: 'deleted' };
  }
  await q`update app.disputes set status = ${status} where id = ${d.id}`;
  await event(q, d, d.current_round, 'closed', ctx.today, { status });
  return { status };
}

export async function addNote(q: Db, ctx: Ctx, disputeId: string, text: string) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  const clean = cleanUserText(text);
  if (!clean.ok) throw new ApiError(400, 'invalid_text', clean.message);
  await event(q, d, d.current_round, 'note_added', ctx.today, { note: (await encryptField(clean.value))! });
}

/** After a collector fails to validate: Template A to each bureau reporting the collection. */
export async function followUpWithBureaus(q: Db, ctx: Ctx, disputeId: string) {
  const d = await getDispute(q, ctx.user.id, disputeId);
  if (d.strategy !== 'debt_validation') throw new ApiError(400, 'not_validation', 'This follow-up is for debt validation requests.');
  const t = await getTradeline(q, ctx.user.id, d.tradeline_id);
  const result = await createDisputes(q, ctx, [{ group_key: t.group_key, strategy: 'inaccuracy_dispute', reason_code: 'failed_validation' }]);
  const validationMailed = d.mailed_date ? formatDate(d.mailed_date) : undefined;
  for (const c of result.disputes) {
    await q`update app.disputes set template_options = ${q.json({ reason_text: reasonSuggestion('failed_validation', { validationMailedOn: validationMailed }) } as never)}
            where id = ${c.dispute_id} and status in ('draft', 'ready_to_mail')`;
    await generateLetter(q, ctx, c.dispute_id);
  }
  return result;
}

// ------------------------------------------------------------------------------------------------
// Views
// ------------------------------------------------------------------------------------------------
const OUTCOME_WORDS: Record<OutcomeType, string> = {
  removed: 'Removed',
  verified: 'Verified — still reporting',
  changed_partial: 'Changed — still reporting',
  no_response: 'No response',
  validation_received: 'Validation received',
  validation_not_received: 'No validation received',
  goodwill_granted: 'Goodwill adjustment granted',
  goodwill_declined: 'Request declined — still reporting',
  pay_for_delete_agreed: 'Written agreement received',
  pay_for_delete_declined: 'Offer declined — still reporting',
};

export function outcomeLabel(o: OutcomeType) {
  return OUTCOME_WORDS[o];
}

export interface DisputeEventRow {
  id: number;
  round_number: number;
  event_type: string;
  event_date: ISODate | null;
  occurred_at: Date;
  data: Record<string, unknown>;
}

function statusLine(d: DisputeRow, lastOutcome: OutcomeType | null, today: ISODate): string {
  const who = d.recipient_name;
  switch (d.status) {
    case 'draft':
      return 'Letter needs a few details';
    case 'ready_to_mail':
      return 'Ready to mail';
    case 'mailed':
      return `Mailed — waiting for ${who}`;
    case 'awaiting_response':
      if (d.response_due_date && compareDates(today, d.response_due_date) > 0) return 'No response yet';
      return d.response_due_date ? `Waiting for ${who} — due ${formatMonthDay(d.response_due_date)}` : 'In progress';
    case 'round2_available':
      return 'Round 2 ready to draft';
    case 'closed_removed':
      return 'Removed';
    case 'closed_verified':
      return lastOutcome ? OUTCOME_WORDS[lastOutcome] : 'Verified — still reporting';
    case 'closed_no_response':
      return 'No response';
    case 'outcome_recorded':
      return lastOutcome ? OUTCOME_WORDS[lastOutcome] : 'In progress';
    default:
      return 'In progress';
  }
}

export async function disputeView(q: Db, ctx: Ctx, d: DisputeRow, opts: { withHistory?: boolean } = {}) {
  const t = await getTradeline(q, ctx.user.id, d.tradeline_id);
  const letters = await q<LetterRow[]>`select * from app.letters where dispute_id = ${d.id} and superseded_at is null and deleted_at is null order by round_number`;
  const outcomes = await q<Array<{ id: string; round_number: number; outcome_type: OutcomeType; outcome_date: ISODate; recorded_at: Date; user_note: string | null; response_document_ref_enc: string | null }>>`
    select id, round_number, outcome_type, outcome_date, recorded_at, user_note, response_document_ref_enc from app.outcomes where dispute_id = ${d.id} order by recorded_at`;
  const events = await q<DisputeEventRow[]>`select id, round_number, event_type, event_date, occurred_at, data from app.dispute_events where dispute_id = ${d.id} order by id`;
  const today = ctx.today;
  const isBureau = d.recipient_type === 'bureau';
  const lastOutcome = outcomes.filter((o) => o.round_number === d.current_round).at(-1)?.outcome_type ?? null;

  // Timeline per round: Letter created → Mailed → Response due → Outcome recorded.
  const rounds = [...new Set(letters.map((l) => l.round_number))].sort((a, b) => a - b);
  const timeline = rounds.map((round) => {
    const letter = letters.find((l) => l.round_number === round)!;
    const mailedEvent = events.filter((e) => e.round_number === round && e.event_type === 'mailed').at(-1);
    const delivered = events.filter((e) => e.round_number === round && e.event_type === 'delivery_confirmed').at(-1);
    const outcome = outcomes.filter((o) => o.round_number === round).at(-1);
    const isCurrent = round === Math.max(...rounds);
    const mailedDate = mailedEvent?.event_date ?? null;
    const dueDate = (delivered?.data?.response_due as string | undefined) ?? (mailedEvent?.data?.response_due as string | undefined) ?? null;
    const steps: Array<{ key: string; label: string; date: string | null; detail: string | null; state: 'done' | 'current' | 'upcoming' }> = [];
    steps.push({ key: 'created', label: 'Letter created', date: formatDate(dateInZone(letter.generated_at, ctx.user.timezone)), detail: `${TEMPLATE_LABELS[letter.template_type].title}${letter.version > 1 ? ` · version ${letter.version}` : ''}`, state: 'done' });
    const methodWords: Record<string, string> = { certified_return_receipt: 'Certified Mail, return receipt', certified: 'Certified Mail', first_class: 'First-class mail', other: 'Mailed' };
    if (mailedDate) {
      const tracking = mailedEvent?.data?.tracking ? ` · tracking ${mailedEvent.data.tracking}` : '';
      steps.push({ key: 'mailed', label: 'Mailed', date: formatDate(mailedDate), detail: `${methodWords[String(mailedEvent?.data?.method)] ?? 'Mailed'}${tracking}${delivered?.event_date ? ` · delivered ${formatDate(delivered.event_date)}` : ''}`, state: 'done' });
    } else {
      steps.push({ key: 'mailed', label: 'Mailed', date: null, detail: 'When you mail it, tap “Mark as mailed”. No deadline runs until then.', state: 'current' });
    }
    if (isBureau) {
      const expected = dueDate ?? (mailedDate ? null : computeBureauDeadlines({ mailedDate: today }).responseDue);
      const changed = delivered && delivered.data?.previous_due ? `Originally estimated ${formatDate(String(delivered.data.previous_due))} — updated with your delivery date.` : null;
      steps.push({
        key: 'due',
        label: 'Response due',
        date: expected ? formatDate(expected) : null,
        detail: mailedDate ? (changed ?? 'About 30 days after the bureau receives your letter.') : 'If you mail it today, the bureau’s reply would be due about this date.',
        state: outcome || !isCurrent ? 'done' : mailedDate ? (dueDate && compareDates(today, dueDate) >= 0 ? 'done' : 'current') : 'upcoming',
      });
    } else if (mailedDate) {
      steps.push({ key: 'checkin', label: 'Check in', date: formatDate(addDays(mailedDate, NON_BUREAU_CHECKIN_DAYS)), detail: `No legal deadline applies to ${d.recipient_type === 'collector' ? 'collectors' : 'creditors'}. We’ll ask whether you heard back.`, state: outcome ? 'done' : 'upcoming' });
    }
    steps.push(
      outcome
        ? { key: 'outcome', label: 'Outcome recorded', date: formatDate(outcome.outcome_date), detail: `You recorded: ${OUTCOME_WORDS[outcome.outcome_type]}`, state: 'done' }
        : { key: 'outcome', label: 'Outcome recorded', date: null, detail: 'Record what you hear back.', state: 'upcoming' },
    );
    return { round, letter_id: letter.id, mailed: !!letter.mailed_confirmed_at, steps };
  });

  let ring = null;
  if (isBureau && d.status === 'awaiting_response' && d.mailed_date && d.response_due_date) {
    const c = countdown(today, d.mailed_date, d.response_due_date);
    const bureau = d.recipient_name;
    ring = {
      ...c,
      bureau,
      due_label: formatMonthDay(d.response_due_date),
      headline: c.state === 'due_today' ? 'Due today' : c.state === 'passed' ? 'Deadline passed' : String(c.daysLeft),
      caption: c.state === 'due_today'
        ? `${bureau}’s response is due today`
        : c.state === 'passed'
        ? 'Record what you heard, or draft round 2.'
        : `${c.daysLeft === 1 ? 'day' : 'days'} left for ${bureau} to respond`,
      a11y: c.state === 'passed'
        ? `${bureau} dispute: deadline passed on ${formatDate(d.response_due_date)}`
        : `${bureau} dispute: ${c.daysLeft} days left, response due ${formatMonthDay(d.response_due_date)}`,
      basis: d.delivered_date
        ? `${bureau} must finish its investigation within about 30 days of receiving your letter. We counted from the delivery date you entered (${formatMonthDay(d.delivered_date)}).`
        : `${bureau} must finish its investigation within about 30 days of receiving your letter. We counted from your mailed date + 5 days for delivery.`,
    };
  }

  const r2 = round2Availability({ strategy: d.strategy, status: d.status as never, currentRoundOutcome: lastOutcome, today, graceEnd: d.grace_end_date });
  const pendingNext = letters.find((l) => l.round_number === d.current_round + 1 && !l.mailed_confirmed_at) ?? null;
  const currentLetterRow = letters.find((l) => l.round_number === d.current_round) ?? null;
  const allowedOutcomes = OUTCOMES_BY_STRATEGY[d.strategy].map((o) => ({
    type: o,
    label: OUTCOME_WORDS[o],
    enabled: o !== 'no_response' || d.strategy !== 'inaccuracy_dispute' || (!!d.grace_end_date && compareDates(today, d.grace_end_date) > 0),
  }));
  const actions = {
    record_outcome: ['awaiting_response', 'mailed', 'outcome_recorded'].includes(d.status) && allowedOutcomes.length > 0 && !!d.mailed_date,
    draft_round2: r2.available && !r2.needsNoResponseConfirmation && !pendingNext,
    confirm_no_response: r2.needsNoResponseConfirmation,
    open_round2_letter: pendingNext?.id ?? null,
    add_tracking: !!d.mailed_date && !d.status.startsWith('closed'),
    follow_up_bureaus: d.strategy === 'debt_validation' && lastOutcome === 'validation_not_received',
    close: d.status === 'round2_available' || d.status === 'outcome_recorded',
    support_nudge: d.current_round + (r2.available ? 1 : 0) >= SUPPORT_NUDGE_ROUND,
    mark_mailed_letter: currentLetterRow && !currentLetterRow.mailed_confirmed_at ? currentLetterRow.id : null,
  };

  const base = {
    id: d.id,
    item: shortItem(t),
    item_label: itemLabel(t),
    bureau: t.bureau,
    recipient: d.recipient_name,
    recipient_type: d.recipient_type,
    strategy: d.strategy,
    strategy_label: STRATEGY_LABELS[d.strategy],
    status: d.status,
    status_line: d.status === 'round2_available' && pendingNext ? 'Round 2 letter ready to mail' : statusLine(d, lastOutcome, today),
    round: d.current_round,
    mailed_date: d.mailed_date,
    response_due_date: d.response_due_date,
    tracking_number: d.mail_tracking_number,
    ring,
    timeline,
    outcomes_allowed: allowedOutcomes,
    actions,
    last_outcome: lastOutcome,
    sort_key: d.response_due_date ?? d.mailed_date ?? '9999-12-31',
  };
  if (!opts.withHistory) return base;
  const history = await Promise.all(events.map(async (e) => ({
    id: e.id,
    round: e.round_number,
    type: e.event_type,
    date: e.event_date ? formatDate(e.event_date) : null,
    text: await eventText(e, d),
  })));
  return { ...base, history, outcomes: outcomes.map((o) => ({ id: o.id, round: o.round_number, type: o.outcome_type, label: OUTCOME_WORDS[o.outcome_type], date: formatDate(o.outcome_date), note: o.user_note, has_document: !!o.response_document_ref_enc })) };
}

export async function eventText(e: DisputeEventRow, d: DisputeRow): Promise<string> {
  const data = e.data ?? {};
  switch (e.event_type) {
    case 'letter_created':
      return `Letter ${data.template} created${e.round_number > 1 ? ` for round ${e.round_number}` : ''}.`;
    case 'letter_updated':
      return `Letter updated (version ${data.version}).`;
    case 'letter_exported':
      return 'Letter downloaded / printed.';
    case 'mailed':
      return d.recipient_type === 'bureau'
        ? `Mailed to ${d.recipient_name}. Response due about ${formatDate(String(data.response_due))}.`
        : `Mailed to ${d.recipient_name}.`;
    case 'tracking_added':
      return data.tracking ? `Tracking number added: ${data.tracking}.` : 'Tracking number removed.';
    case 'delivery_confirmed':
      return data.response_due ? `Delivered. Response now due ${formatDate(String(data.response_due))}.` : 'Delivered.';
    case 'outcome_recorded':
      return `You recorded: ${OUTCOME_WORDS[data.outcome as OutcomeType] ?? data.outcome}.`;
    case 'round_started':
      return `Round ${data.round} follow-up letter drafted.`;
    case 'note_added':
      return `Note: ${(await decryptField(String(data.note))) ?? ''}`;
    case 'closed':
      return 'You closed this dispute.';
    default:
      return e.event_type.replace(/_/g, ' ');
  }
}

export async function letterView(q: Db, ctx: Ctx, letter: LetterRow) {
  const d = await getDispute(q, ctx.user.id, letter.dispute_id);
  const t = await getTradeline(q, ctx.user.id, d.tradeline_id);
  const snapshot = await decryptJson<{ data: MergeData; options: TemplateOptions }>(letter.merge_snapshot_enc);
  const recipientAddress = d.recipient_type === 'bureau'
    ? snapshot?.data.bureau_address_block ?? []
    : (d.recipient_type === 'collector' ? snapshot?.data.collector_address_block : snapshot?.data.creditor_address_block) ?? [];
  const opts = (d.template_options ?? {}) as Record<string, unknown>;
  return {
    id: letter.id,
    dispute_id: d.id,
    round: letter.round_number,
    version: letter.version,
    template: { type: letter.template_type, ...TEMPLATE_LABELS[letter.template_type], version: letter.template_version },
    item: shortItem(t),
    recipient: { type: d.recipient_type, name: d.recipient_name, address: recipientAddress },
    strategy_label: STRATEGY_LABELS[d.strategy],
    body: await decryptField(letter.rendered_body_enc),
    generated_at: letter.generated_at,
    exported_at: letter.exported_at,
    mailed_at: letter.mailed_confirmed_at,
    locked: !!letter.mailed_confirmed_at,
    explainer: letterExplainer(letter.template_type, {
      recipient: d.recipient_name,
      item: itemLabel(t),
      amount: snapshot?.data.offer_amount,
      round1Date: snapshot?.data.round1_mailed_date,
    }),
    notices: templateNotices(letter.template_type),
    checklist: mailingChecklist([letter.template_type]),
    inputs: {
      reason_text: snapshot?.data.dispute_reason_user_words ?? null,
      reason_code: d.reason_code,
      enclosing_id_documents: opts.enclosing_id_documents !== false,
      validation_source: opts.validation_source ?? 'report',
      validation_basis: opts.validation_basis ?? 'not_recognized',
      goodwill_story: opts.goodwill_story ?? null,
      goodwill_since_then: opts.goodwill_since_then ?? null,
      p4d_option: opts.p4d_option ?? null,
      offer_amount: typeof opts.offer_amount_cents === 'number' ? opts.offer_amount_cents / 100 : null,
      cnd_mode: opts.cnd_mode ?? null,
      cnd_paired_with_validation: !!opts.cnd_paired_with_validation,
      round2_whats_new: opts.round2_whats_new ?? null,
      recipient_address_editable: d.recipient_type !== 'bureau',
    },
    mail_defaults: { mailed_date: ctx.today, mail_method: 'certified_return_receipt' },
  };
}

/** The Letters tab: every current letter that isn't superseded, plus drafts that still need details. */
export async function lettersOverview(q: Db, ctx: Ctx) {
  const disputes = await q<DisputeRow[]>`
    select * from app.disputes where user_id = ${ctx.user.id} and deleted_at is null order by created_at`;
  const out = [];
  for (const d of disputes) {
    const t = await getTradeline(q, ctx.user.id, d.tradeline_id);
    const letters = await q<LetterRow[]>`select * from app.letters where dispute_id = ${d.id} and superseded_at is null and deleted_at is null order by round_number`;
    const nextRound = d.status === 'round2_available' ? d.current_round + 1 : d.current_round;
    const pending = letters.find((l) => l.round_number === nextRound && !l.mailed_confirmed_at);
    if (!letters.length || (d.status === 'draft' && !pending)) {
      const { type, data, options } = await mergeFor(q, ctx, d, t, d.current_round);
      const r = renderTemplate(type, data, options);
      out.push({ dispute_id: d.id, letter_id: null, state: 'needs_details', exported: false, item: shortItem(t), recipient: d.recipient_name, template_type: type, template: TEMPLATE_LABELS[type], strategy_label: STRATEGY_LABELS[d.strategy], round: d.current_round, generated_on: null, mailed_on: null, missing: r.missing });
      continue;
    }
    for (const l of letters) {
      out.push({
        dispute_id: d.id,
        letter_id: l.id,
        state: l.mailed_confirmed_at ? 'mailed' : 'ready_to_mail',
        exported: !!l.exported_at,
        item: shortItem(t),
        recipient: d.recipient_name,
        template_type: l.template_type,
        template: TEMPLATE_LABELS[l.template_type],
        strategy_label: STRATEGY_LABELS[d.strategy],
        round: l.round_number,
        generated_on: formatDate(dateInZone(l.generated_at, ctx.user.timezone)),
        mailed_on: l.mailed_confirmed_at && d.mailed_date && l.round_number === d.current_round ? formatDate(d.mailed_date) : null,
        missing: [],
      });
    }
  }
  return out;
}

export { todayInZone };
