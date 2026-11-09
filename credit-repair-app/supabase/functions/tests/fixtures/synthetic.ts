// Synthetic credit reports for parser tests (06-MVP-BUILD-PLAN: "≥ 30 real-format reports, 10 per
// bureau, collected with consent / synthetic generated"). Every report is fake data in a layout
// modeled on the bureau's own style, with randomized label wording, date and money formats. The
// generator also returns the ground truth so tests can measure detection and field accuracy.
//
// Real reports will differ: before launch, add consented, redacted real reports to the corpus.

import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'npm:pdf-lib@1.17.1';
import type { ItemCategory } from '../../_shared/strategy.ts';

export type Bureau = 'equifax' | 'experian' | 'transunion';

export interface TruthAccount {
  name: string;
  originalCreditor: string | null;
  last4: string | null;
  category: ItemCategory;
  negative: boolean;
  balanceCents: number;
  opened: string;
  dofd: string | null;
  statusText: string;
  typeText: string;
  lates: Record<string, number> | null;
  address?: [string, string];
}

export interface Truth {
  bureau: Bureau;
  reportDate: string;
  consumer: { name: string; aka: string; address: string; cityStateZip: string; prevAddress: string; employer: string };
  accounts: TruthAccount[];
  inquiries: Array<{ name: string; date: string }>;
  softInquiries: Array<{ name: string; date: string }>;
}

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CARDS = ['CAPITAL ONE BANK USA NA', 'SYNCHRONY BANK/AMAZON', 'DISCOVER BANK', 'CITIBANK NA', 'JPMCB CARD SERVICES', 'CREDIT ONE BANK NA', 'BARCLAYS BANK DELAWARE', 'WELLS FARGO CARD SER', 'TD BANK USA/TARGETCRED', 'COMENITY BANK/ULTA'];
const AUTO = ['ALLY FINANCIAL', 'SANTANDER CONSUMER USA', 'TOYOTA MOTOR CREDIT CO', 'WESTLAKE PORTFOLIO MGMT', 'CARMAX AUTO FINANCE'];
const STUDENT = ['DEPT OF EDUCATION/NELNET', 'NAVIENT SOLUTIONS LLC', 'AIDVANTAGE'];
const MORTGAGE = ['ROCKET MORTGAGE', 'PENNYMAC LOAN SERVICES', 'FREEDOM MORTGAGE CORP'];
const LOANS = ['ONEMAIN FINANCIAL', 'UPSTART NETWORK INC', 'LENDINGCLUB BANK', 'MARINER FINANCE'];
const COLLECTORS = ['MIDLAND CREDIT MANAGEMENT', 'PORTFOLIO RECOVERY ASSOCIATES', 'LVNV FUNDING LLC', 'JEFFERSON CAPITAL SYSTEMS', 'CAVALRY SPV I LLC', 'ENHANCED RECOVERY CO', 'CONVERGENT OUTSOURCING', 'IC SYSTEM INC', 'TRANSWORLD SYSTEMS INC', 'CREDIT COLLECTION SERVICES'];
const COLLECTION_ORIGINALS = ['REGIONAL MEDICAL CENTER', 'T-MOBILE USA', 'VERIZON WIRELESS', 'COMCAST CABLE', 'DUKE ENERGY', 'ST LUKES HOSPITAL', 'COMENITY BANK', 'CREDIT ONE BANK NA', 'CITY EMERGENCY PHYSICIANS'];
const INQUIRERS = ['CAPITAL ONE', 'SYNCHRONY BANK', 'CREDIT ONE BANK', 'CARMAX AUTO FINANCE', 'UPSTART', 'AMERICAN EXPRESS', 'AFFIRM INC', 'VERIZON WIRELESS', 'DISCOVER FINANCIAL'];
const FIRST = ['JORDAN', 'TAYLOR', 'MORGAN', 'CASEY', 'RILEY', 'AVERY', 'JAMIE', 'DREW'];
const LAST = ['RIVERA', 'JOHNSON', 'NGUYEN', 'PATEL', 'WASHINGTON', 'GARCIA', 'OKAFOR', 'MILLER'];
const STREETS = ['ELM ST', 'OAK AVE', 'MAPLE DR', 'CEDAR LN', 'PINE RD', 'LAKEVIEW BLVD'];
const CITIES = ['COLUMBUS, OH 43215', 'DAYTON, OH 45402', 'TAMPA, FL 33602', 'MESA, AZ 85201', 'RALEIGH, NC 27601', 'DENVER, CO 80202'];
const EMPLOYERS = ['ACME LOGISTICS', 'RIVERSIDE SCHOOLS', 'NORTHSTAR HEALTH', 'BLUE RIDGE FOODS'];

function iso(y: number, m: number, d: number) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function makeTruth(bureau: Bureau, seed: number): Truth {
  const r = mulberry32(seed * 7919 + bureau.length);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const date = (y0: number, y1: number) => iso(int(y0, y1), int(1, 12), int(1, 28));
  const used = new Set<string>();
  const unique = (xs: string[]) => {
    for (let i = 0; i < 20; i++) {
      const x = pick(xs);
      if (!used.has(x)) {
        used.add(x);
        return x;
      }
    }
    return pick(xs);
  };
  const last4 = () => String(int(1000, 9999));
  const first = pick(FIRST), last = pick(LAST);
  const accounts: TruthAccount[] = [];

  for (let i = 0, n = int(3, 5); i < n; i++) {
    const kind = pick(['card', 'card', 'auto', 'student', 'mortgage', 'loan']);
    const pool = kind === 'card' ? CARDS : kind === 'auto' ? AUTO : kind === 'student' ? STUDENT : kind === 'mortgage' ? MORTGAGE : LOANS;
    accounts.push({
      name: unique(pool), originalCreditor: null, last4: last4(), category: 'positive_or_neutral', negative: false,
      balanceCents: int(0, 25000) * 100, opened: date(2012, 2023), dofd: null,
      statusText: pick(['Open/Never late', 'Pays as agreed', 'Paid, Closed/Never late', 'Current']),
      typeText: kind === 'card' ? 'Credit card' : kind === 'auto' ? 'Auto loan' : kind === 'student' ? 'Student loan' : kind === 'mortgage' ? 'Mortgage' : 'Unsecured loan',
      lates: null,
    });
  }
  for (let i = 0, n = int(1, 3); i < n; i++) {
    accounts.push({
      name: unique(COLLECTORS), originalCreditor: unique(COLLECTION_ORIGINALS), last4: last4(), category: 'collection', negative: true,
      balanceCents: int(90, 4800) * 100, opened: date(2021, 2025), dofd: date(2019, 2023),
      statusText: pick(['Collection account', 'Placed for collection', 'Collection']), typeText: 'Collection', lates: null,
      address: [`PO BOX ${int(1000, 99999)}`, pick(['WARREN, MI 48090', 'NORFOLK, VA 23541', 'SAN DIEGO, CA 92108', 'ST CLOUD, MN 56302'])],
    });
  }
  for (let i = 0, n = int(0, 2); i < n; i++) {
    accounts.push({
      name: unique(CARDS), originalCreditor: null, last4: last4(), category: 'charge_off', negative: true,
      balanceCents: int(300, 9000) * 100, opened: date(2014, 2020), dofd: date(2021, 2024),
      statusText: pick(['Charged off', 'Charge-off', 'Account charged off as bad debt']), typeText: 'Credit card', lates: null,
    });
  }
  for (let i = 0, n = int(1, 2); i < n; i++) {
    const lates = { '30': int(1, 3), ...(r() > 0.5 ? { '60': 1 } : {}) };
    accounts.push({
      name: unique([...CARDS, ...AUTO, ...LOANS]), originalCreditor: null, last4: last4(), category: 'late_payment', negative: true,
      balanceCents: int(200, 15000) * 100, opened: date(2015, 2022), dofd: null,
      statusText: pick(['Current, was 30 days late', 'Open. 30 days past due as of Mar 2024', 'Paid, was 60 days late']),
      typeText: pick(['Credit card', 'Auto loan', 'Unsecured loan']), lates,
    });
  }
  if (r() > 0.75) {
    accounts.push({
      name: unique(AUTO), originalCreditor: null, last4: last4(), category: 'repossession', negative: true,
      balanceCents: int(1500, 9000) * 100, opened: date(2016, 2020), dofd: date(2022, 2024),
      statusText: 'Repossession', typeText: 'Auto loan', lates: null,
    });
  }
  // Shuffle so negative items aren't always last.
  for (let i = accounts.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [accounts[i], accounts[j]] = [accounts[j], accounts[i]];
  }
  const inquiries = Array.from({ length: int(1, 3) }, () => ({ name: unique(INQUIRERS), date: date(2025, 2026) }));
  const softInquiries = Array.from({ length: int(1, 2) }, () => ({ name: unique(INQUIRERS), date: date(2025, 2026) }));
  return {
    bureau,
    reportDate: iso(2026, int(9, 10), int(1, 28)),
    consumer: {
      name: `${first} A ${last}`,
      aka: `${first} ${last}`,
      address: `${int(10, 990)} ${pick(STREETS)}`,
      cityStateZip: pick(CITIES),
      prevAddress: `${int(10, 990)} ${pick(STREETS)}, ${pick(CITIES)}`,
      employer: pick(EMPLOYERS),
    },
    accounts,
    inquiries,
    softInquiries,
  };
}

// ------------------------------------------------------------------------------------------------
// Rendering
// ------------------------------------------------------------------------------------------------
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function fmtDate(d: string, style: number): string {
  const [y, m, day] = d.split('-').map(Number);
  if (style === 0) return `${String(m).padStart(2, '0')}/${String(day).padStart(2, '0')}/${y}`;
  if (style === 1) return `${MONTHS[m - 1]} ${day}, ${y}`;
  return `${m}/${day}/${y}`;
}

function fmtMonth(d: string, style: number): string {
  const [y, m] = d.split('-').map(Number);
  return style === 1 ? `${MONTHS[m - 1]} ${y}` : `${String(m).padStart(2, '0')}/${y}`;
}

function fmtMoney(c: number, style: number): string {
  const dollars = Math.floor(c / 100).toLocaleString('en-US');
  return style === 0 ? `$${dollars}` : style === 1 ? `$${dollars}.00` : `$${dollars}`;
}

class Canvas {
  page!: PDFPage;
  y = 0;
  constructor(public doc: PDFDocument, public regular: PDFFont, public bold: PDFFont) {
    this.newPage();
  }
  newPage() {
    this.page = this.doc.addPage([612, 792]);
    this.y = 740;
  }
  need(h: number) {
    if (this.y - h < 60) this.newPage();
  }
  row(cells: Array<[number, string, boolean?]>, size = 9.5, gap = 14) {
    this.need(gap);
    for (const [x, text, bold] of cells) {
      this.page.drawText(text, { x, y: this.y, size, font: bold ? this.bold : this.regular, color: rgb(0.1, 0.1, 0.1) });
    }
    this.y -= gap;
  }
  heading(text: string, size = 13) {
    this.need(30);
    this.y -= 6;
    this.row([[54, text, true]], size, size + 8);
  }
}

async function canvas() {
  const doc = await PDFDocument.create();
  const c = new Canvas(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold));
  return { doc, c };
}

function lateLine(a: TruthAccount): string | null {
  if (!a.lates) return null;
  return Object.entries(a.lates).map(([k, v]) => `${k} days late: ${v}`).join('   ');
}

async function experian(t: Truth, seed: number): Promise<Uint8Array> {
  const { doc, c } = await canvas();
  const ds = seed % 3;
  const balLabel = ['Balance', 'Current balance', 'Balance'][seed % 3];
  c.row([[54, 'experian', true]], 22, 30);
  c.row([[54, 'Prepared for'], [150, t.consumer.name], [330, 'Date generated'], [430, fmtDate(t.reportDate, 1)]]);
  c.row([[54, 'Report number'], [150, `${1000 + seed}-${2000 + seed}-${10 + (seed % 80)}`]]);
  c.heading('Personal information');
  c.row([[54, 'Names'], [150, `${t.consumer.name}; ${t.consumer.aka}`]]);
  c.row([[54, 'Addresses'], [150, t.consumer.address]]);
  c.row([[150, t.consumer.cityStateZip]]);
  c.row([[150, t.consumer.prevAddress.split(', ')[0]]]);
  c.row([[150, t.consumer.prevAddress.split(', ').slice(1).join(', ')]]);
  c.row([[54, 'Employers'], [150, t.consumer.employer]]);
  const block = (a: TruthAccount) => {
    c.need(110);
    c.row([[54, a.name, true]], 11, 17);
    const acct = `${String(4000 + seed).slice(0, 4)}XXXXXXXX${a.last4}`;
    c.row([[54, 'Account name'], [150, a.name], [330, balLabel], [430, fmtMoney(a.balanceCents, ds)]]);
    c.row([[54, 'Account number'], [150, acct], [330, 'Balance updated'], [430, fmtDate(t.reportDate, ds)]]);
    if (a.originalCreditor) c.row([[54, 'Original creditor'], [150, a.originalCreditor], [330, 'Account type'], [430, a.typeText]]);
    else c.row([[54, 'Account type'], [150, a.typeText], [330, 'Responsibility'], [430, 'Individual']]);
    c.row([[54, 'Date opened'], [150, fmtDate(a.opened, ds)], [330, 'Status'], [430, a.statusText]]);
    if (a.address) {
      c.row([[54, 'Address'], [150, a.address[0]]]);
      c.row([[150, a.address[1]]]);
    }
    if (a.dofd) c.row([[54, 'Date of first delinquency'], [190, fmtMonth(a.dofd, ds)]]);
    const late = lateLine(a);
    if (late) c.row([[54, 'Payment history'], [150, late]]);
    c.y -= 6;
  };
  c.heading('Potentially negative items');
  t.accounts.filter((a) => a.negative).forEach(block);
  c.heading('Accounts in good standing');
  t.accounts.filter((a) => !a.negative).forEach(block);
  c.heading('Hard inquiries');
  for (const q of t.inquiries) {
    c.row([[54, q.name, true]], 10, 15);
    c.row([[54, 'Inquired on'], [150, fmtDate(q.date, ds)]]);
  }
  c.heading('Soft inquiries');
  for (const q of t.softInquiries) c.row([[54, q.name], [330, fmtDate(q.date, ds)]]);
  return await doc.save();
}

async function equifax(t: Truth, seed: number): Promise<Uint8Array> {
  const { doc, c } = await canvas();
  const ds = seed % 2 === 0 ? 0 : 2;
  const statusLabel = ['Account Status', 'Status', 'Account Status'][seed % 3];
  c.row([[54, 'Equifax Credit Report', true]], 18, 26);
  c.row([[54, `Report Date: ${fmtDate(t.reportDate, ds)}`], [330, `Confirmation # ${6200000000 + seed * 13}`]]);
  c.row([[54, 'Prepared by Equifax Information Services LLC']]);
  c.heading('Personal Information');
  c.row([[54, `Name: ${t.consumer.name}`]]);
  c.row([[54, `Also Known As: ${t.consumer.aka}`]]);
  c.row([[54, `Current Address: ${t.consumer.address}, ${t.consumer.cityStateZip}`]]);
  c.row([[54, `Previous Address: ${t.consumer.prevAddress}`]]);
  c.row([[54, `Employer: ${t.consumer.employer}`]]);
  const acct = (a: TruthAccount) => {
    c.need(100);
    c.row([[54, a.name, true]], 11, 17);
    c.row([[54, `Account Number: XXXXXXXXXXXX${a.last4}`], [330, `Reported Balance: ${fmtMoney(a.balanceCents, ds === 0 ? 1 : 0)}`]]);
    c.row([[54, `${statusLabel}: ${a.statusText.toUpperCase()}`], [330, `Date Opened: ${fmtDate(a.opened, ds)}`]]);
    c.row([[54, `Loan/Account Type: ${a.typeText}`], [330, `Date Reported: ${fmtDate(t.reportDate, ds)}`]]);
    if (a.dofd) c.row([[54, `Date of First Delinquency: ${fmtMonth(a.dofd, 0)}`]]);
    const late = lateLine(a);
    if (late) c.row([[54, `Comments: ${late}`]]);
    c.y -= 6;
  };
  c.heading('Credit Accounts');
  t.accounts.filter((a) => a.category !== 'collection').forEach(acct);
  c.heading('Collections');
  for (const a of t.accounts.filter((x) => x.category === 'collection')) {
    c.need(90);
    c.row([[54, a.name, true]], 11, 17);
    c.row([[54, `Collection Agency: ${a.name}`], [330, `Amount: ${fmtMoney(a.balanceCents, 0)}`]]);
    c.row([[54, `Original Creditor Name: ${a.originalCreditor}`], [330, `Date Assigned: ${fmtDate(a.opened, ds)}`]]);
    c.row([[54, `Account Number: ${a.last4}`], [330, `Status: ${a.statusText.toUpperCase()}`]]);
    c.row([[54, `Date of First Delinquency: ${fmtMonth(a.dofd!, 0)}`]]);
    c.y -= 6;
  }
  c.heading('Hard Inquiries');
  for (const q of t.inquiries) c.row([[54, q.name], [330, `Inquiry Date: ${fmtDate(q.date, ds)}`]]);
  c.heading('Soft Inquiries');
  for (const q of t.softInquiries) c.row([[54, q.name], [330, fmtDate(q.date, ds)]]);
  return await doc.save();
}

async function transunion(t: Truth, seed: number): Promise<Uint8Array> {
  const { doc, c } = await canvas();
  const ds = seed % 2 === 0 ? 0 : 2;
  c.row([[54, 'TransUnion', true]], 22, 28);
  c.row([[54, 'Personal Credit Report']], 12, 18);
  c.row([[54, `File Number: ${330000000 + seed * 17}`], [330, `Date Created: ${fmtDate(t.reportDate, 0)}`]]);
  c.heading('Personal Information');
  c.row([[54, 'Name'], [180, t.consumer.name]]);
  c.row([[54, 'Also Known As'], [180, t.consumer.aka]]);
  c.row([[54, 'Current Address'], [180, `${t.consumer.address} ${t.consumer.cityStateZip}`]]);
  c.row([[54, 'Employer'], [180, t.consumer.employer]]);
  const block = (a: TruthAccount) => {
    c.need(100);
    const prefix = String(4000 + ((seed * 37) % 5000)).slice(0, 4);
    c.row([[54, a.name, true], [330, `${prefix}****`]], 11, 17);
    c.row([[54, `Balance: ${fmtMoney(a.balanceCents, 0)}`], [330, `Date Opened: ${fmtDate(a.opened, ds)}`]]);
    const st = a.negative ? `>${a.statusText}<` : a.statusText;
    c.row([[54, `Pay Status: ${st}`], [330, `Date Updated: ${fmtDate(t.reportDate, ds)}`]]);
    if (a.originalCreditor) c.row([[54, `Original Creditor: ${a.originalCreditor}`], [330, 'Loan Type: COLLECTION AGENCY/ATTORNEY']]);
    if (a.address) c.row([[54, `Address: ${a.address[0]}, ${a.address[1]}`]]);
    else c.row([[54, `Loan Type: ${a.typeText.toUpperCase()}`], [330, 'Responsibility: Individual Account']]);
    if (a.dofd) c.row([[54, `Date of First Delinquency: ${fmtMonth(a.dofd, 0)}`]]);
    const late = lateLine(a);
    if (late) c.row([[54, `Remarks: ${late}`]]);
    c.y -= 6;
  };
  c.heading('Adverse Accounts');
  t.accounts.filter((a) => a.negative).forEach(block);
  c.heading('Satisfactory Accounts');
  t.accounts.filter((a) => !a.negative).forEach(block);
  c.heading('Regular Inquiries');
  for (const q of t.inquiries) c.row([[54, q.name], [330, `Requested On: ${fmtDate(q.date, ds)}`]]);
  c.heading('Account Review Inquiries');
  for (const q of t.softInquiries) c.row([[54, q.name], [330, `Requested On: ${fmtDate(q.date, ds)}`]]);
  return await doc.save();
}

export async function renderReport(t: Truth, seed: number): Promise<Uint8Array> {
  if (t.bureau === 'experian') return await experian(t, seed);
  if (t.bureau === 'equifax') return await equifax(t, seed);
  return await transunion(t, seed);
}

/** A PDF with only graphics and no text layer — what a scan looks like to the parser. */
export async function scannedPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  for (let i = 0; i < 40; i++) page.drawRectangle({ x: 54, y: 740 - i * 16, width: 300 + (i % 5) * 40, height: 6, color: rgb(0.2, 0.2, 0.2) });
  return await doc.save();
}

export async function invoicePdf(): Promise<Uint8Array> {
  const { doc, c } = await canvas();
  c.row([[54, 'INVOICE #10442', true]], 18, 26);
  c.row([[54, 'Bill to: Jordan Rivera']]);
  c.row([[54, 'Lawn care, October — 4 visits'], [400, '$160.00']]);
  c.row([[54, 'Tax'], [400, '$9.60']]);
  c.row([[54, 'Total due'], [400, '$169.60']]);
  c.row([[54, 'Thank you for your business!']]);
  return await doc.save();
}

export async function emptyReportPdf(): Promise<Uint8Array> {
  const { doc, c } = await canvas();
  c.row([[54, 'experian', true]], 22, 30);
  c.row([[54, 'Prepared for'], [150, 'JORDAN A RIVERA'], [330, 'Date generated'], [430, 'Nov 2, 2026']]);
  c.row([[54, 'Report number'], [150, '1111-2222-33']]);
  c.heading('Personal information');
  c.row([[54, 'Names'], [150, 'JORDAN A RIVERA']]);
  c.heading('Accounts');
  c.row([[54, 'Your credit report has no accounts to display. Experian keeps records of credit accounts and inquiries.']]);
  c.row([[54, 'Questions about your report? Contact Experian. Balance and payment information appears when accounts exist.']]);
  return await doc.save();
}
