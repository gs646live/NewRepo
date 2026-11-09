// Screen 8 (Billing), Flow D (cancellation in under 30 seconds), the 90-day guarantee, and the
// RevenueCat webhook that mirrors Apple In-App Purchase events.

import { Hono } from 'npm:hono@4.13.17';
import { audit, db } from '../../_shared/db.ts';
import { ApiError, body, loadCtx } from '../context.ts';
import { compareDates, dateInZone, formatDate, formatInstant, todayInZone } from '../../_shared/dates.ts';
import { formatMoney, guaranteeCheck, isWithinCancelWindow, PLAN } from '../../_shared/billing.ts';
import { guaranteeText } from '../../_shared/legal.ts';
import { encryptField, safeEqual } from '../../_shared/crypto.ts';
import { queueEmail } from '../../_shared/notify.ts';
import { loadUser } from '../../_shared/profile.ts';
import {
  cancelSubscription,
  chargesFor,
  createSubscription,
  currentSubscription,
  periodLabel,
} from '../../_shared/services/billing.ts';
import { onboardingStep } from './account.ts';

export const billing = new Hono();

const APPLE_MANAGE_URL = 'https://apps.apple.com/account/subscriptions';

billing.get('/billing', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const u = ctx.user;
  const sub = await currentSubscription(sql, u.id);
  const charges = sub ? await chargesFor(sql, sub.id) : [];
  const [facts] = await sql<Array<{ reports: number; letters: number; mailed: number }>>`
    select (select count(*)::int from app.reports where user_id = ${u.id} and parser_status in ('parsed','needs_review')) as reports,
           (select count(*)::int from app.letters where user_id = ${u.id}) as letters,
           (select count(*)::int from app.letters where user_id = ${u.id} and mailed_confirmed_at is not null) as mailed`;
  const acceptances = await sql<Array<{ doc_type: string; doc_version: string; accepted_at: Date }>>`
    select distinct on (doc_type) doc_type, doc_version, accepted_at from app.legal_acceptances
    where user_id = ${u.id} and doc_type in ('disclosure', 'contract') order by doc_type, accepted_at desc`;
  const tz = u.timezone;
  const succeeded = charges.filter((ch) => ch.status === 'succeeded');
  const windowOpen = !!sub && !sub.cancelled_at && isWithinCancelWindow(sub, ctx.now);
  const guarantee = guaranteeCheck({
    sub, hasReport: facts.reports > 0, hasLetter: facts.letters > 0, hasMailedDispute: facts.mailed > 0, now: ctx.now, timeZone: tz,
    alreadyClaimed: !!sub?.guarantee_claim_at,
  });
  const paidThrough = succeeded.map((ch) => ch.period_end).sort().at(-1) ?? null;
  return c.json({
    plan: {
      name: PLAN.name,
      price_label: '$24.99/month',
      provider: sub?.provider ?? null,
      test_mode: sub?.provider === 'test',
    },
    status: sub
      ? {
        code: sub.status,
        label: sub.cancelled_at
          ? `Cancelled on ${formatInstant(sub.cancelled_at, tz)}`
          : sub.first_charge_at
          ? 'Active'
          : 'Active — not yet charged',
      }
      : null,
    first_charge: sub
      ? sub.first_charge_at
        ? { charged: true, label: `First charged on ${formatDate(dateInZone(sub.first_charge_at, tz))}.` }
        : { charged: false, label: 'Your first charge happens only after your first letter is generated. Status: not yet charged.' }
      : null,
    next_charge: sub && !sub.cancelled_at
      ? sub.next_charge_at
        ? { label: formatDate(new Date(sub.next_charge_at).toISOString().slice(0, 10)) }
        : { label: null, note: sub.first_service_performed_at ? 'Waiting for your App Store purchase to complete.' : 'After your first letter is generated.' }
      : null,
    three_day_window: sub && windowOpen
      ? {
        open: true,
        ends_label: formatInstant(sub.three_day_cancel_deadline, tz),
        text: `You’re inside your 3-business-day cancellation window (ends ${formatInstant(sub.three_day_cancel_deadline, tz)}). Cancel now and you owe nothing.`,
      }
      : { open: false },
    charges: charges.map((ch) => ({
      id: ch.id,
      date: formatDate(dateInZone(ch.charged_at, tz)),
      amount: formatMoney(ch.amount_cents),
      period: periodLabel(ch.period_start, ch.period_end),
      status: ch.status,
      note: ch.status === 'refunded' ? `Refunded ${ch.refunded_at ? formatDate(dateInZone(ch.refunded_at, tz)) : ''} — ${ch.refund_reason ?? ''}`.trim() : null,
    })),
    fixed_line: 'No setup fee. No per-letter fees. Ever.',
    guarantee: {
      terms: guaranteeText(),
      eligible: guarantee.eligible,
      missing: guarantee.missing,
      window_ends: guarantee.windowEnds ? formatDate(guarantee.windowEnds) : null,
      claim: sub?.guarantee_claim_at
        ? {
          filed: formatDate(dateInZone(sub.guarantee_claim_at, tz)),
          outcome: sub.guarantee_outcome,
          note: sub.guarantee_outcome_note,
        }
        : null,
    },
    documents: [
      { type: 'contract', title: 'Service contract & Notice of Cancellation', signed: acceptances.find((a) => a.doc_type === 'contract') ? `Signed ${formatInstant(acceptances.find((a) => a.doc_type === 'contract')!.accepted_at, tz)}` : null },
      { type: 'disclosure', title: 'Consumer Credit File Rights Under State and Federal Law', signed: acceptances.find((a) => a.doc_type === 'disclosure') ? `Acknowledged ${formatInstant(acceptances.find((a) => a.doc_type === 'disclosure')!.accepted_at, tz)}` : null },
    ],
    payment_method: sub?.provider === 'revenuecat'
      ? { text: 'Managed by Apple through your App Store account.', manage_url: APPLE_MANAGE_URL }
      : { text: 'Test mode — no real payment method is charged. Production billing runs through Apple In-App Purchase.', manage_url: null },
    cancel: sub
      ? {
        available: !sub.cancelled_at,
        access_until: sub.cancelled_at && paidThrough && compareDates(paidThrough, ctx.today) > 0 ? formatDate(paidThrough) : null,
      }
      : { available: false },
    resubscribe: !sub || !!sub.cancelled_at ? { available: true, needs_contract: onboardingStep(u, ctx.profile, true) === 'contract' } : { available: false },
  });
});

billing.get('/billing/cancel-preview', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const sub = await currentSubscription(sql, ctx.user.id);
  if (!sub || sub.cancelled_at) throw new ApiError(409, 'not_active', 'There is no active plan to cancel.');
  const charges = await chargesFor(sql, sub.id);
  const within = isWithinCancelWindow(sub, ctx.now);
  const paidThrough = within ? null : charges.filter((ch) => ch.status === 'succeeded').map((ch) => ch.period_end).sort().at(-1) ?? null;
  const until = paidThrough && compareDates(paidThrough, ctx.today) > 0 ? formatDate(paidThrough) : 'today';
  return c.json({
    title: 'Cancel your Tracking Plan?',
    body: `You’ll keep access until ${until}. Your letters, reports, and dispute history stay in your account for 12 months and you can export them anytime. No further charges after you cancel.`,
    within_window: within,
    window_note: within ? 'You’re inside your first 3 business days, so you owe nothing — anything you were charged is refunded in full.' : null,
  });
});

billing.post('/billing/cancel', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const result = await sql.begin((tx) => cancelSubscription(tx as never, ctx.user, new Date()));
  if (result.alreadyCancelled) return c.json({ ok: true, already_cancelled: true });
  const effect = result.effect!;
  return c.json({
    ok: true,
    cancelled_label: result.cancelledLabel,
    within_window: effect.withinWindow,
    refunded_charges: effect.refundChargeIds.length,
    access_until: effect.accessUntil ? formatDate(effect.accessUntil) : null,
    retained_until: formatDate(effect.retainedUntil),
    message: `Cancelled on ${result.cancelledLabel}. No further charges.${effect.withinWindow ? ' You cancelled within your first 3 business days, so you owe nothing.' : ''}`,
    apple_step: result.sub.provider === 'revenuecat'
      ? { text: 'Your plan is billed through Apple. To make sure Apple doesn’t renew it, turn off auto-renew in Apple’s subscription settings. If Apple charges you after today, we’ll refund it.', url: APPLE_MANAGE_URL }
      : null,
  });
});

billing.post('/billing/cancel-reason', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 300) : '';
  if (!reason) return c.json({ ok: true });
  const sql = db();
  const sub = await currentSubscription(sql, ctx.user.id);
  if (sub?.cancelled_at) await sql`update app.subscriptions set cancel_reason = ${reason} where id = ${sub.id}`;
  return c.json({ ok: true });
});

billing.post('/billing/guarantee', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const sql = db();
  const u = ctx.user;
  const sub = await currentSubscription(sql, u.id);
  const [facts] = await sql<Array<{ reports: number; letters: number; mailed: number }>>`
    select (select count(*)::int from app.reports where user_id = ${u.id} and parser_status in ('parsed','needs_review')) as reports,
           (select count(*)::int from app.letters where user_id = ${u.id}) as letters,
           (select count(*)::int from app.letters where user_id = ${u.id} and mailed_confirmed_at is not null) as mailed`;
  const check = guaranteeCheck({ sub, hasReport: facts.reports > 0, hasLetter: facts.letters > 0, hasMailedDispute: facts.mailed > 0, now: ctx.now, timeZone: u.timezone, alreadyClaimed: !!sub?.guarantee_claim_at });
  if (!check.eligible || !sub) throw new ApiError(400, 'guarantee_not_eligible', check.missing.join(' '), { missing: check.missing });
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 1000) : '';
  await sql.begin(async (tx) => {
    await tx`update app.subscriptions set guarantee_claim_at = now(), guarantee_claim_note = ${note || null} where id = ${sub.id}`;
    const [thread] = await tx<Array<{ id: string }>>`
      insert into app.support_threads (user_id, subject, topic, status) values (${u.id}, '90-day guarantee refund request', 'guarantee', 'open') returning id`;
    await tx`insert into app.support_messages (thread_id, author_type, author_name, body_enc)
             values (${thread.id}, 'user', null, ${(await encryptField(note || 'I’d like to use the 90-day guarantee.'))!})`;
    await tx`insert into app.support_messages (thread_id, author_type, author_name, body_enc)
             values (${thread.id}, 'system', null, ${(await encryptField('We received your guarantee request. A person will review it and reply within 1 business day. Your request doesn’t affect any of your rights, including cancellation.'))!})`;
    await audit(tx, { actor: 'user', actorId: u.id, userId: u.id, action: 'guarantee.claimed', entity: 'subscription', entityId: sub.id });
    await queueEmail(tx, { userId: u.id, to: u.email, kind: 'guarantee_received', subject: 'We received your 90-day guarantee request', text: 'A person on our team will review your request and reply within 1 business day. If it’s approved, the full amount you paid for the subscription is refunded.' });
  });
  return c.json({ ok: true });
});

billing.post('/billing/resubscribe', async (c) => {
  const ctx = await loadCtx(c);
  const step = onboardingStep(ctx.user, ctx.profile, false);
  if (step !== 'plan' && step !== 'cancellation_notice') {
    throw new ApiError(409, step === 'contract' ? 'contract_required' : 'onboarding_order',
      step === 'contract' ? 'The contract changed since you signed. Please review and sign the current version first.' : 'Please finish the sign-up steps first.');
  }
  const sub = await createSubscription(db(), { ...ctx.user, cancel_notice_seen_at: ctx.user.cancel_notice_seen_at ?? new Date() }, ctx.now);
  return c.json({ ok: true, status: sub.status });
});

// ------------------------------------------------------------------------------------------------
// RevenueCat → Subscription mirror (Apple In-App Purchase). The backend stays the authority on
// "service performed": a purchase that would land before it violates Rule S2 and is flagged.
// ------------------------------------------------------------------------------------------------
billing.post('/webhooks/revenuecat', async (c) => {
  const secret = Deno.env.get('REVENUECAT_WEBHOOK_SECRET');
  if (!secret || !safeEqual(c.req.header('Authorization') ?? '', `Bearer ${secret}`)) {
    throw new ApiError(401, 'unauthorized', 'Bad webhook credentials.');
  }
  const payload = await body<{ event?: Record<string, unknown> }>(c);
  const e = payload.event ?? {};
  const type = String(e.type ?? '');
  const userId = String(e.app_user_id ?? '');
  const sql = db();
  await audit(sql, { actor: 'system', userId: /^[0-9a-f-]{36}$/.test(userId) ? userId : null, action: `revenuecat.${type.toLowerCase()}`, meta: { id: e.id, product: e.product_id, transaction: e.transaction_id } });
  if (type === 'TEST' || !/^[0-9a-f-]{36}$/.test(userId)) return c.json({ ok: true });
  const user = await loadUser(sql, userId);
  const sub = user ? await currentSubscription(sql, userId) : null;
  if (!user || !sub) return c.json({ ok: true, note: 'no matching subscription' });
  const at = (ms: unknown) => (typeof ms === 'number' ? new Date(ms) : new Date());
  const tz = user.timezone;

  if (['INITIAL_PURCHASE', 'RENEWAL', 'NON_RENEWING_PURCHASE'].includes(type)) {
    const chargedAt = at(e.purchased_at_ms);
    const periodEnd = at(e.expiration_at_ms);
    const cents = Math.round(Number(e.price_in_purchased_currency ?? e.price ?? PLAN.priceCents / 100) * 100);
    try {
      await sql.begin(async (tx) => {
        await tx`
          insert into app.charges (subscription_id, user_id, amount_cents, currency, charged_at, period_start, period_end, status, provider_ref, idempotency_key)
          values (${sub.id}, ${userId}, ${cents}, ${String(e.currency ?? 'USD').slice(0, 3)}, ${chargedAt}, ${todayInZone(tz, chargedAt)}::date,
                  ${todayInZone(tz, periodEnd)}::date, 'succeeded', ${String(e.transaction_id ?? '')}, ${`rc:${e.transaction_id}`})
          on conflict (idempotency_key) do nothing`;
        await tx`
          update app.subscriptions set first_charge_at = coalesce(first_charge_at, ${chargedAt}), status = case when cancelled_at is null then 'active' else status end,
            apple_original_transaction_id = coalesce(apple_original_transaction_id, ${String(e.original_transaction_id ?? '') || null}),
            apple_latest_receipt_ref = ${String(e.transaction_id ?? '') || null},
            current_period_start = ${todayInZone(tz, chargedAt)}::date, current_period_end = ${todayInZone(tz, periodEnd)}::date,
            next_charge_at = ${periodEnd}
          where id = ${sub.id}`;
      });
    } catch (err) {
      // Rule S2 trigger fired: Apple charged before the first service. Flag it for a refund.
      await audit(sql, { actor: 'system', userId, action: 'billing.s2_violation_flagged', meta: { transaction: e.transaction_id, error: String((err as Error).message).slice(0, 200) } });
    }
    if (sub.cancelled_at && type === 'RENEWAL') {
      await audit(sql, { actor: 'system', userId, action: 'billing.renewal_after_cancel_refund_due', meta: { transaction: e.transaction_id } });
    }
  } else if (type === 'CANCELLATION') {
    if (e.cancel_reason === 'CUSTOMER_SUPPORT') {
      await sql`update app.charges set status = 'refunded', refunded_at = now(), refund_reason = 'Refunded through Apple'
                where idempotency_key = ${`rc:${e.transaction_id}`}`;
    } else if (!sub.cancelled_at) {
      // Cancelled in Apple's settings instead of the app: still a cancellation request, timestamped now.
      await cancelSubscription(sql, user, at(e.event_timestamp_ms));
    }
  } else if (type === 'EXPIRATION') {
    await sql`update app.subscriptions set status = case when cancelled_at is null then 'expired' else status end where id = ${sub.id}`;
  }
  return c.json({ ok: true });
});

export { formatDate };
