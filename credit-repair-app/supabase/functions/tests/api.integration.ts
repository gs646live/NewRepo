// End-to-end API test against the local Supabase stack (npm run db:start, npm run functions).
// Run: npm run test:api
//
// Walks the Phase 1 core loop and the billing acceptance tests through the real HTTP API and
// database: onboarding order (CROA), upload + parse, analysis, picker, letters, mailing (R1),
// outcomes (O1/O2), round 2 (R2), support, admin, cancellation (S1/S3), never-upload = never charged.

import { assert, assertEquals, assertMatch } from 'jsr:@std/assert@1.0.14';
import postgres from 'npm:postgres@3.4.9';
import { invoicePdf, makeTruth, renderReport } from './fixtures/synthetic.ts';
import { addDays, todayInZone } from '../_shared/dates.ts';

const status = JSON.parse(new TextDecoder().decode((await new Deno.Command('npx', { args: ['supabase', 'status', '-o', 'json'], cwd: new URL('../../..', import.meta.url).pathname, stdout: 'piped', stderr: 'null' }).output()).stdout));
const BASE = status.API_URL as string;
const ANON = status.ANON_KEY as string;
const API = `${BASE}/functions/v1/api`;
const sql = postgres(status.DB_URL, { onnotice: () => {} });
const env = Object.fromEntries((await Deno.readTextFile(new URL('../.env', import.meta.url))).split('\n').filter((l) => l.includes('=') && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

async function signUp(): Promise<{ token: string; email: string; id: string }> {
  const email = `test-${crypto.randomUUID().slice(0, 8)}@example.com`;
  const res = await fetch(`${BASE}/auth/v1/signup`, { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password: 'correct horse battery 9' }) });
  const json = await res.json();
  assert(json.access_token, `signup failed: ${JSON.stringify(json)}`);
  return { token: json.access_token, email, id: json.user.id };
}

function client(token: string) {
  const call = async (method: string, path: string, body?: unknown, expect = 200) => {
    const res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, apikey: ANON, ...(body instanceof FormData ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : null;
    assertEquals(res.status, expect, `${method} ${path} → ${res.status}: ${text.slice(0, 400)}`);
    return json;
  };
  return {
    get: (p: string, expect?: number) => call('GET', p, undefined, expect),
    post: (p: string, b?: unknown, expect?: number) => call('POST', p, b ?? {}, expect),
    put: (p: string, b?: unknown, expect?: number) => call('PUT', p, b ?? {}, expect),
    patch: (p: string, b?: unknown, expect?: number) => call('PATCH', p, b ?? {}, expect),
  };
}

const PROFILE = {
  first_name: 'Jordan', middle_name: 'A', last_name: 'Rivera', date_of_birth: '1988-04-09',
  address_line1: '42 Elm Street', address_line2: 'Apt 3', city: 'Columbus', state: 'OH', zip: '43215', timezone: 'America/New_York',
  eligibility: { is_adult: true, own_report: true, us_resident: true, state: 'OH' },
};

async function onboard(api: ReturnType<typeof client>) {
  await api.put('/profile', PROFILE);
  const esign = await api.get('/legal/esign_consent');
  await api.post('/onboarding/esign', { version: esign.document.version, agree: true });
  const disc = await api.get('/legal/disclosure');
  await api.post('/onboarding/disclosure', { version: disc.document.version, read_to_end: true });
  const contract = await api.get('/legal/contract');
  await api.post('/onboarding/contract', { version: contract.document.version, typed_name: 'Jordan A Rivera' });
  await api.post('/onboarding/notice-seen');
  await api.post('/onboarding/plan');
}

Deno.test({ name: 'API: Phase 1 core loop, CROA order, billing rules', sanitizeResources: false, sanitizeOps: false, fn: async (t) => {
  const user = await signUp();
  const api = client(user.token);

  await t.step('onboarding is enforced in order: disclosure → contract → plan', async () => {
    assertEquals((await api.get('/me')).onboarding.next_step, 'eligibility');
    await api.put('/profile', { ...PROFILE, date_of_birth: '2015-01-01' }, 400);
    await api.put('/profile', PROFILE);
    assertEquals((await api.get('/me')).onboarding.next_step, 'disclosure');
    await api.post('/onboarding/plan', {}, 409);
    const contract = await api.get('/legal/contract');
    await api.post('/onboarding/contract', { version: contract.document.version, typed_name: 'Jordan A Rivera' }, 409);
    const disc = await api.get('/legal/disclosure');
    await api.post('/onboarding/disclosure', { version: disc.document.version, read_to_end: true }, 409); // E-SIGN consent first
    const esign = await api.get('/legal/esign_consent');
    await api.post('/onboarding/esign', { version: esign.document.version, agree: true });
    await api.post('/onboarding/disclosure', { version: disc.document.version, read_to_end: false }, 400);
    await api.post('/onboarding/disclosure', { version: disc.document.version, read_to_end: true });
    await api.post('/onboarding/contract', { version: contract.document.version, typed_name: 'Someone Else' }, 400);
    const signed = await api.post('/onboarding/contract', { version: contract.document.version, typed_name: 'jordan a rivera' });
    assertMatch(signed.three_day_deadline.label, /at 11:59 PM E[SD]T$/);
    assertEquals((await api.get('/me')).onboarding.next_step, 'cancellation_notice');
    await api.post('/onboarding/notice-seen');
    await api.post('/onboarding/plan');
    const me = await api.get('/me');
    assertEquals(me.onboarding.next_step, 'done');
    assertEquals(me.subscription.status, 'pending_first_service');
    const billing = await api.get('/billing');
    assertEquals(billing.first_charge.charged, false);
    assert(billing.three_day_window.open);
    assertEquals(billing.charges.length, 0);
    const outbox = await sql`select kind from app.email_outbox where user_id = ${user.id} order by created_at`;
    assertEquals(outbox.map((r) => r.kind), ['disclosure_copy', 'contract_copy']);
  });

  let disputeBureau = '';
  let disputeCollector = '';
  await t.step('upload, duplicate and wrong-document handling', async () => {
    const truth = makeTruth('experian', 4);
    const pdf = await renderReport(truth, 4);
    const form = new FormData();
    form.append('bureau_slot', 'experian');
    form.append('file', new File([new Uint8Array(pdf)], 'experian.pdf', { type: 'application/pdf' }));
    const up = await api.post('/reports', form);
    assertEquals(up.report.bureau, 'experian');
    assert(up.summary.negatives >= 3);
    const again = new FormData();
    again.append('bureau_slot', 'experian');
    again.append('file', new File([new Uint8Array(pdf)], 'experian.pdf', { type: 'application/pdf' }));
    const dup = await api.post('/reports', again, 409);
    assertEquals(dup.error.code, 'duplicate_report');
    const wrong = new FormData();
    wrong.append('bureau_slot', 'unknown');
    wrong.append('file', new File([new Uint8Array(await invoicePdf())], 'invoice.pdf', { type: 'application/pdf' }));
    assertEquals((await api.post('/reports', wrong, 422)).error.code, 'wrong_document');
    const file = await sql`select file_ref_enc, file_sha256 from app.reports where user_id = ${user.id} and parser_status = 'parsed'`;
    assertMatch(file[0].file_ref_enc, /^k1\./); // the storage key itself is encrypted
  });

  await t.step('analysis, picker, drafting (first service → first charge, never before)', async () => {
    const analysis = await api.get('/analysis');
    assert(analysis.summary.negative_items >= 3);
    assertMatch(analysis.summary.text, /items? that may be hurting your credit across 1 report/);
    const picker = await api.get('/picker');
    assertMatch(picker.banner, /Dispute only what you believe is inaccurate/);
    const collection = picker.items.find((i: { category: string }) => i.category === 'collection');
    const other = picker.items.find((i: { category: string; requires_support: boolean }) => i.category !== 'collection' && !i.requires_support);
    assertEquals(collection.recommendation.strategy, 'debt_validation');
    assert(collection.options.some((o: { strategy: string }) => o.strategy === 'inaccuracy_dispute'));
    const before = await sql`select first_service_performed_at, first_charge_at from app.subscriptions where user_id = ${user.id}`;
    assertEquals(before[0].first_service_performed_at, null);
    const drafted = await api.post('/picker/draft', {
      selections: [
        { group_key: collection.key, strategy: 'debt_validation' },
        { group_key: other.key, strategy: 'inaccuracy_dispute', reason_code: 'not_mine' },
      ],
    });
    assertEquals(drafted.disputes.length, 2);
    const bureau = drafted.disputes.find((d: { recipient: string }) => d.recipient === 'Experian');
    const coll = drafted.disputes.find((d: { recipient: string }) => d.recipient !== 'Experian');
    assert(bureau.letter_id, 'bureau letter generated');
    assert(coll.letter_id, 'collector letter generated with the address printed on the report');
    const collView = await api.get(`/letters/${coll.letter_id}`);
    assertMatch(collView.letter.recipient.address[0], /^PO BOX \d+$/);
    assertMatch(collView.letter.body, /Re: Request for validation of debt/);
    disputeBureau = bureau.dispute_id;
    disputeCollector = coll.dispute_id;
    const after = await sql`select first_service_performed_at, first_charge_at, status from app.subscriptions where user_id = ${user.id}`;
    assert(after[0].first_service_performed_at);
    assert(after[0].first_charge_at >= after[0].first_service_performed_at);
    const charges = await sql`select amount_cents, status from app.charges where user_id = ${user.id}`;
    assertEquals(charges.map((c) => [c.amount_cents, c.status]), [[2499, 'succeeded']]);
    const billing = await api.get('/billing');
    assert(billing.first_charge.charged);
    assertMatch(billing.next_charge.label, /^[A-Z][a-z]+ \d{1,2}, \d{4}$/);
    assertEquals(billing.charges.length, 1);
  });

  let letterId = '';
  await t.step('letter studio: preview, bounded edit → new version, export, mark mailed (R1)', async () => {
    const coll = await api.patch(`/disputes/${disputeCollector}/letter`, { recipient_address: 'PO Box 2037\nWarren, MI 48090' });
    assert(coll.ok);
    const { letter_id } = await api.get(`/disputes/${disputeBureau}/letter`);
    letterId = letter_id;
    const view = await api.get(`/letters/${letterId}`);
    assertMatch(view.letter.body, /^Jordan A Rivera\n42 Elm Street, Apt 3\nColumbus, OH 43215/);
    assertMatch(view.letter.body, /I do not recognize this account\. It is not mine/);
    assert(!/credit repair app/i.test(view.letter.body));
    assertEquals(view.letter.recipient.address[0], 'Experian');
    await api.patch(`/disputes/${disputeBureau}/letter`, { reason_text: 'This collection is not mine. I have never had an account with this company. {{hack}}' });
    const { letter_id: v2 } = await api.get(`/disputes/${disputeBureau}/letter`);
    assert(v2 !== letterId, 'editing creates a new version');
    const v2view = await api.get(`/letters/${v2}`);
    assertEquals(v2view.letter.version, 2);
    assert(!v2view.letter.body.includes('{{'), 'braces are stripped from user text');
    letterId = v2;
    const early = await api.post(`/letters/${letterId}/mailed`, {}, 409);
    assertEquals(early.error.code, 'export_first');
    const exp = await api.post(`/letters/${letterId}/export`, { kind: 'download' });
    const pdf = await fetch(exp.url.replace(/^https?:\/\/[^/]+/, BASE));
    assertEquals(pdf.status, 200);
    assertEquals(new TextDecoder().decode((await pdf.arrayBuffer()).slice(0, 5)), '%PDF-');
    const forged = await fetch(exp.url.replace(/^https?:\/\/[^/]+/, BASE).replace(/.$/, (c: string) => (c === 'A' ? 'B' : 'A')));
    assertEquals(forged.status, 403);
    const today = todayInZone('America/New_York');
    const mailed = await api.post(`/letters/${letterId}/mailed`, { mailed_date: today, mail_method: 'certified_return_receipt', tracking_number: '9400 1000 0000 0000 0000 00' });
    assertEquals(mailed.response_due_date, addDays(today, 35));
    await api.patch(`/disputes/${disputeBureau}/letter`, { reason_text: 'Changed my mind.' }, 409); // locked after mailing (L1)
    const locked = await sql`select count(*)::int as n from app.letters where dispute_id = ${disputeBureau} and superseded_at is null`;
    assertEquals(locked[0].n, 1);
  });

  await t.step('tracker: countdown, outcomes (O2), round 2 (R2)', async () => {
    const tracker = await api.get('/tracker');
    const card = tracker.disputes.find((d: { id: string }) => d.id === disputeBureau);
    assertEquals(card.ring.daysLeft, 35);
    assertEquals(card.ring.state, 'comfortable');
    assertMatch(card.status_line, /^Waiting for Experian — due /);
    assertEquals(card.timeline[0].steps.map((s: { key: string }) => s.key), ['created', 'mailed', 'due', 'outcome']);
    const tooEarly = await api.post(`/disputes/${disputeBureau}/outcome`, { outcome_type: 'no_response' }, 400);
    assertMatch(tooEarly.error.message, /grace period/);
    const rec = await api.post(`/disputes/${disputeBureau}/outcome`, { outcome_type: 'verified', note: 'Letter said verified.' });
    assertEquals(rec.status, 'round2_available');
    const r2 = await api.post(`/disputes/${disputeBureau}/round2`, { whats_new: 'I have enclosed a statement from the original creditor showing a different account.' });
    assert(r2.ok);
    const view = await api.get(`/letters/${r2.letterId}`);
    assertEquals(view.letter.round, 2);
    assertEquals(view.letter.template.code, 'E');
    assertMatch(view.letter.body, /You reported that this information was verified\./);
    assertMatch(view.letter.body, /I am writing to follow up on a dispute I sent you on /);
    const detail = await api.get(`/disputes/${disputeBureau}`);
    assert(detail.dispute.history.some((h: { type: string }) => h.type === 'outcome_recorded'));
  });

  await t.step('progress counters show their sources', async () => {
    const p = await api.get('/progress');
    assertEquals(p.counters.letters_sent.value, 1);
    assertEquals(p.counters.in_dispute.value, 1);
    assertEquals(p.counters.letters_sent.sources.length, 1);
  });

  await t.step('support: thread with context, staff reply, isolation between users', async () => {
    const thread = await api.post('/support/threads', { topic: 'dispute', body: 'Experian verified this — what now?', dispute_id: disputeBureau });
    const staffUser = await signUp();
    await sql`insert into app.staff (user_id, email, display_name) values (${staffUser.id}, ${staffUser.email}, 'Greg')`;
    const staff = client(staffUser.token);
    const queue = await staff.get('/admin/support?status=open');
    assert(queue.threads.some((x: { id: string }) => x.id === thread.id));
    const detail = await staff.get(`/admin/support/${thread.id}`);
    assertEquals(detail.context.dispute.status, 'round2_available');
    assertEquals(detail.context.report, undefined, 'no report contents unless attached');
    await staff.post(`/admin/support/${thread.id}/reply`, { body: 'A verified result is common. Your round-2 letter is ready.' });
    const mine = await api.get(`/support/threads/${thread.id}`);
    assertEquals(mine.messages.at(-1).author_name, 'Greg');
    await api.get('/admin/support', 403);
    // Another customer can't see this user's letters or threads.
    const other = client((await signUp()).token);
    await other.get(`/letters/${letterId}`, 404);
    await other.get(`/support/threads/${thread.id}`, 404);
    const audits = await sql`select action from app.audit_log where actor_type = 'staff' and user_id = ${user.id}`;
    assert(audits.some((a) => a.action === 'staff.thread_viewed'));
  });

  await t.step('Flow D: cancel inside the 3-day window → $0 owed, refund, read-only after', async () => {
    const preview = await api.get('/billing/cancel-preview');
    assertEquals(preview.title, 'Cancel your Tracking Plan?');
    assert(preview.within_window);
    const done = await api.post('/billing/cancel');
    assert(done.within_window);
    assertEquals(done.refunded_charges, 1);
    assertMatch(done.message, /^Cancelled on .+\. No further charges\./);
    const billing = await api.get('/billing');
    assertEquals(billing.charges[0].status, 'refunded');
    assertEquals(billing.cancel.available, false);
    const picker = await api.get('/picker');
    const blocked = await api.post('/picker/draft', { selections: [{ group_key: picker.items[0].key, strategy: picker.items[0].options[0]?.strategy ?? 'inaccuracy_dispute' }] }, 403);
    assertEquals(blocked.error.code, 'plan_inactive');
    const links = await api.post('/account/export');
    const hist = await fetch(links.history_pdf.replace(/^https?:\/\/[^/]+/, BASE));
    assertEquals(hist.status, 200);
    const csv = await (await fetch(links.history_csv.replace(/^https?:\/\/[^/]+/, BASE))).text();
    assertMatch(csv, /^item,recipient,letter_type,status,round/);
    const email = await sql`select kind from app.email_outbox where user_id = ${user.id} and kind = 'cancellation_confirmation'`;
    assertEquals(email.length, 1);
  });
} });

Deno.test({ name: 'API: billing (a) signup + never upload → never charged; jobs are authenticated', sanitizeResources: false, sanitizeOps: false, fn: async () => {
  const user = await signUp();
  const api = client(user.token);
  await onboard(api);
  const unauthorized = await fetch(`${BASE}/functions/v1/jobs`, { method: 'POST' });
  assertEquals(unauthorized.status, 401);
  await unauthorized.body?.cancel();
  for (const days of [1, 40, 400]) {
    const at = new Date(Date.now() + days * 86_400_000).toISOString();
    const res = await fetch(`${BASE}/functions/v1/jobs?now=${encodeURIComponent(at)}&user=${user.id}`, { method: 'POST', headers: { 'x-jobs-secret': env.JOBS_SECRET } });
    assertEquals(res.status, 200, await res.text());
  }
  const charges = await sql`select count(*)::int as n from app.charges where user_id = ${user.id}`;
  assertEquals(charges[0].n, 0);
  const sub = await sql`select status, first_charge_at from app.subscriptions where user_id = ${user.id}`;
  assertEquals(sub[0].status, 'pending_first_service');
  assertEquals(sub[0].first_charge_at, null);
  await sql.end();
} });
