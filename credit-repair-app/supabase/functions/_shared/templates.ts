// Letter Template Library v1.0 (03-LETTER-TEMPLATES.md).
//
// Every letter is written as the consumer, in the first person, signed by the consumer. The app's
// name appears nowhere in a letter. Merge fields are filled from the User, Tradeline and Dispute
// records; a letter cannot be produced while any required field is missing — the caller gets a list
// of specific prompts instead, never a "[INSERT]" placeholder.
//
// Counsel must review all six templates before launch. Any wording change → bump TEMPLATE_VERSION;
// letters already generated keep the version they were generated with (Letter.template_version).

export const TEMPLATE_VERSION = 'v1.0';

export type TemplateType =
  | 'fcra_dispute_bureau'
  | 'debt_validation_collector'
  | 'goodwill_creditor'
  | 'pay_for_delete'
  | 'round2_followup'
  | 'cease_and_desist';

export const TEMPLATE_LABELS: Record<TemplateType, { code: string; title: string }> = {
  fcra_dispute_bureau: { code: 'A', title: 'FCRA inaccuracy dispute to a bureau' },
  debt_validation_collector: { code: 'B', title: 'Debt validation request to a collector' },
  goodwill_creditor: { code: 'C', title: 'Goodwill letter to a creditor' },
  pay_for_delete: { code: 'D', title: 'Pay-for-delete negotiation letter' },
  round2_followup: { code: 'E', title: 'Round-2 follow-up dispute' },
  cease_and_desist: { code: 'F', title: 'Cease-and-desist (collector communications)' },
};

export interface MergeData {
  consumer_full_name: string | null;
  consumer_address_line1: string | null;
  consumer_address_line2: string | null;
  consumer_city: string | null;
  consumer_state: string | null;
  consumer_zip: string | null;
  consumer_dob: string | null;
  consumer_ssn_last4: string | null;
  date_today: string;
  bureau_name?: string | null;
  bureau_address_block?: string[] | null;
  creditor_name?: string | null;
  collector_name?: string | null;
  collector_address_block?: string[] | null;
  creditor_address_block?: string[] | null;
  account_last4?: string | null;
  item_status?: string | null;
  item_balance?: string | null;
  date_opened?: string | null;
  date_of_first_delinquency?: string | null;
  dispute_reason_user_words?: string | null;
  round1_mailed_date?: string | null;
  round1_summary?: string | null;
  round1_received_estimate_date?: string | null;
  offer_amount?: string | null;
  validation_letter_date?: string | null;
}

export interface TemplateOptions {
  /** A: the ID + proof-of-address sentence is removed when the user won't enclose them. */
  enclosing_id_documents?: boolean;
  /** B: where the debt came up. */
  validation_source?: 'report' | 'contacted' | 'both';
  /** B: the user-editable basis sentence. */
  validation_basis?: 'not_recognized' | 'amount';
  /** C: what happened, in the user's own words. */
  goodwill_story?: string;
  /** C: completes "Since then I have …". */
  goodwill_since_then?: string;
  /** D: required pick. */
  p4d_option?: 'not_admitting' | 'accepts_debt';
  /** E: the recorded round-1 outcome decides which paragraph is inserted. */
  round1_outcome?: 'verified' | 'changed_partial' | 'no_response';
  /** E: what is still wrong and what is new since the first letter. */
  round2_whats_new?: string;
  /** F: required pick. */
  cnd_mode?: 'full_stop' | 'written_only';
  /** F: paired with a Template B validation request. */
  cnd_paired_with_validation?: boolean;
}

export type MissingAction = 'profile' | 'recipient_address' | 'letter_options' | 'item_details';

export interface MissingField {
  field: string;
  prompt: string;
  action: MissingAction;
}

export type RenderResult =
  | { ok: true; text: string; missing: [] }
  | { ok: false; text: null; missing: MissingField[] };

const PROMPTS: Record<string, { prompt: string; action: MissingAction }> = {
  consumer_full_name: { prompt: 'Add your full legal name in Settings → Profile. Letters must come from you.', action: 'profile' },
  consumer_address_line1: { prompt: 'Add your mailing address in Settings → Profile. Letters must come from you, so they need your return address.', action: 'profile' },
  consumer_city: { prompt: 'Add the city of your mailing address in Settings → Profile.', action: 'profile' },
  consumer_state: { prompt: 'Add the state of your mailing address in Settings → Profile.', action: 'profile' },
  consumer_zip: { prompt: 'Add the ZIP code of your mailing address in Settings → Profile.', action: 'profile' },
  consumer_dob: { prompt: 'Add your date of birth in Settings → Profile. Bureaus use it to find your file.', action: 'profile' },
  bureau_name: { prompt: 'Choose which bureau this letter goes to.', action: 'recipient_address' },
  bureau_address_block: { prompt: 'This bureau’s mailing address is missing. Message support so we can fix it.', action: 'recipient_address' },
  creditor_name: { prompt: 'Enter the creditor’s name as it appears on your report.', action: 'item_details' },
  collector_name: { prompt: 'Enter the collection agency’s name as it appears on your report or their letter.', action: 'item_details' },
  collector_address_block: { prompt: 'Where should this letter go? Enter the collector’s mailing address from your report or from their letter.', action: 'recipient_address' },
  creditor_address_block: { prompt: 'Where should this letter go? Enter the creditor’s mailing address from your report or a statement.', action: 'recipient_address' },
  dispute_reason_user_words: { prompt: 'Say what is wrong with this item, in your own words.', action: 'letter_options' },
  item_status: { prompt: 'Enter how the late payment is shown on your report (for example, “30 days late, March 2024”).', action: 'item_details' },
  date_opened: { prompt: 'When did you open this account? It’s shown on your report as “Date opened”.', action: 'item_details' },
  offer_amount: { prompt: 'Enter the amount you’re offering to pay.', action: 'letter_options' },
  p4d_option: { prompt: 'Choose whether you’re accepting that this debt is yours.', action: 'letter_options' },
  goodwill_story: { prompt: 'Explain what happened at the time, what has changed, and that the account is now current, if it is.', action: 'letter_options' },
  goodwill_since_then: { prompt: 'Finish the sentence “Since then I have …” — for example, “brought the account current”.', action: 'letter_options' },
  round1_mailed_date: { prompt: 'Your first letter’s mailing date is missing. Message support so we can fix it.', action: 'letter_options' },
  round1_outcome: { prompt: 'Record what happened with your first letter before drafting round 2.', action: 'letter_options' },
  round1_received_estimate_date: { prompt: 'Your first letter’s delivery estimate is missing. Message support so we can fix it.', action: 'letter_options' },
  round2_whats_new: { prompt: 'Tell the bureau what is still wrong and what is new since your first letter.', action: 'letter_options' },
  cnd_mode: { prompt: 'Choose: stop all contact, or written contact only.', action: 'letter_options' },
};

class Builder {
  lines: string[] = [];
  missing: MissingField[] = [];

  constructor(private data: MergeData) {}

  need(field: keyof MergeData | string, value?: string | null): string {
    const v = value !== undefined ? value : (this.data[field as keyof MergeData] as string | null | undefined);
    if (v === null || v === undefined || String(v).trim() === '') {
      if (!this.missing.some((m) => m.field === field)) {
        const p = PROMPTS[field] ?? { prompt: `Missing: ${field}`, action: 'letter_options' as MissingAction };
        this.missing.push({ field, ...p });
      }
      return '';
    }
    return String(v).trim();
  }

  needBlock(field: 'bureau_address_block' | 'collector_address_block' | 'creditor_address_block'): string[] {
    const v = this.data[field];
    if (!v || v.length === 0 || v.every((l) => !l.trim())) {
      this.need(field, null);
      return [];
    }
    return v.map((l) => l.trim()).filter(Boolean);
  }

  opt(field: keyof MergeData): string | null {
    const v = this.data[field];
    return typeof v === 'string' && v.trim() ? v.trim() : null;
  }

  add(...lines: string[]) {
    this.lines.push(...lines);
  }

  /** Adds one empty line, never two in a row (optional lines that were skipped leave no gaps). */
  blank() {
    if (this.lines.length && this.lines[this.lines.length - 1] !== '') this.lines.push('');
  }

  result(): RenderResult {
    if (this.missing.length) return { ok: false, text: null, missing: this.missing };
    return { ok: true, text: this.lines.join('\n').trim() + '\n', missing: [] };
  }
}

function senderBlock(b: Builder) {
  b.add(b.need('consumer_full_name'));
  const line2 = b.opt('consumer_address_line2');
  b.add(`${b.need('consumer_address_line1')}${line2 ? `, ${line2}` : ''}`);
  b.add(`${b.need('consumer_city')}, ${b.need('consumer_state')} ${b.need('consumer_zip')}`);
  b.blank();
  b.add(b.need('date_today'));
  b.blank();
}

/** Standard bureau letter header (Templates A and E). */
function bureauHeader(b: Builder) {
  senderBlock(b);
  b.add(...b.needBlock('bureau_address_block'));
  b.blank();
  b.add('Re: Request for investigation under the Fair Credit Reporting Act');
  b.add(`Name: ${b.need('consumer_full_name')}`);
  b.add(`Date of birth: ${b.need('consumer_dob')}`);
  const ssn = b.opt('consumer_ssn_last4');
  if (ssn) b.add(`Last 4 of Social Security number: XXX-XX-${ssn}`);
  b.add(
    `Current address: ${b.need('consumer_address_line1')}, ${b.need('consumer_city')}, ${b.need('consumer_state')} ${b.need('consumer_zip')}`,
  );
  b.blank();
}

function shownAs(b: Builder): string | null {
  const status = b.opt('item_status');
  const balance = b.opt('item_balance');
  if (status && balance) return `${status}, balance ${balance}`;
  if (status) return status;
  if (balance) return `balance ${balance}`;
  return null;
}

function signature(b: Builder) {
  b.add('Sincerely,', '', '', '', b.need('consumer_full_name'));
}

function templateA(b: Builder, o: TemplateOptions) {
  bureauHeader(b);
  b.add(`Dear ${b.need('bureau_name')},`);
  b.blank();
  b.add(
    'I am writing to dispute information in my credit report under the Fair Credit Reporting Act (FCRA), 15 U.S.C. § 1681i. I am disputing the item below because I believe it is inaccurate and/or incomplete, and I am asking you to investigate it and correct or remove it as the law requires.',
  );
  b.blank();
  b.add('Item I am disputing:');
  b.add(`  Creditor / reporter: ${b.need('creditor_name')}`);
  const last4 = b.opt('account_last4');
  if (last4) b.add(`  Account number (partial, as shown on my report): ending in ${last4}`);
  const shown = shownAs(b);
  if (shown) b.add(`  Shown on my report as: ${shown}`);
  const opened = b.opt('date_opened');
  if (opened) b.add(`  Date opened (as shown): ${opened}`);
  b.blank();
  b.add('What is wrong with this item:');
  b.add(`"${b.need('dispute_reason_user_words')}"`);
  b.blank();
  b.add(
    'Under 15 U.S.C. § 1681i(a), you are required to conduct a reasonable investigation of my dispute, free of charge, within 30 days of receiving this letter, and to notify the company that furnished this information so it can review its records. Under 15 U.S.C. § 1681i(a)(5), information that cannot be verified, or that is found to be inaccurate or incomplete, must be promptly deleted or modified.',
  );
  b.blank();
  b.add('I am also asking you to:');
  b.add(
    '1. Send me a description of the procedure you used to determine the accuracy of this item, including the name, address, and telephone number of any furnisher you contacted, as provided by 15 U.S.C. § 1681i(a)(6)–(7) — my right to this description under § 1681i(a)(7) applies if I request it, and I am requesting it with this letter.',
  );
  b.add(
    '2. Send me an updated copy of my credit report showing the correction or deletion, as provided by 15 U.S.C. § 1681i(d) and § 1681j.',
  );
  b.add(
    '3. Send the correction to every company that received my report in the past two years for employment purposes, and in the past six months for any other purpose, as provided by 15 U.S.C. § 1681i(d).',
  );
  b.blank();
  if (o.enclosing_id_documents !== false) {
    b.add(
      'I have enclosed a copy of a government-issued photo ID and a copy of a utility bill / bank statement showing my current address so you can verify my identity and address.',
    );
    b.blank();
  }
  b.add('Thank you for investigating this. Please send your results to me at the address above.');
  b.blank();
  signature(b);
}

function templateB(b: Builder, o: TemplateOptions) {
  senderBlock(b);
  b.add(b.need('collector_name'));
  b.add(...b.needBlock('collector_address_block'));
  b.blank();
  b.add('Re: Request for validation of debt');
  const last4 = b.opt('account_last4');
  if (last4) b.add(`Account reference (partial, as shown): ending in ${last4}`);
  b.add(`Original creditor (as shown): ${b.need('creditor_name')}`);
  const balance = b.opt('item_balance');
  if (balance) b.add(`Amount claimed: ${balance}`);
  b.blank();
  b.add(`Dear ${b.need('collector_name')},`);
  b.blank();
  const source = o.validation_source ?? 'report';
  const where = source === 'contacted'
    ? 'which you contacted me about'
    : source === 'both'
    ? 'which appears on my credit report and which you contacted me about'
    : 'which appears on my credit report';
  const basis = o.validation_basis === 'amount'
    ? `I am disputing the amount claimed of ${b.need('item_balance')}`
    : 'I do not recognize this debt as described';
  b.add(
    `I am writing about the debt referenced above, ${where}. ${basis}, and I am exercising my right under the Fair Debt Collection Practices Act, 15 U.S.C. § 1692g(b), to request validation of this debt.`,
  );
  b.blank();
  b.add('Please send me:');
  b.add('1. The name and address of the original creditor, and the amount of the original debt.');
  b.add('2. An itemized statement showing how the current amount was calculated, including any interest, fees, or charges added.');
  b.add('3. A copy of the agreement or other documents showing that I am responsible for this debt.');
  b.add('4. Documentation showing that you are authorized to collect this debt.');
  b.blank();
  b.add(
    'Until you provide this validation, I am disputing this debt, and I understand that under 15 U.S.C. § 1692g(b) you must stop collection activity on it until you mail me the verification. I also ask that you not report, or that you report as disputed, this debt to the credit bureaus while it remains unvalidated, consistent with your obligations under 15 U.S.C. § 1692e(8).',
  );
  b.blank();
  b.add('Please send your response to the address above. Please contact me in writing only about this matter.');
  b.blank();
  signature(b);
}

function templateC(b: Builder, o: TemplateOptions) {
  senderBlock(b);
  b.add(b.need('creditor_name'));
  b.add(...b.needBlock('creditor_address_block'));
  b.blank();
  b.add('Re: Request for a goodwill adjustment');
  const last4 = b.opt('account_last4');
  if (last4) b.add(`Account: ending in ${last4}`);
  b.blank();
  b.add(`Dear ${b.need('creditor_name')},`);
  b.blank();
  b.add(
    `I have been a customer since ${b.need('date_opened')} and I value this account. I am writing to ask for your help with a late payment reported on my account.`,
  );
  b.blank();
  b.add(b.need('goodwill_story', o.goodwill_story ?? null));
  b.blank();
  b.add(
    `The late payment was reported as: ${b.need('item_status')}. Since then I have ${b.need('goodwill_since_then', o.goodwill_since_then ?? null)}, and I intend to keep the account in good standing.`,
  );
  b.blank();
  b.add(
    'I understand you are under no obligation to change accurate reporting, and I know the Fair Credit Reporting Act requires information you report to be accurate. I am asking, as a courtesy, whether you would consider a goodwill adjustment to remove or amend this late payment on my reports to Equifax, Experian, and TransUnion. It would make a real difference to me, and I would be grateful.',
  );
  b.blank();
  b.add('Thank you for considering it. If you need anything further from me, I can be reached at the address above.');
  b.blank();
  signature(b);
}

function templateD(b: Builder, o: TemplateOptions) {
  senderBlock(b);
  b.add(b.need('collector_name'));
  b.add(...b.needBlock('collector_address_block'));
  b.blank();
  const last4 = b.opt('account_last4');
  b.add(last4 ? `Re: Offer to resolve account ending in ${last4}` : 'Re: Offer to resolve the account referenced below');
  b.add(`Original creditor: ${b.need('creditor_name')}`);
  const balance = b.opt('item_balance');
  if (balance) b.add(`Amount shown: ${balance}`);
  b.blank();
  b.add(`Dear ${b.need('collector_name')},`);
  b.blank();
  b.add('I am writing to propose a way to resolve the account referenced above.');
  b.blank();
  const amount = b.need('offer_amount');
  if (o.p4d_option === 'not_admitting') {
    b.add(
      `I am not admitting that this debt is mine or that the amount is correct. To resolve this matter without further dispute, I am offering to pay ${amount} in exchange for the terms below.`,
    );
  } else if (o.p4d_option === 'accepts_debt') {
    b.add(`I am offering to pay ${amount} to settle this account in full, in exchange for the terms below.`);
  } else {
    b.need('p4d_option', null);
  }
  b.blank();
  b.add('Terms I am asking for, in writing, before I pay:');
  b.add(
    `1. You agree that within 30 days of receiving my payment of ${amount}, you will request deletion of this account/tradeline from every credit bureau you report to (Equifax, Experian, and TransUnion), and you will not re-report it.`,
  );
  b.add(
    '2. You agree that this payment settles the account in full, that no balance remains, and that the remaining balance (if any) will not be sold or assigned to another collector.',
  );
  b.add('3. You confirm this agreement in writing — on your letterhead, referencing this account — before I send payment.');
  b.blank();
  b.add(
    'If you agree, please send me that written confirmation. Once I receive it, I will send payment by cashier’s check or money order (not by electronic access to my bank account) within 14 days, and I will keep your confirmation with my records.',
  );
  b.blank();
  b.add('This offer is open for 30 days from the date of this letter. Thank you for considering it.');
  b.blank();
  signature(b);
}

function templateE(b: Builder, o: TemplateOptions) {
  bureauHeader(b);
  b.add(`Dear ${b.need('bureau_name')},`);
  b.blank();
  b.add(`I am writing to follow up on a dispute I sent you on ${b.need('round1_mailed_date')} about the item below. ${b.need('round1_summary')}`);
  b.blank();
  if (o.round1_outcome === 'verified' || o.round1_outcome === 'changed_partial') {
    b.add(
      `You reported that this information was verified. The item is still inaccurate: ${stripFinalPeriod(b.need('dispute_reason_user_words'))}. I am disputing it again with the additional information in this letter, and I ask you to reinvestigate under 15 U.S.C. § 1681i(a). A reinvestigation must be reasonable: if you contacted the furnisher, please go beyond a bare confirmation and consider the documents and facts I am providing. If the information cannot be verified as accurate and complete, it must be deleted or corrected under 15 U.S.C. § 1681i(a)(5).`,
    );
  } else if (o.round1_outcome === 'no_response') {
    b.add(
      `I have not received the results of your investigation, and the 30-day period in 15 U.S.C. § 1681i(a)(1) has passed since you received my letter on or about ${b.need('round1_received_estimate_date')}. Please complete the investigation now and send me the results, or delete the disputed information if it cannot be verified.`,
    );
  } else {
    b.need('round1_outcome', null);
  }
  b.blank();
  b.add('Item I am disputing:');
  b.add(`  Creditor / reporter: ${b.need('creditor_name')}`);
  const last4 = b.opt('account_last4');
  if (last4) b.add(`  Account number (partial): ending in ${last4}`);
  const shown = shownAs(b);
  if (shown) b.add(`  Shown on my report as: ${shown}`);
  b.blank();
  b.add(b.need('round2_whats_new', o.round2_whats_new ?? null));
  b.blank();
  b.add(
    'I am again requesting: (1) a description of the procedure used to verify this item, including who you contacted, under 15 U.S.C. § 1681i(a)(6)–(7); (2) an updated copy of my report reflecting the outcome; and (3) corrected reports sent as provided in 15 U.S.C. § 1681i(d). If you consider any part of this dispute frivolous or irrelevant, please notify me as required by 15 U.S.C. § 1681i(a)(3), stating the specific reason and what additional information you require.',
  );
  b.blank();
  b.add('Please send your response to the address above.');
  b.blank();
  signature(b);
}

function templateF(b: Builder, o: TemplateOptions) {
  senderBlock(b);
  b.add(b.need('collector_name'));
  b.add(...b.needBlock('collector_address_block'));
  b.blank();
  const last4 = b.opt('account_last4');
  b.add(last4 ? `Re: Cease communications — account ending in ${last4}` : 'Re: Cease communications');
  b.add(`Original creditor (as shown): ${b.need('creditor_name')}`);
  b.blank();
  b.add(`Dear ${b.need('collector_name')},`);
  b.blank();
  b.add(
    'Under the Fair Debt Collection Practices Act, 15 U.S.C. § 1692c(c), I am notifying you in writing to stop communicating with me about the debt referenced above.',
  );
  b.blank();
  if (o.cnd_mode === 'full_stop') {
    b.add(
      'Do not call me, write to me, or contact me in any other way about this debt, except as the law allows: to tell me you are ending your collection efforts, or to notify me of a specific action you intend to take.',
    );
  } else if (o.cnd_mode === 'written_only') {
    b.add(
      'Do not contact me by telephone at any number, and do not contact me at my workplace. Any necessary communication must be in writing to the address above.',
    );
  } else {
    b.need('cnd_mode', null);
  }
  b.blank();
  let closing =
    'I understand this notice does not resolve whether the debt is valid, and I am not admitting that this debt is mine or that the amount is correct.';
  if (o.cnd_paired_with_validation) {
    const sent = b.opt('validation_letter_date');
    closing += sent
      ? ` My separate request for validation of this debt, sent on ${sent}, stands.`
      : ' My separate request for validation of this debt, sent with this letter, stands.';
  }
  b.add(closing);
  b.blank();
  b.add('Please confirm in writing that you have received this notice and will comply with it.');
  b.blank();
  signature(b);
}

function stripFinalPeriod(s: string): string {
  return s.replace(/[.\s]+$/, '');
}

const RENDERERS: Record<TemplateType, (b: Builder, o: TemplateOptions) => void> = {
  fcra_dispute_bureau: templateA,
  debt_validation_collector: templateB,
  goodwill_creditor: templateC,
  pay_for_delete: templateD,
  round2_followup: templateE,
  cease_and_desist: templateF,
};

export function renderTemplate(type: TemplateType, data: MergeData, options: TemplateOptions = {}): RenderResult {
  const b = new Builder(data);
  RENDERERS[type](b, options);
  return b.result();
}

/** Bounded, plain user text for the editable sections. */
export const USER_TEXT_MAX = 600;

export function cleanUserText(input: unknown): { ok: true; value: string } | { ok: false; message: string } {
  if (typeof input !== 'string') return { ok: false, message: 'Please type a few words.' };
  const value = input
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '')
    .replace(/[{}[\]<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!value) return { ok: false, message: 'Please type a few words.' };
  if (value.length > USER_TEXT_MAX) {
    return { ok: false, message: `Please keep this under ${USER_TEXT_MAX} characters — short and specific works best.` };
  }
  return { ok: true, value };
}

export interface ChecklistSection {
  title: string;
  items: string[];
}

/** Mailing Checklist — shown in Letter Studio, in every PDF bundle, and in Progress exports. */
export function mailingChecklist(types: TemplateType[]): ChecklistSection[] {
  const sections: ChecklistSection[] = [
    {
      title: 'For every letter',
      items: [
        'Print the final PDF. Check your name, address, and the account details one more time.',
        'Sign by hand in ink. An unsigned or computer-signed letter looks third-party and can be rejected.',
        'Keep a copy of the signed letter for yourself (photo or scan is fine — the app also keeps your generated copy).',
        'Send by USPS Certified Mail with Return Receipt Requested for bureau disputes and validation letters. It costs a few dollars at the post office and gives you proof of mailing and delivery. Keep the white mailing receipt and the green return card when it comes back.',
        'Enter the tracking number and mailing date in the Tracker the same day.',
        'Never send originals — copies only. Never send your full Social Security card; a copy of a photo ID and the last 4 of your SSN in the letter are sufficient for bureau identity checks.',
        'Mail each bureau its own letter in its own envelope. One envelope to one bureau does not dispute the item at the others.',
      ],
    },
  ];
  if (types.some((t) => t === 'fcra_dispute_bureau' || t === 'round2_followup')) {
    sections.push({
      title: 'Bureau disputes — also enclose',
      items: [
        'Copy of a government-issued photo ID (driver’s license or passport).',
        'Copy of proof of current address (utility bill or bank statement showing your name and address, dated within the last 60 days).',
        'Optional but helpful: a copy of the report page with the disputed item circled.',
      ],
    });
  }
  if (types.some((t) => t !== 'fcra_dispute_bureau' && t !== 'round2_followup')) {
    const items = ['No ID documents needed — the partial account reference is enough.'];
    if (types.includes('pay_for_delete')) {
      items.push('For pay-for-delete: do not send any payment with this letter. Payment goes only after you receive their written agreement.');
    }
    sections.push({ title: 'Collector and creditor letters', items });
  }
  return sections;
}

/** Notices shown in Letter Studio for a template. `persistent` notices can't be dismissed. */
export function templateNotices(type: TemplateType): { title: string; body: string[]; persistent: boolean }[] {
  switch (type) {
    case 'debt_validation_collector':
      return [{
        title: 'Timing',
        body: [
          'If you dispute a debt in writing within 30 days of the collector’s first written notice, the collector must stop collecting until it mails you verification (FDCPA § 809, 15 U.S.C. § 1692g).',
          'You can still ask for validation after 30 days, but that automatic stop-collection protection may no longer apply.',
        ],
        persistent: true,
      }];
    case 'goodwill_creditor':
      return [{
        title: 'A goodwill letter asks for a favor',
        body: ['The creditor doesn’t have to say yes, and many say no. It works best when the account is now current and the lateness was a one-time event.'],
        persistent: true,
      }];
    case 'pay_for_delete':
      return [{
        title: 'Before you send this',
        body: [
          'Get the agreement in writing before you pay anything. An oral promise to delete is not protection.',
          'Paying an old debt can, in some states, restart the statute of limitations on suing for it. If the debt is old or large, consider talking to a consumer attorney first (Support can explain the general issue; we are not lawyers).',
          'Creditors and collectors are not required to agree, and some bureaus and furnishers decline pay-for-delete as a policy. Never pay first on a promise to “see what we can do.”',
          'Full balance gives you the strongest position. Settlement offers are common, but deletion is still the other side’s choice.',
        ],
        persistent: true,
      }];
    case 'cease_and_desist':
      return [{
        title: 'What this letter does — and doesn’t do',
        body: [
          'Stopping contact does not erase the debt or stop the collector from reporting it, or from suing if the debt is within the statute of limitations. It stops the calls and letters, with two narrow exceptions written into the letter.',
          'This right (FDCPA § 805(c)) applies to third-party collectors, not usually to the original creditor collecting its own debt.',
          'This letter is about contact, not about whether the debt is valid. You can pair it with a debt validation request.',
        ],
        persistent: true,
      }];
    default:
      return [];
  }
}

/** Plain-English side panel for a letter. */
export function letterExplainer(type: TemplateType, ctx: { recipient: string; item: string; amount?: string | null; round1Date?: string | null }) {
  switch (type) {
    case 'fcra_dispute_bureau':
      return {
        says: `You’re asking ${ctx.recipient} to investigate ${ctx.item} because you believe it is inaccurate or incomplete. You also ask how they checked it, and for an updated copy of your report.`,
        next: `${ctx.recipient} has about 30 days from receiving your letter to investigate and reply to you.`,
        attach: 'A copy of your photo ID and a copy of a recent utility bill or bank statement with your address. Optional: the report page with the item circled.',
      };
    case 'debt_validation_collector':
      return {
        says: `You’re asking ${ctx.recipient} to prove ${ctx.item} is yours and the amount is right, and to stop collecting until they do.`,
        next: 'There is no fixed deadline for a collector to answer, but they must stop collecting this debt until they mail you verification. Record what they send — or that nothing came.',
        attach: 'No ID documents needed. The partial account reference is enough.',
      };
    case 'goodwill_creditor':
      return {
        says: `You’re asking ${ctx.recipient}, as a courtesy, to remove or adjust an accurate late payment on ${ctx.item}. You explain what happened and that the account is in good standing.`,
        next: 'The creditor doesn’t have to say yes, and many say no. If they agree, they update what they report to the bureaus.',
        attach: 'No ID documents needed.',
      };
    case 'pay_for_delete':
      return {
        says: `You’re offering ${ctx.recipient} ${ctx.amount ?? 'a payment'} in exchange for deleting ${ctx.item} from your reports — and asking for their agreement in writing before you pay.`,
        next: 'Wait for their written agreement on their letterhead. Do not send any payment until you have it.',
        attach: 'Nothing. Do not send any payment with this letter.',
      };
    case 'round2_followup':
      return {
        says: `You’re following up on your ${ctx.round1Date ?? 'earlier'} dispute with ${ctx.recipient} about ${ctx.item}, explaining what is still wrong and asking them to reinvestigate.`,
        next: `${ctx.recipient} has about 30 days from receiving this letter to reinvestigate and reply to you.`,
        attach: 'A copy of your photo ID, proof of address, and any new documents that support what you wrote.',
      };
    case 'cease_and_desist':
      return {
        says: `You’re telling ${ctx.recipient} to stop contacting you about ${ctx.item}, or to contact you in writing only.`,
        next: 'This stops calls and letters, with narrow exceptions. It doesn’t erase the debt, stop it from being reported, or prevent a lawsuit.',
        attach: 'No ID documents needed.',
      };
  }
}

export function templateForStrategy(strategy: string, round: number): TemplateType {
  if (round > 1) return 'round2_followup';
  switch (strategy) {
    case 'debt_validation':
      return 'debt_validation_collector';
    case 'goodwill':
      return 'goodwill_creditor';
    case 'pay_for_delete':
      return 'pay_for_delete';
    case 'cease_and_desist':
      return 'cease_and_desist';
    default:
      return 'fcra_dispute_bureau';
  }
}
