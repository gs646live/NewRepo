// Versioned legal documents (04-COMPLIANCE-CHECKLIST.md §1–§3).
//
// These are DRAFTS for counsel. Counsel must supply / approve the final text, add any state-specific
// disclosures, and confirm the business identity before anyone is charged. The screens load these
// documents by version — they are never shortened or paraphrased in the UI. A new wording is a new
// version: add it, set CURRENT_*_VERSION, and existing users re-acknowledge before any new charge.
//
// Markup used by the app and the PDF renderer:
//   "# "  title        "## " heading        "- " bullet
//   "!! " conspicuous statement (bold, larger type)        "> " plain-English summary note

export type LegalDocType = 'esign_consent' | 'disclosure' | 'contract' | 'privacy_summary';

export interface Business {
  legalName: string;
  address: string;
  supportEmail: string;
}

export function businessFromEnv(): Business {
  return {
    legalName: Deno.env.get('BUSINESS_LEGAL_NAME') || '[Company legal name — set BUSINESS_LEGAL_NAME before launch]',
    address: Deno.env.get('BUSINESS_ADDRESS') || '[Principal place of business — set BUSINESS_ADDRESS before launch]',
    supportEmail: Deno.env.get('SUPPORT_EMAIL') || 'support@example.com',
  };
}

export type LegalStatus = 'draft' | 'counsel_approved';

/** Flip to 'counsel_approved' only when counsel has signed off on every document version. */
export const LEGAL_STATUS = 'draft' as LegalStatus;

export const CURRENT_VERSIONS: Record<LegalDocType, string> = {
  esign_consent: 'esign-v0.9-draft',
  disclosure: 'disclosure-v0.9-draft',
  contract: 'contract-v0.9-draft',
  privacy_summary: 'privacy-v0.9-draft',
};

export interface LegalDocument {
  type: LegalDocType;
  version: string;
  status: LegalStatus;
  title: string;
  /** Plain-English summary, shown above the document and clearly labeled as a summary. */
  summary: string[];
  body: string;
}

export function esignConsent(): LegalDocument {
  return {
    type: 'esign_consent',
    version: CURRENT_VERSIONS.esign_consent,
    status: LEGAL_STATUS,
    title: 'Consent to electronic records and signatures',
    summary: [
      'You’ll read your rights and your contract on screen and sign by typing your name.',
      'You can download every document, and ask for a paper copy for free, anytime.',
    ],
    body: [
      '# Consent to electronic records and signatures',
      'To sign up, we need your consent to give you documents electronically and to let you sign them electronically.',
      '## What you are agreeing to',
      '- We will provide your “Consumer Credit File Rights Under State and Federal Law” disclosure, your service contract, your Notice of Cancellation, receipts, and other notices electronically — in the app and by email.',
      '- You may sign your contract electronically by typing your full legal name and tapping “Agree and sign”. Your typed name is your signature.',
      '## Your choices',
      '- You can ask for a paper copy of any document at no charge by messaging support in the app.',
      '- You can withdraw this consent at any time by messaging support. Withdrawing consent does not cancel your plan; to cancel, use Billing → Cancel subscription.',
      '- Keep your email address up to date in Settings so you receive copies.',
      '## What you need',
      '- A device that can open PDF files, and an email address. You can view and download every document in the app under More → Legal documents.',
    ].join('\n'),
  };
}

/** 15 U.S.C. § 1679c(a). Counsel: verify against the official U.S. Code before launch. */
export function disclosure(state?: string | null): LegalDocument {
  const stateSection = state
    ? [
      '## Additional disclosures for your state',
      `> Counsel will supply any disclosure required for residents of ${state}. None is included in this draft.`,
    ]
    : [];
  return {
    type: 'disclosure',
    version: CURRENT_VERSIONS.disclosure,
    status: LEGAL_STATUS,
    title: 'Consumer Credit File Rights Under State and Federal Law',
    summary: [
      'You can dispute mistakes on your credit report yourself, for free, by contacting the bureau directly.',
      'No one — not you, not us, not any company — can have accurate, current information removed.',
      'You can sue a credit repair company that breaks the law, and you can cancel within 3 business days of signing.',
    ],
    body: [
      '# Consumer Credit File Rights Under State and Federal Law',
      'You have a right to dispute inaccurate information in your credit report by contacting the credit bureau directly. However, neither you nor any “credit repair” company or credit repair organization has the right to have accurate, current, and verifiable information removed from your credit report. The credit bureau must remove accurate, negative information from your report only if it is over 7 years old. Bankruptcy information can be reported for 10 years.',
      'You have a right to obtain a copy of your credit report from a credit bureau. You may be charged a reasonable fee. There is no fee, however, if you have been turned down for credit, employment, insurance, or a rental dwelling because of information in your credit report within the preceding 60 days. The credit bureau must provide someone to help you interpret the information in your credit file. You are entitled to receive a free copy of your credit report if you are unemployed and intend to apply for employment in the next 60 days, if you are a recipient of public welfare assistance, or if you have reason to believe that there is inaccurate information in your credit report due to fraud.',
      'You have a right to sue a credit repair organization that violates the Credit Repair Organization Act. This law prohibits deceptive practices by credit repair organizations.',
      'You have the right to cancel your contract with any credit repair organization for any reason within 3 business days from the date you signed it.',
      'Credit bureaus are required to follow reasonable procedures to ensure that the information they report is accurate. However, mistakes may occur.',
      'You may, on your own, notify a credit bureau in writing that you dispute the accuracy of information in your credit file. The credit bureau must then reinvestigate and modify or remove inaccurate or incomplete information. The credit bureau may not charge any fee for this service. Any pertinent information and copies of all documents you have concerning an error should be given to the credit bureau.',
      'If the credit bureau’s reinvestigation does not resolve the dispute to your satisfaction, you may send a brief statement to the credit bureau, to be kept in your file, explaining why you think the record is inaccurate. The credit bureau must include a summary of your statement about disputed information with any report it issues about you.',
      'The Federal Trade Commission regulates credit bureaus and credit repair organizations. For more information contact:',
      'The Public Reference Branch\nFederal Trade Commission\nWashington, D.C. 20580',
      ...stateSection,
      '> You can also get your credit reports free from each bureau at annualcreditreport.com.',
    ].join('\n'),
  };
}

const GUARANTEE_TEXT = [
  'Use the app for up to 90 days. Upload at least one report, generate at least one letter, and mail at least one dispute. If you’re not satisfied with the service — the letters, the tracking, the support — contact us within 90 days of your first charge and we’ll refund what you paid for the subscription, in full.',
  'The guarantee covers our service, because that’s what we control. No one — not us, not anyone — can guarantee that a bureau will delete an item or that your score will change, and we’ll never pretend otherwise. What we guarantee is that the work will be done right, on time, and visibly: every letter, deadline, and outcome on one timeline you can check anytime.',
];

export function guaranteeText(): string[] {
  return GUARANTEE_TEXT;
}

export interface ContractFill {
  consumerName?: string | null;
  signedOn?: string | null;
  cancelDeadline?: string | null;
}

/** Service contract (15 U.S.C. § 1679d) with the § 1679e Notice of Cancellation attached. */
export function contract(fill: ContractFill = {}, biz: Business = businessFromEnv()): LegalDocument {
  const consumer = fill.consumerName || 'you, the consumer named below';
  return {
    type: 'contract',
    version: CURRENT_VERSIONS.contract,
    status: LEGAL_STATUS,
    title: 'Service Contract — Tracking Plan',
    summary: [
      '$24.99 a month. No setup fee and no other fees.',
      'You are not charged when you sign. Your first charge happens only after your first letter is generated. If you never upload a report, you never pay.',
      'Cancel within 3 business days and you owe nothing. After that, cancel anytime in the app in two taps.',
    ],
    body: [
      '# Service Contract — Tracking Plan',
      `This contract is between ${consumer} (“you”) and ${biz.legalName}, ${biz.address} (“we” or “us”).`,
      '## 1. The services',
      'We provide a do-it-yourself software service. With it you can:',
      '- upload credit reports you obtained yourself, and see the items on them explained in plain English;',
      '- choose items to challenge and get letters drafted in your own name — inaccuracy disputes to Equifax, Experian, and TransUnion, debt validation requests, goodwill requests, pay-for-delete offers, round-2 follow-ups, and cease-and-desist letters — ready for you to print, sign, and mail yourself;',
      '- track every letter you mail against the bureaus’ investigation timelines, with reminders, outcome recording, and automatic round-2 drafts;',
      '- message a person on our support team in the app.',
      'We do not contact credit bureaus, creditors, or collectors for you, and we never send letters on your behalf. Every letter comes from you.',
      '## 2. No promised results',
      'No one can guarantee that an item will be removed or that your credit score will change. Accurate, current, and verifiable information cannot lawfully be removed before the end of its reporting period. Results vary.',
      '## 3. Price, payment terms, and total cost',
      'The Tracking Plan costs $24.99 per month. There is no setup fee, no first-work fee, no per-letter fee, and no other fee of any kind.',
      'You are not charged when you sign this contract. Your first charge happens only after we have performed our first service for you: your first credit report analysis is complete and your first letter has been generated. If you never upload a report, you are never charged.',
      'After your first charge, you are charged $24.99 on the same day each month, in arrears, for the month of service just provided. The total amount you pay is $24.99 for each month you keep the plan, until you cancel. Payment is processed by Apple through your App Store account.',
      '## 4. When the services are performed',
      'Report analysis is performed when you upload a report, usually within a minute. Letters are generated when you request them. Tracking, reminders, and support are provided each month until you cancel.',
      '## 5. 90-day guarantee',
      ...GUARANTEE_TEXT,
      '## 6. Cancelling',
      'You may cancel this contract for any reason, without penalty or obligation, before midnight of the third business day after the day you sign it. If you cancel within that time you owe nothing, and anything you were charged is refunded in full.',
      'After that, you can cancel at any time in the app: More → Billing → Cancel subscription, then confirm. No phone call is needed. Cancelling stops all future charges immediately. If you have paid for the current month, you keep access until the end of it. Your letters, reports, and dispute history stay available to view and export for 12 months.',
      '## 7. Your rights',
      'Before signing, you received the separate “Consumer Credit File Rights Under State and Federal Law” disclosure. Nothing in this contract limits any right you have under the Credit Repair Organizations Act or any other federal or state law, and any attempt to waive those rights would be void.',
      '## 8. Records and copies',
      'You signed this contract electronically. A copy, with the Notice of Cancellation, is emailed to you and is always available in the app under Billing. You can ask support for a paper copy at no charge.',
      '!! You may cancel this contract without penalty or obligation at any time before midnight of the 3rd business day after the date on which you signed the contract. See the attached notice of cancellation form for an explanation of this right.',
      `Signed by: ${fill.consumerName ?? '______________________'}${fill.signedOn ? `    Date: ${fill.signedOn}` : ''}`,
      '# Notice of Cancellation',
      'You may cancel this contract, without any penalty or obligation, at any time before midnight of the 3rd day which begins after the date the contract is signed by you.',
      `To cancel this contract, mail or deliver a signed, dated copy of this cancellation notice, or any other written notice to ${biz.legalName} at ${biz.address} before midnight on ${fill.cancelDeadline ?? '[the date shown when you sign]'}.`,
      'You can also cancel in the app at any time: More → Billing → Cancel subscription. A cancellation made in the app counts as your written notice.',
      'I hereby cancel this transaction,',
      '______________________ (date)',
      '______________________ (purchaser’s signature)',
    ].join('\n'),
  };
}

export function privacySummary(): LegalDocument {
  return {
    type: 'privacy_summary',
    version: CURRENT_VERSIONS.privacy_summary,
    status: LEGAL_STATUS,
    title: 'Privacy, in plain English',
    summary: ['Your report is encrypted, never sold, and you can delete it anytime.'],
    body: [
      '# Privacy, in plain English',
      '- Your credit reports and the letters we draft are encrypted when stored and when sent.',
      '- Your name, date of birth, address, and the last 4 of your SSN (if you add it) are encrypted separately in our database. We never store a full Social Security number or a full account number.',
      '- We never sell or share your report data for marketing — ever. Report data is never sent to analytics or advertising tools.',
      '- Support staff see a report or letter only if you attach it to a support conversation.',
      '- You can delete an uploaded report file anytime and keep what we found in it, or delete everything. Deleting your account removes report files right away and report data within 30 days.',
      '- The law requires us to keep some records for 2 years after you leave: your signed contract and rights acknowledgement, cancellation records, the letters you generated, and charge records. They stay encrypted and are deleted when that period ends.',
    ].join('\n'),
  };
}

export function documentFor(type: LegalDocType, opts: { state?: string | null; fill?: ContractFill } = {}): LegalDocument {
  switch (type) {
    case 'esign_consent':
      return esignConsent();
    case 'disclosure':
      return disclosure(opts.state);
    case 'contract':
      return contract(opts.fill);
    case 'privacy_summary':
      return privacySummary();
  }
}
