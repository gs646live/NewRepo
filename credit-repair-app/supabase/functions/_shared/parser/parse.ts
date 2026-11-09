// Credit report parser v1 — text PDFs from the three bureaus (annualcreditreport.com and the bureaus'
// own downloads). Label-driven: every bureau prints accounts as labeled fields, with wording that
// varies, so the parser works from a dictionary of label synonyms instead of fixed coordinates.
//
// Each field carries a confidence. Fields under 0.80 are shown with a yellow "Check this" tag and a
// letter can't be generated from the item until the user confirms or corrects it (Rule T1).

import type { ItemCategory } from '../strategy.ts';
import { groupKey, normalizeName } from '../strategy.ts';
import type { Bureau } from '../bureaus.ts';
import { ExtractFailure, extractLines, type Line } from './extract.ts';
import {
  type AccountType,
  accountTypeOf,
  categorize,
  type FieldKey,
  gridLateCounts,
  isLabelish,
  LABELS,
  lateCounts,
  looksLikeName,
  maskAccount,
  matchLabelOnly,
  matchLabelValue,
  parseDate,
  parseMoney,
  type Section,
  sectionOf,
} from './fields.ts';

export const PARSER_VERSION = 'parser-v1.0';
export const LOW_CONFIDENCE = 0.8;

export type ParserError =
  | 'password_protected'
  | 'unreadable_scan'
  | 'wrong_document'
  | 'zero_accounts'
  | 'too_many_pages'
  | 'corrupt_file';

export interface ParsedTradeline {
  creditor_name: string;
  collector_name: string | null;
  account_number_masked: string | null;
  account_type: AccountType;
  item_category: ItemCategory;
  is_negative: boolean;
  status_text: string | null;
  balance_cents: number | null;
  original_amount_cents: number | null;
  date_opened: string | null;
  date_of_first_delinquency: string | null;
  last_reported_date: string | null;
  late_payment_history: Record<string, number> | null;
  inquiry_date: string | null;
  creditor_address: string | null;
  personal_value: string | null;
  parser_confidence: number;
  field_confidence: Record<string, number>;
  flags: string[];
  group_key: string;
}

export interface ParsedReport {
  ok: boolean;
  error: ParserError | null;
  bureau: Bureau | 'unknown_detected';
  bureauConfidence: number;
  reportDate: string | null;
  score: number | null;
  scoreNote: string | null;
  pageCount: number;
  tradelines: ParsedTradeline[];
  confidence: number;
  status: 'parsed' | 'needs_review' | 'failed';
  parserVersion: string;
}

export interface ParseContext {
  /** The user's legal name(s) and current address, to spot personal-information entries. */
  userNames?: string[];
  userAddressLine1?: string | null;
  userZip?: string | null;
}

// ------------------------------------------------------------------------------------------------
// Bureau, date and score detection
// ------------------------------------------------------------------------------------------------
export function detectBureau(text: string): { bureau: Bureau | 'unknown_detected'; confidence: number } {
  const t = text.toLowerCase();
  const score = {
    equifax: (t.match(/equifax/g) ?? []).length * 2 + (/equifax information services|confirmation\s*#|myequifax/.test(t) ? 3 : 0),
    experian: (t.match(/experian/g) ?? []).length * 2 + (/report number|prepared for|experian\.com/.test(t) ? 2 : 0),
    transunion: (t.match(/trans\s?union/g) ?? []).length * 2 + (/file number|transunion\.com|adverse accounts/.test(t) ? 2 : 0),
  };
  const ranked = (Object.entries(score) as Array<[Bureau, number]>).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (best[1] < 2) return { bureau: 'unknown_detected', confidence: 0 };
  if (second[1] > 0 && best[1] < second[1] * 1.5) return { bureau: 'unknown_detected', confidence: 0.5 };
  return { bureau: best[0], confidence: best[1] >= 6 ? 0.98 : 0.85 };
}

const REPORT_DATE_RE = /\b(report date|date of report|date generated|date created|report generated on|generated on|report as of|prepared on|date of this report|date)\s*:?\s*(.{6,40})$/i;

function detectReportDate(lines: Line[]): string | null {
  for (const line of lines.slice(0, 80)) {
    for (const cell of line.cells.length > 1 ? [...line.cells, line.text] : [line.text]) {
      const m = REPORT_DATE_RE.exec(cell.trim());
      if (m && !/birth|opened|reported|inquir/i.test(m[1] + cell)) {
        const d = parseDate(m[2]);
        if (d && d.precision === 'day') return d.date;
      }
    }
  }
  return null;
}

function detectScore(text: string): number | null {
  const m = /(fico[^\n\d]{0,25}score[^\n\d]{0,15}|vantagescore[^\n\d]{0,15}|credit score[^\n\d]{0,10}|your score[^\n\d]{0,10})(\d{3})\b/i.exec(text);
  if (!m) return null;
  const n = Number(m[2]);
  return n >= 300 && n <= 850 ? n : null;
}

// ------------------------------------------------------------------------------------------------
// Account drafts
// ------------------------------------------------------------------------------------------------
interface Draft {
  name: string | null;
  nameConfidence: number;
  section: Section | null;
  fields: Partial<Record<FieldKey, { value: string; confidence: number }>>;
  extra: string[];
}

// Every "Label:" in a cell, scanned left to right with the longest label tried first, so a label that
// sits inside a longer one ("Creditor" in "Original Creditor:") is never split out on its own.
const LABEL_WITH_COLON = new RegExp(
  `(?:^|\\s)((?:${LABELS.flatMap((l) => [...l.primary, ...(l.secondary ?? [])])
    .sort((a, b) => b.length - a.length)
    .map((l) => l.replace(/[.*+?^${}()|[\]\\/#]/g, '\\$&'))
    .join('|')})\\s*:)`,
  'gi',
);

/** "Balance: $1,042 Date Opened: 7/28/2024" (one cell) → ["Balance: $1,042", "Date Opened: 7/28/2024"] */
function splitCells(cells: string[]): string[] {
  return cells.flatMap((cell) => {
    const starts = [...cell.matchAll(LABEL_WITH_COLON)].map((m) => m.index! + m[0].indexOf(m[1]));
    if (starts.length <= 1) return [cell.trim()];
    const parts = starts[0] > 0 ? [cell.slice(0, starts[0])] : [];
    starts.forEach((start, i) => parts.push(cell.slice(start, starts[i + 1] ?? cell.length)));
    return parts.map((s) => s.trim()).filter(Boolean);
  });
}

const TRAILING_LABELS = LABELS.flatMap((l) => [...l.primary, ...(l.secondary ?? [])]).sort((a, b) => b.length - a.length);

/** Tight columns can glue a label onto the previous value: "PORTFOLIO RECOVERY ASSOCIATES Balance". */
function splitTrailingLabels(parts: string[]): string[] {
  const out: string[] = [];
  parts.forEach((part, i) => {
    const next = parts[i + 1];
    const label = next && !isLabelish(next) && !isLabelish(part)
      ? TRAILING_LABELS.find((l) => part.length > l.length + 2 && part.toLowerCase().endsWith(` ${l.toLowerCase()}`))
      : undefined;
    if (label) out.push(part.slice(0, part.length - label.length).trim(), part.slice(part.length - label.length));
    else out.push(part);
  });
  return out;
}

function pairsOf(cells: string[]): Array<{ key: FieldKey; value: string; confidence: number }> {
  const out: Array<{ key: FieldKey; value: string; confidence: number }> = [];
  const parts = splitTrailingLabels(splitCells(cells));
  for (let i = 0; i < parts.length; i++) {
    const lv = matchLabelValue(parts[i]);
    if (lv) {
      out.push({ key: lv.key, value: lv.value, confidence: lv.confidence });
      continue;
    }
    const lo = matchLabelOnly(parts[i]);
    if (lo && i + 1 < parts.length && !isLabelish(parts[i + 1])) {
      out.push({ key: lo.key, value: parts[i + 1], confidence: lo.confidence });
      i += 1;
    }
  }
  return out;
}

const ACCOUNT_KEYS: FieldKey[] = ['account_number', 'status', 'balance', 'date_opened', 'account_type', 'original_creditor', 'dofd'];

function upcomingHasAccountLabels(lines: Line[], i: number): boolean {
  for (const next of lines.slice(i + 1, i + 4)) {
    if (sectionOf(next.text)) return false;
    if (pairsOf(next.cells).some((p) => ACCOUNT_KEYS.includes(p.key))) return true;
  }
  return false;
}

function cleanValue(v: string): string {
  return v.replace(/^[>]+|[<]+$/g, '').replace(/\s+/g, ' ').trim();
}

const NEGATIVE_MARKER = /^>.*<$/;

function finalize(d: Draft): ParsedTradeline | null {
  const f = d.fields;
  const recognized = ACCOUNT_KEYS.filter((k) => f[k]).length;
  if (recognized < 2) return null;

  const fc: Record<string, number> = {};
  let name = d.name ?? f.creditor_name?.value ?? null;
  let nameConf = d.name ? d.nameConfidence : f.creditor_name?.confidence ?? 0;
  if (f.creditor_name && d.name && normalizeName(f.creditor_name.value) !== normalizeName(d.name)) {
    // A labeled name inside the block wins over the heading line.
    name = f.creditor_name.value;
    nameConf = f.creditor_name.confidence;
  }
  if (!name) {
    name = 'Unknown creditor';
    nameConf = 0.4;
  }
  name = cleanValue(name);
  if (name.length < 3 || /^\d+$/.test(name)) nameConf = Math.min(nameConf, 0.6);

  const statusRaw = f.status?.value ?? null;
  const markedNegative = statusRaw ? NEGATIVE_MARKER.test(statusRaw.trim()) : false;
  const status = statusRaw ? cleanValue(statusRaw) : null;
  const comments = [f.comments?.value, ...d.extra.filter((e) => /collection|charge|late|past due|bankrupt|reposs|foreclos|dispute/i.test(e))]
    .filter(Boolean)
    .join('; ') || null;
  const typeText = f.account_type?.value ?? null;
  const accountType = accountTypeOf(typeText, name, d.section);
  const histText = [f.payment_history?.value, status, comments, ...d.extra].filter(Boolean).join(' ');
  const lates = lateCounts(histText) ?? gridLateCounts(f.payment_history?.value ?? '') ?? gridLateCounts(d.extra.join(' '));
  const cat = categorize({ section: d.section, status, comments, accountType, lateCounts: lates });
  let category = cat.category;
  let catConfidence = cat.confidence;
  if (markedNegative && category === 'positive_or_neutral') {
    category = 'other_negative';
    catConfidence = 0.75;
  }

  const isCollection = category === 'collection' || accountType === 'collection';
  const originalCreditor = f.original_creditor ? cleanValue(f.original_creditor.value) : null;
  let creditor = name;
  let collector: string | null = null;
  if (f.collector_name) {
    collector = cleanValue(f.collector_name.value);
    creditor = originalCreditor ?? name;
  } else if (isCollection) {
    collector = name;
    creditor = originalCreditor ?? name;
  }
  fc.creditor_name = isCollection && originalCreditor ? f.original_creditor!.confidence : nameConf;
  if (collector) fc.collector_name = f.collector_name?.confidence ?? nameConf;

  const acct = maskAccount(f.account_number?.value);
  if (f.account_number) fc.account_number_masked = acct ? f.account_number.confidence : 0.5;

  const balance = parseMoney(f.balance?.value);
  if (f.balance) fc.balance = balance === null ? 0.5 : f.balance.confidence;
  const original = parseMoney(f.original_amount?.value);
  if (f.original_amount) fc.original_amount = original === null ? 0.5 : f.original_amount.confidence;

  const dateField = (key: FieldKey, out: string) => {
    const raw = f[key];
    if (!raw) return null;
    const pd = parseDate(raw.value);
    fc[out] = pd ? raw.confidence : 0.5;
    return pd?.date ?? null;
  };
  const opened = dateField('date_opened', 'date_opened');
  const dofd = dateField('dofd', 'date_of_first_delinquency');
  const reported = dateField('last_reported', 'last_reported_date');
  if (status) fc.status_text = f.status!.confidence;
  fc.item_category = catConfidence;

  // The record is only as certain as its least certain field: any field under 0.80 makes the whole
  // item "Check this" until the user confirms or corrects it (Rule T1).
  const confidence = Math.min(...Object.values(fc));

  const tl: ParsedTradeline = {
    creditor_name: creditor,
    collector_name: collector,
    account_number_masked: acct?.masked ?? null,
    account_type: accountType,
    item_category: category,
    is_negative: category !== 'positive_or_neutral',
    status_text: status ?? (comments ? comments.slice(0, 120) : null),
    balance_cents: balance,
    original_amount_cents: original,
    date_opened: opened,
    date_of_first_delinquency: dofd,
    last_reported_date: reported,
    late_payment_history: lates,
    inquiry_date: null,
    creditor_address: f.address ? cleanValue(f.address.value) : null,
    personal_value: null,
    parser_confidence: round2(confidence),
    field_confidence: roundAll(fc),
    flags: [],
    group_key: '',
  };
  tl.group_key = groupKey(tl);
  return tl;
}

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

function roundAll(o: Record<string, number>) {
  return Object.fromEntries(Object.entries(o).map(([k, v]) => [k, round2(v)]));
}

// ------------------------------------------------------------------------------------------------
// Inquiries & personal information
// ------------------------------------------------------------------------------------------------
function inquiry(name: string, date: string | null, conf: number): ParsedTradeline {
  const tl: ParsedTradeline = {
    creditor_name: cleanValue(name),
    collector_name: null,
    account_number_masked: null,
    account_type: 'other',
    item_category: 'hard_inquiry',
    is_negative: true,
    status_text: 'Hard inquiry',
    balance_cents: null,
    original_amount_cents: null,
    date_opened: null,
    date_of_first_delinquency: null,
    last_reported_date: null,
    late_payment_history: null,
    inquiry_date: date,
    creditor_address: null,
    personal_value: null,
    parser_confidence: date ? conf : 0.7,
    field_confidence: { creditor_name: conf, inquiry_date: date ? conf : 0.5 },
    flags: [],
    group_key: '',
  };
  tl.group_key = groupKey(tl);
  return tl;
}

const PERSONAL_LABEL = /^(names?|name reported|also known as|aka|other names?|addresses?|current address|previous address(?:es)?|address(?:es)? reported|employers?|employer name|previous employers?|employment)\s*:?\s*(.*)$/i;
const CITY_STATE_ZIP = /^[A-Za-z .'-]+,?\s+[A-Z]{2}\s+\d{5}(-\d{4})?$/;

function personalItem(kind: 'name' | 'address' | 'employer', value: string): ParsedTradeline {
  const label = kind === 'name' ? 'Name on file' : kind === 'address' ? 'Address on file' : 'Employer on file';
  return {
    creditor_name: label,
    collector_name: null,
    account_number_masked: null,
    account_type: 'other',
    item_category: 'personal_info_error',
    is_negative: false,
    status_text: label,
    balance_cents: null,
    original_amount_cents: null,
    date_opened: null,
    date_of_first_delinquency: null,
    last_reported_date: null,
    late_payment_history: null,
    inquiry_date: null,
    creditor_address: null,
    personal_value: value,
    parser_confidence: 0.9,
    field_confidence: { personal_value: 0.9 },
    flags: ['personal_info', kind],
    group_key: `pi|${kind}|${normalizeName(value)}`,
  };
}

function normalizeWords(s: string) {
  return s.toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
}

function isUsersName(value: string, names: string[]): boolean {
  const v = normalizeWords(value);
  return names.some((n) => {
    const words = normalizeWords(n);
    const first = words[0];
    const last = words[words.length - 1];
    return !!first && !!last && v.includes(first) && v.includes(last);
  });
}

function isUsersAddress(value: string, ctx: ParseContext): boolean {
  if (!ctx.userAddressLine1 || !ctx.userZip) return false;
  const num = /^\s*(\d+)/.exec(ctx.userAddressLine1)?.[1];
  return !!num && value.includes(ctx.userZip.slice(0, 5)) && new RegExp(`(^|\\s)${num}(\\s|$)`).test(value);
}

// ------------------------------------------------------------------------------------------------
// Main
// ------------------------------------------------------------------------------------------------
export function parseLines(lines: Line[], ctx: ParseContext = {}): {
  tradelines: ParsedTradeline[];
  personal: ParsedTradeline[];
} {
  let section: Section | null = null;
  let current: Draft | null = null;
  const tradelines: ParsedTradeline[] = [];
  const personal: ParsedTradeline[] = [];
  let pendingInquiry: string | null = null;
  let personalKind: 'name' | 'address' | 'employer' | null = null;
  let lastKey: FieldKey | null = null;
  let pendingAddress: string | null = null;

  const flush = () => {
    if (current) {
      const t = finalize(current);
      if (t) tradelines.push(t);
    }
    current = null;
  };
  const flushAddress = () => {
    if (pendingAddress) personal.push(personalItem('address', pendingAddress));
    pendingAddress = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const sec = line.cells.length <= 2 ? sectionOf(line.cells[0]) : null;
    if (sec && (line.cells.length === 1 || /^\(?\d+\)?$/.test(line.cells[1]))) {
      flush();
      flushAddress();
      if (pendingInquiry) tradelines.push(inquiry(pendingInquiry, null, 0.7));
      pendingInquiry = null;
      section = sec;
      personalKind = null;
      continue;
    }
    if (/^page \d+( of \d+)?$/i.test(line.text) || /^\d+ of \d+$/.test(line.text)) continue;

    if (section === 'soft_inquiries' || section === 'other') continue;

    if (section === 'personal') {
      for (const cell of line.cells) {
        const m = PERSONAL_LABEL.exec(cell);
        let value = cell;
        if (m) {
          const label = m[1].toLowerCase();
          personalKind = label.startsWith('emp') ? 'employer' : label.includes('address') ? 'address' : 'name';
          value = m[2];
          if (!value) continue;
        }
        if (!personalKind) continue;
        for (const v of value.split(/\s*[;|]\s*/).filter(Boolean)) {
          if (personalKind === 'address') {
            if (CITY_STATE_ZIP.test(v) && pendingAddress) {
              pendingAddress = `${pendingAddress}, ${v}`;
              const full = pendingAddress;
              pendingAddress = null;
              if (!isUsersAddress(full, ctx)) personal.push(personalItem('address', full));
            } else {
              flushAddress();
              pendingAddress = v;
            }
          } else if (personalKind === 'name') {
            if (!isUsersName(v, ctx.userNames ?? []) && /[A-Za-z]{2}/.test(v)) personal.push(personalItem('name', v));
          } else if (/[A-Za-z]{2}/.test(v)) {
            personal.push(personalItem('employer', v));
          }
        }
      }
      continue;
    }

    if (section === 'hard_inquiries') {
      const pairs = pairsOf(line.cells);
      const dateCell = line.cells.find((c) => parseDate(c)?.precision === 'day');
      const dated = pairs.find((p) => p.key === 'inquiry_date') ?? (dateCell ? { value: dateCell, confidence: 0.9 } : null);
      const nameCell = line.cells.find((c) => looksLikeName(c) && !parseDate(c));
      if (dated) {
        const name = nameCell ?? pendingInquiry;
        if (name) tradelines.push(inquiry(name, parseDate(dated.value)?.date ?? null, nameCell ? 0.9 : 0.88));
        pendingInquiry = null;
      } else if (nameCell && pairs.length === 0) {
        if (pendingInquiry) tradelines.push(inquiry(pendingInquiry, null, 0.7));
        pendingInquiry = nameCell;
      }
      continue;
    }

    // Accounts (any account section, or no section header seen yet).
    const pairs = pairsOf(line.cells);
    // A creditor address often continues on the next line: "PO BOX 2037" / "WARREN, MI 48090".
    if (!pairs.length && current && lastKey === 'address' && line.cells.length === 1 && CITY_STATE_ZIP.test(line.cells[0])) {
      const addr = (current as Draft).fields.address;
      if (addr) addr.value = `${addr.value}, ${line.cells[0]}`;
      continue;
    }
    if (!pairs.length && line.cells.length <= 2 && looksLikeName(line.cells[0]) && upcomingHasAccountLabels(lines, i)) {
      flush();
      current = { name: line.cells[0], nameConfidence: 0.88, section, fields: {}, extra: [] };
      // Some layouts print the (partial) account number on the name line: "MIDLAND CREDIT  4821****".
      if (line.cells[1] && maskAccount(line.cells[1]) && !/[a-z]{3}/i.test(line.cells[1].replace(/x+/gi, ''))) {
        (current as Draft).fields.account_number = { value: line.cells[1], confidence: 0.85 };
      }
      continue;
    }
    lastKey = pairs.at(-1)?.key ?? (pairs.length ? lastKey : null);
    for (const p of pairs) {
      if (p.key === 'creditor_name' && current && (current as Draft).fields.creditor_name && Object.keys((current as Draft).fields).length > 2) {
        flush();
      }
      if (!current) current = { name: null, nameConfidence: 0, section, fields: {}, extra: [] };
      const draft = current as Draft;
      const existing = draft.fields[p.key];
      if (!existing) draft.fields[p.key] = { value: p.value, confidence: p.confidence };
      else if (p.key === 'comments' || p.key === 'status') existing.value = `${existing.value}; ${p.value}`;
    }
    if (!pairs.length && current) (current as Draft).extra.push(line.text);
  }
  flush();
  flushAddress();
  if (pendingInquiry) tradelines.push(inquiry(pendingInquiry, null, 0.7));

  // Possible duplicates: same account (name + last 4 + balance) listed twice on one report.
  const seen = new Map<string, ParsedTradeline>();
  for (const t of tradelines) {
    if (!t.is_negative || t.item_category === 'hard_inquiry') continue;
    const key = `${t.group_key}|${t.balance_cents ?? ''}`;
    const first = seen.get(key);
    if (first && t.account_number_masked && t.account_number_masked !== 'XXXX') {
      t.flags.push('possible_duplicate');
      if (!first.flags.includes('possible_duplicate')) first.flags.push('possible_duplicate');
    } else seen.set(key, t);
  }
  return { tradelines, personal };
}

const REPORT_MARKERS = /\b(account|balance|credit|inquir|creditor|payment|report)\w*/gi;

export async function parseReportPdf(bytes: Uint8Array, ctx: ParseContext = {}): Promise<ParsedReport> {
  const empty = (error: ParserError, pageCount = 0): ParsedReport => ({
    ok: false,
    error,
    bureau: 'unknown_detected',
    bureauConfidence: 0,
    reportDate: null,
    score: null,
    scoreNote: null,
    pageCount,
    tradelines: [],
    confidence: 0,
    status: 'failed',
    parserVersion: PARSER_VERSION,
  });

  let extracted;
  try {
    extracted = await extractLines(bytes);
  } catch (err) {
    if (err instanceof ExtractFailure) return empty(err.code);
    throw err;
  }
  if (extracted.charCount < 80 * Math.max(1, extracted.pageCount) && extracted.charCount < 400) {
    return empty('unreadable_scan', extracted.pageCount);
  }
  return parseExtracted(extracted.lines, extracted.pageCount, ctx);
}

export function parseExtracted(lines: Line[], pageCount: number, ctx: ParseContext = {}): ParsedReport {
  const text = lines.map((l) => l.text).join('\n');
  const { bureau, confidence: bureauConfidence } = detectBureau(text);
  const markers = (text.match(REPORT_MARKERS) ?? []).length;
  const base = {
    bureau,
    bureauConfidence,
    reportDate: detectReportDate(lines),
    score: detectScore(text),
    scoreNote: null as string | null,
    pageCount,
    parserVersion: PARSER_VERSION,
  };
  if (bureau === 'unknown_detected' && markers < 15) {
    return { ...base, ok: false, error: 'wrong_document', tradelines: [], confidence: 0, status: 'failed' };
  }
  const { tradelines, personal } = parseLines(lines, ctx);
  if (!tradelines.length) {
    return { ...base, ok: false, error: 'zero_accounts', tradelines: [], confidence: 0, status: 'failed' };
  }
  const all = [...tradelines, ...personal];
  const confidence = round2(all.reduce((s, t) => s + t.parser_confidence, 0) / all.length);
  const status = bureau === 'unknown_detected' || !base.reportDate || confidence < LOW_CONFIDENCE ? 'needs_review' : 'parsed';
  return { ...base, ok: true, error: null, tradelines: all, confidence, status };
}

/** Plain-English messages for each failure (Screen 2 error states). */
export const PARSER_ERROR_COPY: Record<ParserError, { title: string; body: string; action: 'retry_photos' | 'remove_password' | 'right_file' | 'support' }> = {
  password_protected: {
    title: 'This PDF is password-protected',
    body: 'Open it on your computer or phone, save a copy without the password (Print → Save as PDF works), and upload that copy.',
    action: 'remove_password',
  },
  unreadable_scan: {
    title: 'We couldn’t read the text in this file',
    body: 'It looks like a scan or a photo. Download the PDF from annualcreditreport.com if you can, or take clearer photos: flat page, good light, the whole page in the frame.',
    action: 'retry_photos',
  },
  wrong_document: {
    title: 'That file doesn’t look like a credit report',
    body: 'We didn’t find a bureau name or account details in it. Your free reports are at annualcreditreport.com — download each one as a PDF and upload it here.',
    action: 'right_file',
  },
  zero_accounts: {
    title: 'We couldn’t find any accounts in this report',
    body: 'Some report formats are new to us. A person on our team will look at it with you — message support and we’ll attach this file for them.',
    action: 'support',
  },
  too_many_pages: {
    title: 'This file is longer than 30 pages',
    body: 'Upload one bureau’s report at a time. If a single report is longer, message support and we’ll help.',
    action: 'support',
  },
  corrupt_file: {
    title: 'We couldn’t open this file',
    body: 'It may be damaged or not a PDF. Try downloading it again, or upload photos of the pages instead.',
    action: 'right_file',
  },
};
