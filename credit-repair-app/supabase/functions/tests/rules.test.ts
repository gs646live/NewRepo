// Unit tests for the product rules: R1, R2, S1–S3, O1/O2, strategy engine, templates, crypto.
// Run: npm test (from credit-repair-app/) — uses Deno.

import { assert, assertEquals, assertFalse, assertMatch, assertNotMatch } from 'jsr:@std/assert@1.0.14';
import { addMonths, dateInZone, formatInstant, zonedTimeToUtc } from '../_shared/dates.ts';
import { addBusinessDays, federalHolidays, isBusinessDay } from '../_shared/holidays.ts';
import {
  canRecordOutcome,
  computeBureauDeadlines,
  countdown,
  round2Availability,
  statusAfterOutcome,
} from '../_shared/deadlines.ts';
import {
  cancellationEffect,
  type Charge,
  dueCharges,
  entitlements,
  guaranteeCheck,
  type Subscription,
  threeDayCancelDeadline,
} from '../_shared/billing.ts';
import { allowedStrategies, groupKey, letterCount, recommend } from '../_shared/strategy.ts';
import { type MergeData, renderTemplate, type TemplateType } from '../_shared/templates.ts';
import {
  decryptBytes,
  decryptField,
  encryptBytes,
  encryptField,
  resetKeyCache,
  signDownloadToken,
  verifyDownloadToken,
} from '../_shared/crypto.ts';

// ------------------------------------------------------------------------------------------------
// Federal holidays & business days (FederalHolidayCalendar)
// ------------------------------------------------------------------------------------------------
Deno.test('federal holidays 2026 with observed dates', () => {
  const h = Object.fromEntries(federalHolidays(2026).map((x) => [x.name, [x.date, x.observed]]));
  assertEquals(h["New Year's Day"], ['2026-01-01', '2026-01-01']);
  assertEquals(h['Birthday of Martin Luther King, Jr.'], ['2026-01-19', '2026-01-19']);
  assertEquals(h["Washington's Birthday"], ['2026-02-16', '2026-02-16']);
  assertEquals(h['Memorial Day'], ['2026-05-25', '2026-05-25']);
  assertEquals(h['Juneteenth National Independence Day'], ['2026-06-19', '2026-06-19']);
  assertEquals(h['Independence Day'], ['2026-07-04', '2026-07-03']);
  assertEquals(h['Labor Day'], ['2026-09-07', '2026-09-07']);
  assertEquals(h['Columbus Day'], ['2026-10-12', '2026-10-12']);
  assertEquals(h['Veterans Day'], ['2026-11-11', '2026-11-11']);
  assertEquals(h['Thanksgiving Day'], ['2026-11-26', '2026-11-26']);
  assertEquals(h['Christmas Day'], ['2026-12-25', '2026-12-25']);
});

Deno.test('business days: Saturdays count, Sundays and holidays (and observed days) do not', () => {
  assert(isBusinessDay('2026-11-14')); // Saturday
  assertFalse(isBusinessDay('2026-11-15')); // Sunday
  assertFalse(isBusinessDay('2026-11-11')); // Veterans Day
  assertFalse(isBusinessDay('2026-07-03')); // observed Independence Day
  assertFalse(isBusinessDay('2027-12-31')); // New Year's Day 2028 observed on Friday
  assertEquals(addBusinessDays('2027-12-30', 3), '2028-01-05');
});

// ------------------------------------------------------------------------------------------------
// Rule S1 — 3-business-day cancellation deadline
// ------------------------------------------------------------------------------------------------
Deno.test('S1: signed Monday before Veterans Day → Friday midnight, in the user’s timezone', () => {
  const signed = new Date('2026-11-09T20:00:00Z'); // 3pm in New York
  const { date, deadline } = threeDayCancelDeadline(signed, 'America/New_York');
  assertEquals(date, '2026-11-13');
  assertEquals(deadline.toISOString(), '2026-11-14T04:59:59.999Z');
  assertEquals(formatInstant(deadline, 'America/New_York'), 'Friday, November 13, 2026 at 11:59 PM EST');
});

Deno.test('S1: Saturday counts, Sunday does not', () => {
  const { date } = threeDayCancelDeadline(new Date('2026-11-13T15:00:00Z'), 'America/Chicago'); // Fri
  assertEquals(date, '2026-11-17');
});

Deno.test('S1: Christmas is skipped', () => {
  const { date } = threeDayCancelDeadline(new Date('2026-12-23T18:00:00Z'), 'America/New_York');
  assertEquals(date, '2026-12-28');
});

Deno.test('S1: the signing date is taken in the user’s own timezone', () => {
  // 03:30 UTC on Nov 10 is still Nov 9 in Los Angeles.
  const { date, deadline } = threeDayCancelDeadline(new Date('2026-11-10T03:30:00Z'), 'America/Los_Angeles');
  assertEquals(date, '2026-11-13');
  assertEquals(deadline.toISOString(), '2026-11-14T07:59:59.999Z');
});

Deno.test('S1: across the spring DST change', () => {
  const { deadline } = threeDayCancelDeadline(new Date('2026-03-06T17:00:00Z'), 'America/New_York');
  assertEquals(deadline.toISOString(), '2026-03-11T03:59:59.999Z'); // EDT, UTC-4
});

Deno.test('zonedTimeToUtc and dateInZone round-trip', () => {
  const t = zonedTimeToUtc('2026-11-01', 'America/New_York', 1, 30); // DST fall-back day
  assertEquals(dateInZone(t, 'America/New_York'), '2026-11-01');
});

// ------------------------------------------------------------------------------------------------
// Rule R1 — FCRA deadline
// ------------------------------------------------------------------------------------------------
Deno.test('R1: mailed + 5 delivery days + 30 investigation days; grace +5', () => {
  assertEquals(computeBureauDeadlines({ mailedDate: '2026-03-02' }), {
    receivedEstimate: '2026-03-07',
    responseDue: '2026-04-06',
    graceEnd: '2026-04-11',
    basis: 'estimate',
  });
});

Deno.test('R1: month boundaries, leap years, year end and weekends are plain calendar days', () => {
  assertEquals(computeBureauDeadlines({ mailedDate: '2026-01-28' }).responseDue, '2026-03-04');
  assertEquals(computeBureauDeadlines({ mailedDate: '2028-02-20' }).responseDue, '2028-03-26');
  assertEquals(computeBureauDeadlines({ mailedDate: '2026-12-20' }).responseDue, '2027-01-24');
  assertEquals(computeBureauDeadlines({ mailedDate: '2026-12-20' }).graceEnd, '2027-01-29');
  assertEquals(computeBureauDeadlines({ mailedDate: '2026-11-07' }).responseDue, '2026-12-12'); // a Saturday
});

Deno.test('R1: Certified Mail actual delivery date overrides the estimate', () => {
  const d = computeBureauDeadlines({ mailedDate: '2026-03-02', deliveredDate: '2026-03-04' });
  assertEquals(d.responseDue, '2026-04-03');
  assertEquals(d.graceEnd, '2026-04-08');
  assertEquals(d.receivedEstimate, '2026-03-07'); // original estimate kept for the timeline
  assertEquals(d.basis, 'delivery');
});

Deno.test('countdown states: comfortable → amber at ≤7 days → due today → passed', () => {
  assertEquals(countdown('2026-03-02', '2026-03-02', '2026-04-06'), { daysLeft: 35, state: 'comfortable', progress: 0 });
  assertEquals(countdown('2026-03-30', '2026-03-02', '2026-04-06').state, 'approaching');
  assertEquals(countdown('2026-03-29', '2026-03-02', '2026-04-06').state, 'comfortable');
  assertEquals(countdown('2026-04-06', '2026-03-02', '2026-04-06'), { daysLeft: 0, state: 'due_today', progress: 1 });
  assertEquals(countdown('2026-04-07', '2026-03-02', '2026-04-06').state, 'passed');
});

// ------------------------------------------------------------------------------------------------
// Outcomes (O1/O2) and Rule R2
// ------------------------------------------------------------------------------------------------
Deno.test('O1/O2: outcome → dispute status', () => {
  assertEquals(statusAfterOutcome('inaccuracy_dispute', 'removed'), 'closed_removed');
  assertEquals(statusAfterOutcome('inaccuracy_dispute', 'verified'), 'round2_available');
  assertEquals(statusAfterOutcome('inaccuracy_dispute', 'changed_partial'), 'round2_available');
  assertEquals(statusAfterOutcome('inaccuracy_dispute', 'no_response'), 'round2_available');
  assertEquals(statusAfterOutcome('goodwill', 'no_response'), 'closed_no_response');
  assertEquals(statusAfterOutcome('debt_validation', 'validation_not_received'), 'outcome_recorded');
});

Deno.test('“No response” can only be recorded after the grace period', () => {
  const base = {
    strategy: 'inaccuracy_dispute' as const,
    status: 'awaiting_response' as const,
    outcome: 'no_response' as const,
    mailedDate: '2026-03-02',
    graceEnd: '2026-04-11',
  };
  assertFalse(canRecordOutcome({ ...base, today: '2026-04-11', outcomeDate: '2026-04-11' }).allowed);
  assert(canRecordOutcome({ ...base, today: '2026-04-12', outcomeDate: '2026-04-12' }).allowed);
  assertFalse(canRecordOutcome({ ...base, outcome: 'goodwill_granted', today: '2026-04-12', outcomeDate: '2026-04-12' }).allowed);
  assertFalse(canRecordOutcome({ ...base, outcome: 'removed', today: '2026-03-10', outcomeDate: '2026-03-01' }).allowed);
});

Deno.test('R2: round 2 after verified, or after the grace period with confirmation', () => {
  const base = { strategy: 'inaccuracy_dispute' as const, graceEnd: '2026-04-11' };
  assertEquals(
    round2Availability({ ...base, status: 'round2_available', currentRoundOutcome: 'verified', today: '2026-03-20' }),
    { available: true, needsNoResponseConfirmation: false },
  );
  assertEquals(
    round2Availability({ ...base, status: 'awaiting_response', currentRoundOutcome: null, today: '2026-04-11' }),
    { available: false, needsNoResponseConfirmation: false },
  );
  assertEquals(
    round2Availability({ ...base, status: 'awaiting_response', currentRoundOutcome: null, today: '2026-04-12' }),
    { available: true, needsNoResponseConfirmation: true },
  );
  assertFalse(
    round2Availability({ ...base, strategy: 'debt_validation', status: 'outcome_recorded', currentRoundOutcome: 'validation_not_received', today: '2026-05-01' }).available,
  );
});

// ------------------------------------------------------------------------------------------------
// Billing — S2 (no fee before service), S3 (cancellation), guarantee. Mirrors the Phase 1 billing
// acceptance tests (a)–(e).
// ------------------------------------------------------------------------------------------------
const TZ = 'America/New_York';
function sub(overrides: Partial<Subscription> = {}): Subscription {
  const signed = new Date('2026-11-09T20:00:00Z');
  return {
    id: 'sub-1',
    status: 'pending_first_service',
    provider: 'test',
    price_cents: 2499,
    contract_signed_at: signed,
    three_day_cancel_deadline: threeDayCancelDeadline(signed, TZ).deadline,
    first_service_performed_at: null,
    first_charge_at: null,
    current_period_start: null,
    current_period_end: null,
    cancelled_at: null,
    ...overrides,
  };
}
function charge(c: Partial<Charge>): Charge {
  return {
    id: 'ch-1',
    amount_cents: 2499,
    charged_at: new Date('2026-11-10T15:00:00Z'),
    period_start: '2026-11-10',
    period_end: '2026-12-10',
    status: 'succeeded',
    ...c,
  };
}

Deno.test('billing (a): signup and never upload → never charged', () => {
  const s = sub();
  for (const now of ['2026-11-10T00:00:00Z', '2027-06-01T00:00:00Z', '2030-01-01T00:00:00Z']) {
    assertEquals(dueCharges(s, [], new Date(now), TZ), []);
  }
});

Deno.test('billing (b): first letter → exactly one first charge, then monthly in arrears', () => {
  const s = sub({ status: 'active', first_service_performed_at: new Date('2026-11-10T15:00:00Z') });
  const first = dueCharges(s, [], new Date('2026-11-10T15:00:05Z'), TZ);
  assertEquals(first.length, 1);
  assertEquals(first[0].periodStart, '2026-11-10');
  assertEquals(first[0].periodEnd, '2026-12-10');
  assertEquals(first[0].idempotencyKey, 'sub-1:0');
  const charged = { ...s, first_charge_at: first[0].chargedAt };
  const existing = [charge({ charged_at: first[0].chargedAt })];
  assertEquals(dueCharges(charged, existing, new Date('2026-12-09T23:00:00Z'), TZ), []);
  const second = dueCharges(charged, existing, new Date('2026-12-10T06:00:00Z'), TZ);
  assertEquals(second.map((c) => [c.index, c.periodStart, c.periodEnd]), [[1, '2026-12-10', '2027-01-10']]);
});

Deno.test('billing: a charge can never predate the first service', () => {
  const s = sub({ status: 'active', first_service_performed_at: new Date('2026-11-10T15:00:00Z') });
  assertEquals(dueCharges(s, [], new Date('2026-11-10T14:00:00Z'), TZ), []);
});

Deno.test('billing (c): cancel inside the 3-business-day window → $0 owed, refund everything', () => {
  const s = sub({ status: 'active', first_service_performed_at: new Date('2026-11-10T15:00:00Z') });
  const effect = cancellationEffect(s, [charge({})], new Date('2026-11-13T22:00:00Z'), TZ);
  assert(effect.withinWindow);
  assertEquals(effect.refundChargeIds, ['ch-1']);
  assertEquals(effect.accessUntil, null);
});

Deno.test('billing (d): cancel later → no refund, access to the end of the paid period, no more charges', () => {
  const s = sub({ status: 'active', first_service_performed_at: new Date('2026-11-10T15:00:00Z') });
  const effect = cancellationEffect(s, [charge({})], new Date('2026-11-20T15:00:00Z'), TZ);
  assertFalse(effect.withinWindow);
  assertEquals(effect.refundChargeIds, []);
  assertEquals(effect.accessUntil, '2026-12-10');
  assertEquals(effect.retainedUntil, '2027-11-20');
  const cancelled = { ...s, status: 'cancelled' as const, cancelled_at: new Date('2026-11-20T15:00:00Z') };
  assertEquals(dueCharges(cancelled, [charge({})], new Date('2027-01-15T00:00:00Z'), TZ), []);
  const ent = entitlements({ accountStatus: 'cancelled', sub: cancelled, charges: [charge({})], today: '2026-11-25' });
  assert(ent.canCreate);
  assertEquals(ent.accessUntil, '2026-12-10');
  const after = entitlements({ accountStatus: 'cancelled', sub: cancelled, charges: [charge({})], today: '2026-12-10' });
  assertFalse(after.canCreate);
  assert(after.canExport);
});

Deno.test('billing: cancelling before any charge ends letter creation but keeps export', () => {
  const cancelled = sub({ status: 'cancelled', cancelled_at: new Date('2026-11-20T00:00:00Z') });
  const ent = entitlements({ accountStatus: 'cancelled', sub: cancelled, charges: [], today: '2026-11-20' });
  assertFalse(ent.canCreate);
  assert(ent.canExport);
});

Deno.test('billing (e): 90-day guarantee conditions', () => {
  const s = sub({ status: 'active', first_charge_at: new Date('2026-11-10T15:00:00Z') });
  const ok = { sub: s, hasReport: true, hasLetter: true, hasMailedDispute: true, timeZone: TZ, alreadyClaimed: false };
  assert(guaranteeCheck({ ...ok, now: new Date('2027-02-01T12:00:00Z') }).eligible);
  assertEquals(guaranteeCheck({ ...ok, now: new Date('2027-02-01T12:00:00Z') }).windowEnds, '2027-02-08');
  assertFalse(guaranteeCheck({ ...ok, now: new Date('2027-02-09T12:00:00Z') }).eligible);
  assertFalse(guaranteeCheck({ ...ok, hasMailedDispute: false, now: new Date('2026-12-01T12:00:00Z') }).eligible);
});

Deno.test('addMonths clamps to the end of the month', () => {
  assertEquals(addMonths('2027-01-31', 1), '2027-02-28');
  assertEquals(addMonths('2028-01-31', 1), '2028-02-29');
  assertEquals(addMonths('2026-12-15', 1), '2027-01-15');
});

// ------------------------------------------------------------------------------------------------
// Strategy engine (Screen 4) and T2/T3
// ------------------------------------------------------------------------------------------------
Deno.test('strategy: recommendation table', () => {
  const r = (item_category: any, user_review_status: any = 'unreviewed', flags: string[] = []) =>
    recommend({ item_category, user_review_status, flags });
  assertEquals(r('collection').strategy, 'debt_validation');
  assertEquals(r('collection').thenStrategy, 'inaccuracy_dispute');
  assertEquals(r('collection', 'marked_not_recognized').strategy, 'inaccuracy_dispute');
  assertEquals(r('collection', 'marked_not_recognized').reasonCode, 'not_mine');
  assertEquals(r('collection', 'marked_accurate').strategy, 'pay_for_delete');
  assertEquals(r('late_payment', 'confirmed').strategy, 'goodwill');
  assertEquals(r('charge_off').strategy, 'inaccuracy_dispute');
  assertEquals(r('charge_off', 'unreviewed', ['possible_duplicate']).reasonCode, 'duplicate');
  assertEquals(r('hard_inquiry').reasonCode, 'unauthorized_inquiry');
  for (const c of ['bankruptcy', 'foreclosure', 'repossession']) {
    const rec = r(c);
    assertEquals(rec.strategy, null);
    assert(rec.routeToSupport);
  }
});

Deno.test('strategy: accurate items can never be disputed as inaccurate', () => {
  const allowed = allowedStrategies({ item_category: 'collection', user_review_status: 'marked_accurate', flags: [] });
  assertFalse(allowed.includes('inaccuracy_dispute'));
  assertEquals(allowedStrategies({ item_category: 'bankruptcy', user_review_status: 'unreviewed', flags: [] }), []);
});

Deno.test('T2: one letter per bureau; same account groups across bureaus', () => {
  assertEquals(letterCount('inaccuracy_dispute', 2), 2);
  assertEquals(letterCount('debt_validation', 3), 1);
  const a = groupKey({ creditor_name: 'Midland Credit Management, Inc.', account_number_masked: 'XXXX4821', item_category: 'collection' });
  const b = groupKey({ creditor_name: 'MIDLAND CREDIT MGMT', account_number_masked: '****4821', item_category: 'collection' });
  assertEquals(a.split('|')[2], b.split('|')[2]);
});

// ------------------------------------------------------------------------------------------------
// Templates (03-LETTER-TEMPLATES.md)
// ------------------------------------------------------------------------------------------------
const consumer: MergeData = {
  consumer_full_name: 'Jordan A. Rivera',
  consumer_address_line1: '42 Elm Street',
  consumer_address_line2: 'Apt 3',
  consumer_city: 'Columbus',
  consumer_state: 'OH',
  consumer_zip: '43215',
  consumer_dob: 'April 9, 1988',
  consumer_ssn_last4: null,
  date_today: 'November 9, 2026',
  bureau_name: 'Experian',
  bureau_address_block: ['Experian', 'P.O. Box 4500', 'Allen, TX 75013'],
  creditor_name: 'Comenity Bank',
  collector_name: 'Midland Credit Management',
  collector_address_block: ['PO Box 2037', 'Warren, MI 48090'],
  creditor_address_block: ['PO Box 182789', 'Columbus, OH 43218'],
  account_last4: '4821',
  item_status: 'Collection',
  item_balance: '$1,284',
  date_opened: 'March 2019',
  dispute_reason_user_words: 'I do not recognize this account.',
  round1_mailed_date: 'March 2, 2026',
  round1_summary: 'In that letter I disputed the Comenity Bank account ending in 4821 as not mine. You responded on March 30, 2026 that it was verified.',
  round1_received_estimate_date: 'March 7, 2026',
  offer_amount: '$600',
  validation_letter_date: null,
};

const allTemplates: Array<[TemplateType, Record<string, unknown>]> = [
  ['fcra_dispute_bureau', {}],
  ['debt_validation_collector', { validation_source: 'both', validation_basis: 'amount' }],
  ['goodwill_creditor', { goodwill_story: 'I missed one payment while I was in the hospital.', goodwill_since_then: 'brought the account current' }],
  ['pay_for_delete', { p4d_option: 'not_admitting' }],
  ['round2_followup', { round1_outcome: 'verified', round2_whats_new: 'I have enclosed a letter from Comenity showing the account was closed with no balance.' }],
  ['cease_and_desist', { cnd_mode: 'written_only', cnd_paired_with_validation: true }],
];

Deno.test('templates: all six render as the consumer, with no placeholders and no app name', () => {
  for (const [type, options] of allTemplates) {
    const r = renderTemplate(type, consumer, options);
    assert(r.ok, `${type} should render: ${JSON.stringify(r.missing)}`);
    const text = r.text!;
    assertNotMatch(text, /\{\{|\}\}|\[|\]|INSERT|undefined|null/, `${type} contains a placeholder`);
    assertMatch(text, /Sincerely,\n\n\n\nJordan A\. Rivera\n$/);
    assertMatch(text, /^Jordan A\. Rivera\n42 Elm Street, Apt 3\nColumbus, OH 43215\n/);
    assertNotMatch(text, /credit repair app/i);
  }
});

Deno.test('template A: SSN line only when provided; ID sentence removed when not enclosing', () => {
  const a = renderTemplate('fcra_dispute_bureau', consumer);
  assertNotMatch(a.text!, /Social Security/);
  const withSsn = renderTemplate('fcra_dispute_bureau', { ...consumer, consumer_ssn_last4: '1234' });
  assertMatch(withSsn.text!, /Last 4 of Social Security number: XXX-XX-1234/);
  const noId = renderTemplate('fcra_dispute_bureau', consumer, { enclosing_id_documents: false });
  assertNotMatch(noId.text!, /I have enclosed/);
  assertMatch(a.text!, /within 30 days of receiving this letter/);
});

Deno.test('templates: missing data blocks the letter with specific prompts', () => {
  const r = renderTemplate('fcra_dispute_bureau', { ...consumer, consumer_address_line1: null, dispute_reason_user_words: '' });
  assertFalse(r.ok);
  assertEquals(r.missing.map((m) => m.field).sort(), ['consumer_address_line1', 'dispute_reason_user_words']);
  const b = renderTemplate('debt_validation_collector', { ...consumer, collector_address_block: [] });
  assertEquals(b.missing.map((m) => m.field), ['collector_address_block']);
  assertEquals(renderTemplate('pay_for_delete', consumer, {}).missing.map((m) => m.field), ['p4d_option']);
  assertEquals(renderTemplate('cease_and_desist', consumer, {}).missing.map((m) => m.field), ['cnd_mode']);
});

Deno.test('template E: paragraph follows the recorded round-1 outcome', () => {
  const verified = renderTemplate('round2_followup', consumer, { round1_outcome: 'verified', round2_whats_new: 'New proof.' });
  assertMatch(verified.text!, /You reported that this information was verified\. The item is still inaccurate: I do not recognize this account\. I am disputing/);
  const none = renderTemplate('round2_followup', consumer, { round1_outcome: 'no_response', round2_whats_new: 'New proof.' });
  assertMatch(none.text!, /received my letter on or about March 7, 2026/);
});

// ------------------------------------------------------------------------------------------------
// Crypto
// ------------------------------------------------------------------------------------------------
const KEY_A = 'a:' + btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const KEY_B = 'b:' + btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));

Deno.test('crypto: field, file and token round trips; key rotation', async () => {
  Deno.env.set('FIELD_ENCRYPTION_KEYS', KEY_A);
  resetKeyCache();
  const c = await encryptField('Jordan Rivera');
  assertMatch(c!, /^a\./);
  assertEquals(await decryptField(c), 'Jordan Rivera');
  assertEquals(await encryptField(''), null);
  const blob = await encryptBytes(new TextEncoder().encode('%PDF-1.7'));
  assertEquals(new TextDecoder().decode(await decryptBytes(blob)), '%PDF-1.7');

  const token = await signDownloadToken('user-1', 'letter:abc', 60);
  assertEquals((await verifyDownloadToken(token))?.res, 'letter:abc');
  assertEquals(await verifyDownloadToken(token.slice(0, -2) + 'xx'), null);
  assertEquals(await verifyDownloadToken(await signDownloadToken('user-1', 'letter:abc', -1)), null);

  Deno.env.set('FIELD_ENCRYPTION_KEYS', `${KEY_B},${KEY_A}`);
  resetKeyCache();
  assertEquals(await decryptField(c), 'Jordan Rivera');
  assertMatch((await encryptField('x'))!, /^b\./);
});
