// Help article library v1 (Screen 9). Ten articles max at launch. Every article ends with the human
// channel: the app renders a "Still stuck? Message a person" button under each one.

export interface HelpArticle {
  slug: string;
  title: string;
  summary: string;
  /** Markup: "## " heading, "- " bullet, plain lines are paragraphs. */
  body: string;
  /** Shown as a fixed banner (court notices, identity theft). */
  urgent?: boolean;
  links?: { label: string; url: string }[];
}

export const HELP_ARTICLES: HelpArticle[] = [
  {
    slug: 'free-credit-reports',
    title: 'How to get your free credit reports',
    summary: 'Your reports from all three bureaus are free at annualcreditreport.com.',
    body: [
      'Your full reports from Equifax, Experian, and TransUnion are free at annualcreditreport.com, the official site set up under federal law. You never need to pay for them, and you don’t need a credit-monitoring plan.',
      '## Step by step',
      '- Go to annualcreditreport.com and choose “Request your free credit reports”.',
      '- Enter your name, date of birth, Social Security number, and address, then answer the identity questions.',
      '- Pick one bureau at a time. When the report opens, use your browser’s Download or Print → Save as PDF.',
      '- Come back to the app and upload each PDF in its bureau’s slot.',
      'If a bureau can’t verify you online, it will tell you how to request the report by mail. You can photograph a paper report and upload the photos.',
    ].join('\n'),
    links: [{ label: 'Open annualcreditreport.com', url: 'https://www.annualcreditreport.com' }],
  },
  {
    slug: 'how-the-30-day-deadline-works',
    title: 'How the 30-day deadline works',
    summary: 'Bureaus have about 30 days from when they receive your letter — not from when you mail it.',
    body: [
      'Under the Fair Credit Reporting Act, a bureau generally has 30 days from receiving your dispute to investigate and tell you the result. In some situations the law allows up to 45 days — for example, if you send more information during the investigation.',
      'We don’t know the exact day your letter arrives, so we estimate 5 days for delivery and count 30 days from there. If you send Certified Mail and enter the delivery date from the USPS receipt or tracking, we count from the real delivery date instead.',
      'A missed deadline doesn’t make an item disappear by itself. It’s a reason to follow up — and the app drafts that round-2 letter for you.',
      'Collectors are different: when you ask a collector to validate a debt, there’s no fixed reply deadline, but they must stop collecting until they send you verification.',
    ].join('\n'),
  },
  {
    slug: 'reading-a-bureau-response',
    title: 'How to read a bureau’s response letter',
    summary: 'Look for one of three words: deleted, verified, or updated.',
    body: [
      'Bureau results usually arrive by mail, sometimes by email if you disputed online before. Look for the section that lists the item you disputed and the result next to it.',
      '- “Deleted” or “Removed” — the item is gone from that bureau’s report. Record “Removed”.',
      '- “Verified”, “Verified as reported”, or “Remains” — the furnisher confirmed it. Record “Verified”. You can send a round-2 letter.',
      '- “Updated”, “Modified”, or a changed balance or status — something changed but the item is still there. Record “Changed”.',
      'Take a photo of the letter and attach it when you record the outcome. It becomes part of your proof-of-work timeline.',
    ].join('\n'),
  },
  {
    slug: 'what-verified-means',
    title: 'What “verified” means — and what to do next',
    summary: 'Verified means the company that reported it confirmed it. It doesn’t always mean the end.',
    body: [
      '“Verified” means the bureau asked the company that reported the item (the furnisher) and the furnisher said its information is correct.',
      'If you still believe the item is wrong, a round-2 letter can help: it points to your first dispute, says what is still wrong, adds any new evidence, and asks how the bureau verified it.',
      'Useful new evidence: a statement showing a different balance, a letter from the creditor, a police or FTC identity-theft report, or proof you never lived at an address.',
      'If the item is accurate, disputing it again won’t help and can be treated as frivolous. For an accurate late payment, a goodwill letter to the creditor is the honest option.',
    ].join('\n'),
  },
  {
    slug: 'when-a-collector-calls',
    title: 'What to do if a collector calls',
    summary: 'Stay calm, don’t agree to pay on the phone, and ask for everything in writing.',
    body: [
      '- Don’t confirm the debt is yours or promise a payment on the call. Ask for the collector’s name, company, mailing address, and the account reference.',
      '- Ask them to send you their validation notice in writing.',
      '- If you don’t recognize the debt or the amount, send a debt validation letter. If you dispute within 30 days of their first written notice, they must stop collecting until they verify it.',
      '- If you want the calls to stop, a cease-and-desist letter tells them to stop contacting you, or to contact you only in writing.',
      '- Never give a collector electronic access to your bank account.',
    ].join('\n'),
  },
  {
    slug: 'identity-theft',
    title: 'Identity theft: first steps',
    summary: 'Don’t use a regular dispute. Report it at IdentityTheft.gov first.',
    urgent: true,
    body: [
      'If an account or inquiry is there because someone used your identity, a regular dispute letter isn’t the right tool. Identity theft has its own, stronger process.',
      '## Do this first',
      '- Report it at IdentityTheft.gov (run by the Federal Trade Commission). You’ll get an Identity Theft Report and a recovery plan.',
      '- Ask each bureau to block the fraudulent information. With an Identity Theft Report, bureaus must block it under section 605B of the Fair Credit Reporting Act.',
      '- Consider a free fraud alert or credit freeze with the three bureaus.',
      'Message our support team — a person can walk you through it. We don’t send identity-theft claims as ordinary disputes.',
    ].join('\n'),
    links: [{ label: 'Open IdentityTheft.gov', url: 'https://www.identitytheft.gov' }],
  },
  {
    slug: 'court-notice',
    title: 'A collector is suing me / I got a court notice',
    summary: 'Respond to the court by its deadline. Talk to an attorney.',
    urgent: true,
    body: [
      'If you’ve been served with a lawsuit or court papers about a debt, the deadline on those papers matters more than anything in this app. If you don’t respond in time, the court can rule against you automatically.',
      '- Read the papers for the response deadline and the court’s name.',
      '- Contact a consumer attorney or your local legal aid office as soon as possible. Many offer free consultations.',
      '- Keep making your own records: letters, dates, and anything the collector sent you.',
      'We are not lawyers and we don’t draft court documents. Message support and a person will help you find next steps.',
    ].join('\n'),
  },
  {
    slug: 'certified-mail',
    title: 'Sending Certified Mail with Return Receipt',
    summary: 'A few dollars at the post office buys you proof of mailing and delivery.',
    body: [
      '- At the post office counter, ask to send the letter “Certified Mail with Return Receipt”. A paper or electronic return receipt both work.',
      '- Keep the white mailing receipt with the tracking number.',
      '- Enter the mailing date and tracking number in the app the same day.',
      '- When the green return card (or electronic receipt) comes back, enter the delivery date. Your deadline is then counted from the real delivery date.',
      'First-class mail also works and costs less, but you won’t have proof the bureau received your letter.',
    ].join('\n'),
  },
  {
    slug: 'goodwill-letters',
    title: 'Goodwill letters: when they help',
    summary: 'A request for a favor on an accurate late payment. The creditor can say no.',
    body: [
      'A goodwill letter is honest: it admits the late payment happened and asks the creditor, as a courtesy, to remove or adjust it.',
      'It works best when the account is now current, the lateness was a one-time event, and you can explain what happened briefly.',
      'Creditors don’t have to agree, and many have a policy of saying no. It’s still worth a try when the facts are on your side.',
    ].join('\n'),
  },
  {
    slug: 'pay-for-delete',
    title: 'Pay-for-delete: protect yourself',
    summary: 'Get the agreement in writing before you pay anything.',
    body: [
      '- Never pay on a phone promise. Wait for a written agreement on the company’s letterhead that says they will request deletion.',
      '- Pay with a cashier’s check or money order — never give electronic access to your bank account.',
      '- Paying an old debt can restart the time limit for suing you in some states. If the debt is old or large, talk to a consumer attorney first.',
      '- Some companies refuse pay-for-delete as a policy. That’s their choice, and it’s legal.',
    ].join('\n'),
  },
];

export function articleBySlug(slug: string): HelpArticle | undefined {
  return HELP_ARTICLES.find((a) => a.slug === slug);
}
