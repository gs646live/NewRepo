// Parser acceptance tests (06-MVP-BUILD-PLAN Phase 1):
//   ≥ 30 reports (10 per bureau) · ≥ 90% of negative items detected · ≥ 95% field accuracy on
//   creditor name, balance, dates · every sub-0.80-confidence field is flagged (Rule T1).

import { assert, assertEquals } from 'jsr:@std/assert@1.0.14';
import { LOW_CONFIDENCE, parseReportPdf } from '../_shared/parser/parse.ts';
import { maskAccount, parseDate, parseMoney } from '../_shared/parser/fields.ts';
import { normalizeName } from '../_shared/strategy.ts';
import { type Bureau, emptyReportPdf, invoicePdf, makeTruth, renderReport, scannedPdf } from './fixtures/synthetic.ts';

Deno.test('field helpers', () => {
  assertEquals(parseDate('03/14/2019'), { date: '2019-03-14', precision: 'day' });
  assertEquals(parseDate('Nov 2, 2026'), { date: '2026-11-02', precision: 'day' });
  assertEquals(parseDate('06/2023'), { date: '2023-06-01', precision: 'month' });
  assertEquals(parseDate('3/4/26')?.date, '2026-03-04');
  assertEquals(parseDate('02/30/2024'), null);
  assertEquals(parseMoney('$1,284'), 128400);
  assertEquals(parseMoney('$1,284.50'), 128450);
  assertEquals(parseMoney('N/A'), null);
  assertEquals(maskAccount('4266XXXXXXXX1234'), { masked: 'XXXX1234', last4: '1234' });
  assertEquals(maskAccount('4821****'), { masked: 'XXXX', last4: null });
  assertEquals(maskAccount('5555444433332222'), { masked: 'XXXX2222', last4: '2222' }); // full numbers are never kept
});

interface Score {
  negatives: number;
  detected: number;
  fieldChecks: number;
  fieldHits: number;
  falseNegatives: string[];
  fieldMisses: string[];
  falsePositive: number;
  inquiries: number;
  inquiriesFound: number;
}

const sameName = (a: string, b: string) => normalizeName(a) === normalizeName(b);

async function scoreBureau(bureau: Bureau): Promise<Score> {
  const s: Score = { negatives: 0, detected: 0, fieldChecks: 0, fieldHits: 0, falseNegatives: [], fieldMisses: [], falsePositive: 0, inquiries: 0, inquiriesFound: 0 };
  for (let seed = 1; seed <= 10; seed++) {
    const truth = makeTruth(bureau, seed);
    const pdf = await renderReport(truth, seed);
    const parsed = await parseReportPdf(pdf, { userNames: [truth.consumer.name] });
    assert(parsed.ok, `${bureau} #${seed} failed: ${parsed.error}`);
    assertEquals(parsed.bureau, bureau, `${bureau} #${seed} bureau`);
    assertEquals(parsed.reportDate, truth.reportDate, `${bureau} #${seed} report date`);

    const items = parsed.tradelines.filter((t) => t.item_category !== 'personal_info_error' && t.item_category !== 'hard_inquiry');
    for (const a of truth.accounts) {
      const match = items.find((t) => sameName(t.collector_name ?? t.creditor_name, a.name) || sameName(t.creditor_name, a.name));
      if (!a.negative) {
        if (match?.is_negative) s.falsePositive += 1;
        continue;
      }
      s.negatives += 1;
      if (!match || !match.is_negative) {
        s.falseNegatives.push(`${bureau}#${seed} ${a.name} (${a.category})`);
        continue;
      }
      s.detected += 1;
      const check = (label: string, ok: boolean) => {
        s.fieldChecks += 1;
        if (ok) s.fieldHits += 1;
        else s.fieldMisses.push(`${bureau}#${seed} ${a.name} ${label}`);
      };
      check('name', sameName(a.originalCreditor ?? a.name, match.creditor_name));
      check('balance', match.balance_cents === a.balanceCents);
      check('date_opened', match.date_opened === a.opened);
      if (a.dofd) check('dofd', match.date_of_first_delinquency === `${a.dofd.slice(0, 7)}-01`);
      check('category', match.item_category === a.category);
      if (a.last4 && bureau !== 'transunion') check('last4', match.account_number_masked === `XXXX${a.last4}`);
      if (a.address && bureau !== 'equifax') check('address', match.creditor_address === `${a.address[0]}, ${a.address[1]}`);
    }
    s.inquiries += truth.inquiries.length;
    const inquiries = parsed.tradelines.filter((t) => t.item_category === 'hard_inquiry');
    s.inquiriesFound += truth.inquiries.filter((q) => inquiries.some((t) => sameName(t.creditor_name, q.name) && t.inquiry_date === q.date)).length;
    // Soft inquiries must never become negative items.
    for (const q of truth.softInquiries) {
      if (!truth.inquiries.some((h) => h.name === q.name)) {
        assert(!inquiries.some((t) => sameName(t.creditor_name, q.name)), `${bureau}#${seed}: soft inquiry ${q.name} was listed`);
      }
    }
    // Rule T1 support: the record confidence is the minimum of its key fields, so any field under
    // 0.80 makes the whole item "Check this".
    for (const t of parsed.tradelines) {
      const low = Object.values(t.field_confidence).some((c) => c < LOW_CONFIDENCE);
      if (low) assert(t.parser_confidence < LOW_CONFIDENCE || t.item_category === 'personal_info_error');
    }
  }
  return s;
}

for (const bureau of ['experian', 'equifax', 'transunion'] as Bureau[]) {
  Deno.test(`parser acceptance — ${bureau}: 10 synthetic reports`, async () => {
    const s = await scoreBureau(bureau);
    const detection = s.detected / s.negatives;
    const accuracy = s.fieldHits / s.fieldChecks;
    console.log(
      `${bureau}: negatives detected ${s.detected}/${s.negatives} (${(detection * 100).toFixed(1)}%), field accuracy ${s.fieldHits}/${s.fieldChecks} (${(accuracy * 100).toFixed(1)}%), false positives ${s.falsePositive}, inquiries ${s.inquiriesFound}/${s.inquiries}`,
    );
    if (s.falseNegatives.length) console.log('  missed:', s.falseNegatives.slice(0, 8));
    if (s.fieldMisses.length) console.log('  field misses:', s.fieldMisses.slice(0, 8));
    assert(detection >= 0.9, `detection ${detection}`);
    assert(accuracy >= 0.95, `accuracy ${accuracy}`);
    assertEquals(s.falsePositive, 0);
    assert(s.inquiriesFound / s.inquiries >= 0.9, 'inquiries');
  });
}

Deno.test('parser error states: scan, wrong document, zero accounts, password, corrupt', async () => {
  assertEquals((await parseReportPdf(await scannedPdf())).error, 'unreadable_scan');
  assertEquals((await parseReportPdf(await invoicePdf())).error, 'wrong_document');
  assertEquals((await parseReportPdf(await emptyReportPdf())).error, 'zero_accounts');
  const locked = await Deno.readFile(new URL('./fixtures/password-protected.pdf', import.meta.url));
  assertEquals((await parseReportPdf(locked)).error, 'password_protected');
  assertEquals((await parseReportPdf(new TextEncoder().encode('not a pdf at all'))).error, 'corrupt_file');
});

Deno.test('personal information: other names and addresses are listed for review, not as negatives', async () => {
  const truth = makeTruth('equifax', 3);
  const parsed = await parseReportPdf(await renderReport(truth, 3), { userNames: [truth.consumer.name] });
  const personal = parsed.tradelines.filter((t) => t.item_category === 'personal_info_error');
  assert(personal.length >= 2);
  assert(personal.every((p) => !p.is_negative && p.personal_value));
  assert(personal.some((p) => p.flags.includes('employer')));
  assert(!personal.some((p) => p.flags.includes('name') && p.personal_value === truth.consumer.name));
});
