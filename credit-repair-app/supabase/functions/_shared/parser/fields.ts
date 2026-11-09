// Field parsing helpers for credit reports: dates, money, masked account numbers, label dictionary,
// and the rules that decide an item's category.

import type { ItemCategory } from '../strategy.ts';

export type AccountType =
  | 'collection' | 'credit_card' | 'auto_loan' | 'mortgage' | 'student_loan' | 'personal_loan' | 'medical'
  | 'utility' | 'other';

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function year(y: string): number {
  const n = Number(y);
  if (y.length === 2) return n < 50 ? 2000 + n : 1900 + n;
  return n;
}

function valid(y: number, m: number, d: number): boolean {
  if (y < 1950 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export interface ParsedDate {
  date: string;
  precision: 'day' | 'month';
}

/** Parses the date formats bureaus print. Month-only dates resolve to the 1st of the month. */
export function parseDate(input: string | null | undefined): ParsedDate | null {
  if (!input) return null;
  const s = input.trim();
  let m = /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/.exec(s);
  if (m) {
    const y = year(m[3]), mo = Number(m[1]), d = Number(m[2]);
    return valid(y, mo, d) ? { date: `${y}-${pad(mo)}-${pad(d)}`, precision: 'day' } : null;
  }
  m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(s);
  if (m) {
    const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
    return valid(y, mo, d) ? { date: m[0], precision: 'day' } : null;
  }
  m = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/i.exec(s);
  if (m) {
    const y = Number(m[3]), mo = MONTHS[m[1].toLowerCase()], d = Number(m[2]);
    return valid(y, mo, d) ? { date: `${y}-${pad(mo)}-${pad(d)}`, precision: 'day' } : null;
  }
  m = /\b(\d{1,2})\/(\d{4})\b/.exec(s);
  if (m) {
    const y = Number(m[2]), mo = Number(m[1]);
    return valid(y, mo, 1) ? { date: `${y}-${pad(mo)}-01`, precision: 'month' } : null;
  }
  m = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)[a-z]*\.?,?\s+(\d{4})\b/i.exec(s);
  if (m) {
    const y = Number(m[2]), mo = MONTHS[m[1].toLowerCase()];
    return valid(y, mo, 1) ? { date: `${y}-${pad(mo)}-01`, precision: 'month' } : null;
  }
  return null;
}

/** "$1,284", "$1,284.00", "1284", "-$12" → cents. "N/A", "--", "" → null. */
export function parseMoney(input: string | null | undefined): number | null {
  if (!input) return null;
  const m = /(-)?\$?\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/.exec(input.replace(/\s+(?=\d)/g, ''));
  if (!m) return null;
  const dollars = Number(m[2].replace(/,/g, ''));
  const cents = m[3] ? Number(m[3].padEnd(2, '0')) : 0;
  if (!Number.isFinite(dollars) || dollars > 10_000_000) return null;
  return (m[1] ? -1 : 1) * (dollars * 100 + cents);
}

/**
 * Masked account number → "XXXX1234" (last 4 only — never store a full number). When the report
 * prints leading digits and masks the end ("4266841234XXXX"), there is no last 4: returns "XXXX".
 */
export function maskAccount(input: string | null | undefined): { masked: string; last4: string | null } | null {
  if (!input) return null;
  const s = input.replace(/\s+/g, '');
  if (!/[0-9Xx*•.]/.test(s) || s.length < 3) return null;
  const trailing = /(\d{4})[^0-9A-Za-z]*$/.exec(s);
  if (trailing && !/[Xx*•]$/.test(s)) return { masked: `XXXX${trailing[1]}`, last4: trailing[1] };
  const anyDigits = /\d/.test(s);
  return anyDigits || /[Xx*•]{3,}/.test(s) ? { masked: 'XXXX', last4: null } : null;
}

// ------------------------------------------------------------------------------------------------
// Label dictionary. Primary labels → 0.95 confidence; secondary labels → 0.85.
// ------------------------------------------------------------------------------------------------
export type FieldKey =
  | 'creditor_name' | 'collector_name' | 'original_creditor' | 'account_number' | 'account_type' | 'status'
  | 'balance' | 'original_amount' | 'date_opened' | 'dofd' | 'last_reported' | 'inquiry_date' | 'address'
  | 'comments' | 'payment_history' | 'responsibility' | 'credit_limit';

interface LabelDef {
  key: FieldKey;
  primary: string[];
  secondary?: string[];
}

export const LABELS: LabelDef[] = [
  { key: 'creditor_name', primary: ['Account Name', 'Creditor Name', 'Company Name', 'Creditor'], secondary: ['Company', 'Subscriber Name', 'Furnisher', 'Lender'] },
  { key: 'collector_name', primary: ['Collection Agency', 'Collection Company', 'Agency Name'] },
  { key: 'original_creditor', primary: ['Original Creditor Name', 'Original Creditor'], secondary: ['Creditor Classification'] },
  { key: 'account_number', primary: ['Account Number', 'Account No.', 'Account No', 'Account #', 'Acct #', 'Acct Number'], secondary: ['Account Num'] },
  { key: 'account_type', primary: ['Loan/Account Type', 'Account Type', 'Loan Type', 'Type of Account'], secondary: ['Kind of Business', 'Type'] },
  { key: 'status', primary: ['Account Status', 'Pay Status', 'Payment Status', 'Status'], secondary: ['Current Status', 'Condition', 'Account Condition', 'Rating'] },
  { key: 'comments', primary: ['Comments', 'Comment', 'Remarks', 'Status Detail'], secondary: ['Narrative', 'Additional Information'] },
  { key: 'balance', primary: ['Current Balance', 'Reported Balance', 'Balance Owed', 'Balance'], secondary: ['Amount Owed', 'Amount Past Due', 'Past Due Amount', 'Amount'] },
  { key: 'original_amount', primary: ['Original Amount', 'Original Balance', 'Original Loan Amount'], secondary: ['High Balance', 'Highest Balance', 'High Credit'] },
  { key: 'credit_limit', primary: ['Credit Limit', 'Limit'] },
  { key: 'date_opened', primary: ['Date Opened', 'Open Date', 'Date Open', 'Opened'], secondary: ['Date Assigned', 'Date Placed for Collection'] },
  { key: 'dofd', primary: ['Date of First Delinquency', 'Date of 1st Delinquency', 'First Delinquency', 'DOFD'], secondary: ['Date of Delinquency', 'Delinquency First Reported'] },
  { key: 'last_reported', primary: ['Date Reported', 'Last Reported', 'Date Updated', 'Status Updated', 'Last Updated'], secondary: ['Balance Updated', 'Reported', 'Updated'] },
  { key: 'inquiry_date', primary: ['Inquiry Date', 'Date of Inquiry', 'Requested On', 'Date Requested'], secondary: ['Inquired On'] },
  { key: 'address', primary: ['Creditor Address', 'Mailing Address', 'Address'], secondary: ['Contact Information', 'Contact'] },
  { key: 'payment_history', primary: ['Payment History', 'Late Payment History', 'Times Late'], secondary: ['Late Payments', 'Delinquencies'] },
  { key: 'responsibility', primary: ['Responsibility', 'Account Ownership', 'Ownership'] },
];

interface CompiledLabel {
  key: FieldKey;
  label: string;
  confidence: number;
  re: RegExp;
  exact: RegExp;
}

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\/#]/g, '\\$&');
}

const COMPILED: CompiledLabel[] = LABELS.flatMap((def) => [
  ...def.primary.map((label) => ({ key: def.key, label, confidence: 0.95 })),
  ...(def.secondary ?? []).map((label) => ({ key: def.key, label, confidence: 0.85 })),
])
  .sort((a, b) => b.label.length - a.label.length) // longest label first ("Original Creditor Name" before "Creditor")
  .map((l) => ({
    ...l,
    re: new RegExp(`^${escapeRe(l.label)}\\s*(?::|-\\s|\\s{2,}|\\s(?=[$\\d>]))\\s*(.+)$`, 'i'),
    exact: new RegExp(`^${escapeRe(l.label)}\\s*:?$`, 'i'),
  }));

/** "Balance: $1,284" | "Balance  $1,284" | "Balance $1,284" → { key: 'balance', value: '$1,284' } */
export function matchLabelValue(cell: string): { key: FieldKey; label: string; value: string; confidence: number } | null {
  const text = cell.trim();
  for (const l of COMPILED) {
    const m = l.re.exec(text);
    if (m && m[1].trim()) return { key: l.key, label: l.label, value: m[1].trim(), confidence: l.confidence };
  }
  return null;
}

/** A cell that is only a label ("Balance" or "Balance:") — the value is the next cell. */
export function matchLabelOnly(cell: string): { key: FieldKey; label: string; confidence: number } | null {
  const text = cell.trim();
  for (const l of COMPILED) if (l.exact.test(text)) return { key: l.key, label: l.label, confidence: l.confidence };
  return null;
}

export function isLabelish(cell: string): boolean {
  return !!(matchLabelOnly(cell) || matchLabelValue(cell));
}

// ------------------------------------------------------------------------------------------------
// Sections
// ------------------------------------------------------------------------------------------------
export type Section =
  | 'personal' | 'accounts' | 'negative' | 'positive' | 'collections' | 'public_records' | 'hard_inquiries'
  | 'soft_inquiries' | 'other';

const SECTION_PATTERNS: Array<[RegExp, Section]> = [
  [/^(personal information|personal info|identification|your personal information|names? reported|addresses? reported|employment( history| information)?)$/i, 'personal'],
  [/^(collections?|collection accounts?)$/i, 'collections'],
  [/^(public records?|bankruptcies|public record information)$/i, 'public_records'],
  [/^(adverse accounts?|potentially negative items?|negative items?|accounts with adverse information|derogatory accounts?|negative accounts?)$/i, 'negative'],
  [/^(satisfactory accounts?|accounts in good standing|positive accounts?|good standing accounts?)$/i, 'positive'],
  [/^(revolving accounts?|installment accounts?|mortgage accounts?|other accounts?|open accounts?|closed accounts?|credit accounts?|accounts?|account information|credit items?|trade ?lines?)$/i, 'accounts'],
  [/^(hard inquiries|regular inquiries|credit inquiries|requests viewed by others|inquiries that may impact your credit rating|inquiries|hard inquiry)$/i, 'hard_inquiries'],
  [/^(soft inquiries|promotional inquiries|account review inquiries|requests viewed only by you|inquiries that do not impact your credit rating|other inquiries)$/i, 'soft_inquiries'],
  [/^(consumer statements?|summary|credit summary|account summary|report summary|dispute information|contact information|how to dispute|your rights|important information)$/i, 'other'],
];

export function sectionOf(line: string): Section | null {
  const t = line.trim().replace(/\s*\(\d+\)\s*$/, '').replace(/[:.]$/, '');
  if (t.length > 60) return null;
  for (const [re, s] of SECTION_PATTERNS) if (re.test(t)) return s;
  return null;
}

// ------------------------------------------------------------------------------------------------
// Categorization
// ------------------------------------------------------------------------------------------------
export function accountTypeOf(typeText: string | null, creditor: string, section: Section | null): AccountType {
  const t = `${typeText ?? ''} ${creditor}`.toLowerCase();
  if (section === 'collections' || /collection|debt buyer|recovery/.test(typeText?.toLowerCase() ?? '')) return 'collection';
  if (/medical|hospital|health|clinic|physician|radiology|ambulance|emergency/.test(t)) return 'medical';
  if (/mortgage|real estate|home equity|heloc/.test(t)) return 'mortgage';
  if (/auto|vehicle|automobile|motor/.test(t)) return 'auto_loan';
  if (/student|education|navient|nelnet|sallie|dept of ed|great lakes|aidvantage|mohela/.test(t)) return 'student_loan';
  if (/utility|utilities|electric|energy|gas co|water|telecom|wireless|cellular|mobile|verizon|t-mobile|at&t|comcast|spectrum|cable|phone/.test(t)) return 'utility';
  if (/credit card|revolving|charge card|card|flexible spending/.test(t)) return 'credit_card';
  if (/installment|personal|unsecured|loan/.test(t)) return 'personal_loan';
  return 'other';
}

export interface CategoryResult {
  category: ItemCategory;
  confidence: number;
}

const LATE_RE = /\b(30|60|90|120|150|180)\s*(?:\+\s*)?days?\s*(?:late|past due|delinquent)|late payments?|was late|past due|delinquen/i;

export function categorize(input: {
  section: Section | null;
  status: string | null;
  comments: string | null;
  accountType: AccountType;
  lateCounts: Record<string, number> | null;
}): CategoryResult {
  const s = `${input.status ?? ''} ${input.comments ?? ''}`.toLowerCase();
  if (/bankrupt|chapter\s*(7|11|13)\b|included in (bk|bankruptcy)|discharged/.test(s)) return { category: 'bankruptcy', confidence: 0.95 };
  if (/foreclos/.test(s)) return { category: 'foreclosure', confidence: 0.95 };
  if (/reposs|voluntary surrender|\brepo\b/.test(s)) return { category: 'repossession', confidence: 0.95 };
  if (/collection|placed for collection|transferred to (a )?collection|debt buyer/.test(s)) return { category: 'collection', confidence: 0.95 };
  if (input.section === 'collections' || input.accountType === 'collection') return { category: 'collection', confidence: 0.9 };
  if (/charge[\s-]?off|charged[\s-]?off|chargeoff|written off|profit and loss|bad debt/.test(s)) return { category: 'charge_off', confidence: 0.95 };
  const lates = input.lateCounts ? Object.values(input.lateCounts).reduce((a, b) => a + b, 0) : 0;
  if (LATE_RE.test(s) && !/never late|not late|\b0 days late/.test(s)) return { category: 'late_payment', confidence: 0.92 };
  if (lates > 0) return { category: 'late_payment', confidence: 0.85 };
  if (input.section === 'public_records') return { category: 'other_negative', confidence: 0.8 };
  if (/pays? as agreed|never late|current|paid|closed|open|in good standing|exceptional|transferred|refinanced|ok\b/.test(s)) {
    return { category: 'positive_or_neutral', confidence: 0.92 };
  }
  if (input.section === 'negative') return { category: 'other_negative', confidence: 0.75 };
  if (input.section === 'positive') return { category: 'positive_or_neutral', confidence: 0.9 };
  return { category: 'positive_or_neutral', confidence: 0.7 };
}

/** Late-payment counts from text such as "30 days late: 2", "Times 60 days late 1", "30/60/90: 2/1/0". */
export function lateCounts(text: string): Record<string, number> | null {
  const counts: Record<string, number> = {};
  const add = (days: string, n: number) => {
    if (n > 0 && n < 100) counts[days] = Math.max(counts[days] ?? 0, n);
  };
  const triple = /30\s*\/\s*60\s*\/\s*90\+?\s*(?:days?\s*(?:late|past due))?\s*[:\-]?\s*(\d+)\s*\/\s*(\d+)\s*\/\s*(\d+)/i.exec(text);
  if (triple) {
    add('30', Number(triple[1]));
    add('60', Number(triple[2]));
    add('90', Number(triple[3]));
  }
  for (const m of text.matchAll(/(?:times\s+)?(30|60|90|120|150|180)\s*\+?\s*days?\s*(?:late|past due)\s*(?:times)?\s*[:\-]?\s*(\d+)\b/gi)) add(m[1], Number(m[2]));
  for (const m of text.matchAll(/\blate\s*(30|60|90|120)\s*[:\-]\s*(\d+)\b/gi)) add(m[1], Number(m[2]));
  return Object.keys(counts).length ? counts : null;
}

/** Counts late markers in a month-by-month payment grid: "OK OK 30 60 OK CO …". */
export function gridLateCounts(text: string): Record<string, number> | null {
  const tokens = text.toUpperCase().split(/[\s|,]+/).filter(Boolean);
  if (tokens.length < 6) return null;
  const known = tokens.filter((t) => /^(OK|C|ND|X|-|30|60|90|120|150|180|CO|VS|R|F|B)$/.test(t));
  if (known.length < tokens.length * 0.8) return null;
  const counts: Record<string, number> = {};
  for (const t of known) if (/^(30|60|90|120|150|180)$/.test(t)) counts[t] = (counts[t] ?? 0) + 1;
  return Object.keys(counts).length ? counts : null;
}

export function looksLikeName(line: string): boolean {
  const t = line.trim();
  if (t.length < 3 || t.length > 60) return false;
  if (/^(page \d+|\d+ of \d+)$/i.test(t)) return false;
  if (/\b[A-Z]{2}\s+\d{5}(-\d{4})?\s*$/.test(t)) return false; // "SAN DIEGO, CA 92108" is an address line
  if (isLabelish(t)) return false;
  const letters = (t.match(/[A-Za-z]/g) ?? []).length;
  if (letters < 3 || letters < t.replace(/\s/g, '').length * 0.6) return false;
  // Mostly upper-case words, the way bureaus print company names.
  const upper = (t.match(/[A-Z]/g) ?? []).length;
  return upper >= letters * 0.6;
}
