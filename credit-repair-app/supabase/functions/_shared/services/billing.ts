// Billing service: applies the subscription engine (../billing.ts) to the database.

import { audit, type Db } from '../db.ts';
import {
  cancellationEffect,
  type Charge,
  dueCharges,
  entitlements,
  type Entitlements,
  PLAN,
  type Subscription,
  threeDayCancelDeadline,
} from '../billing.ts';
import { dateInZone, formatDate, formatInstant } from '../dates.ts';
import { queueEmail } from '../notify.ts';
import type { UserRow } from '../profile.ts';

export type Provider = 'test' | 'revenuecat';

export function billingProvider(): Provider {
  return Deno.env.get('BILLING_PROVIDER') === 'revenuecat' ? 'revenuecat' : 'test';
}

export interface SubscriptionRow extends Subscription {
  user_id: string;
  plan: string;
  currency: string;
  contract_version: string;
  next_charge_at: Date | null;
  cancel_reason: string | null;
  guarantee_claim_at: Date | null;
  guarantee_claim_note: string | null;
  guarantee_outcome: 'approved_refund' | 'denied_with_explanation' | null;
  guarantee_outcome_note: string | null;
  apple_original_transaction_id: string | null;
  provider_customer_id: string | null;
  is_current: boolean;
  created_at: Date;
}

export async function currentSubscription(q: Db, userId: string): Promise<SubscriptionRow | null> {
  const [row] = await q<SubscriptionRow[]>`select * from app.subscriptions where user_id = ${userId} and is_current`;
  return row ?? null;
}

export async function chargesFor(q: Db, subscriptionId: string): Promise<Array<Charge & { refund_reason: string | null; refunded_at: Date | null }>> {
  return await q`select * from app.charges where subscription_id = ${subscriptionId} order by charged_at` as never;
}

export async function userEntitlements(q: Db, user: UserRow, today: string): Promise<Entitlements & { sub: SubscriptionRow | null }> {
  const sub = await currentSubscription(q, user.id);
  const charges = sub ? await chargesFor(q, sub.id) : [];
  return { ...entitlements({ accountStatus: user.account_status, sub, charges, today }), sub };
}

/** Onboarding 1.8: the plan is recorded; nothing is charged (Rule S2). */
export async function createSubscription(q: Db, user: UserRow, now: Date): Promise<SubscriptionRow> {
  if (!user.contract_signed_at || !user.contract_version) throw new Error('contract_required');
  const existing = await currentSubscription(q, user.id);
  if (existing && !existing.cancelled_at) return existing;
  if (existing) await q`update app.subscriptions set is_current = false where id = ${existing.id}`;
  const { deadline } = threeDayCancelDeadline(user.contract_signed_at, user.timezone);
  const [row] = await q<SubscriptionRow[]>`
    insert into app.subscriptions (user_id, plan, price_cents, currency, provider, status, contract_version,
                                   contract_signed_at, three_day_cancel_deadline, provider_customer_id)
    values (${user.id}, ${PLAN.code}, ${PLAN.priceCents}, ${PLAN.currency}, ${billingProvider()}, 'pending_first_service',
            ${user.contract_version}, ${user.contract_signed_at}, ${deadline}, ${user.id})
    returning *`;
  await q`update app.users set account_status = 'active' where id = ${user.id}`;
  await audit(q, { actor: 'user', actorId: user.id, userId: user.id, action: 'subscription.created', entity: 'subscription', entityId: row.id, meta: { provider: row.provider, at: now.toISOString() } });
  return row;
}

/**
 * Rule S2 trigger: the first letter generated after a completed report analysis is the "first
 * service performed". Only from this moment may a charge exist. In test mode the first charge is
 * recorded right away; with RevenueCat the App Store purchase follows and its webhook records it.
 */
export async function recordFirstService(q: Db, user: UserRow, at: Date): Promise<{ firstTime: boolean; purchaseRequired: boolean }> {
  const sub = await currentSubscription(q, user.id);
  if (!sub || sub.first_service_performed_at || sub.cancelled_at) return { firstTime: false, purchaseRequired: false };
  await q`
    update app.subscriptions
    set first_service_performed_at = ${at},
        status = case when status = 'pending_first_service' then 'active' else status end
    where id = ${sub.id}`;
  await audit(q, { actor: 'system', userId: user.id, action: 'subscription.first_service_performed', entity: 'subscription', entityId: sub.id });
  if (sub.provider === 'test') {
    await runTestCharges(q, { ...sub, first_service_performed_at: at, status: 'active' }, user.timezone, at);
    return { firstTime: true, purchaseRequired: false };
  }
  return { firstTime: true, purchaseRequired: true };
}

/** Test provider: records every charge that is due (idempotent). */
export async function runTestCharges(q: Db, sub: SubscriptionRow, timeZone: string, now: Date): Promise<number> {
  if (sub.provider !== 'test') return 0;
  const existing = await chargesFor(q, sub.id);
  const due = dueCharges(sub, existing, now, timeZone);
  for (const c of due) {
    const inserted = await q`
      insert into app.charges (subscription_id, user_id, amount_cents, currency, charged_at, period_start, period_end,
                               status, provider_ref, idempotency_key)
      values (${sub.id}, ${sub.user_id}, ${sub.price_cents}, ${sub.currency}, ${c.chargedAt}, ${c.periodStart}::date,
              ${c.periodEnd}::date, 'succeeded', ${`test_${crypto.randomUUID()}`}, ${c.idempotencyKey})
      on conflict (idempotency_key) do nothing returning id`;
    if (!inserted.length) continue;
    await q`
      update app.subscriptions
      set first_charge_at = coalesce(first_charge_at, ${c.chargedAt}),
          current_period_start = ${c.periodStart}::date,
          current_period_end = ${c.periodEnd}::date,
          next_charge_at = ${c.periodEnd}::date
      where id = ${sub.id}`;
  }
  return due.length;
}

export async function cancelSubscription(q: Db, user: UserRow, now: Date) {
  const sub = await currentSubscription(q, user.id);
  if (!sub) throw new Error('no_subscription');
  if (sub.cancelled_at) return { alreadyCancelled: true, sub };
  const charges = await chargesFor(q, sub.id);
  const effect = cancellationEffect(sub, charges, now, user.timezone);
  await q`
    update app.subscriptions
    set status = 'cancelled', cancelled_at = ${now}, next_charge_at = null,
        current_period_end = ${effect.accessUntil}::date
    where id = ${sub.id}`;
  for (const id of effect.refundChargeIds) {
    await q`update app.charges set status = 'refunded', refunded_at = ${now},
            refund_reason = 'Cancelled within the 3-business-day cancellation window (CROA)' where id = ${id}`;
  }
  await q`update app.users set account_status = 'cancelled' where id = ${user.id}`;
  await audit(q, {
    actor: 'user', actorId: user.id, userId: user.id, action: 'subscription.cancelled', entity: 'subscription', entityId: sub.id,
    meta: { cancelled_at: now.toISOString(), within_window: effect.withinWindow, refunded: effect.refundChargeIds.length },
  });
  const when = formatInstant(now, user.timezone);
  const access = effect.accessUntil
    ? `You keep full access until ${formatDate(effect.accessUntil)}.`
    : 'You can no longer create new letters, but you can still view and export everything.';
  const owe = effect.withinWindow
    ? 'You cancelled within your first 3 business days, so you owe nothing' +
      (effect.refundChargeIds.length ? ', and the charge you paid is being refunded in full.' : '.')
    : 'No further charges will be made.';
  const appleNote = sub.provider === 'revenuecat'
    ? '\n\nYour subscription is billed through Apple. If you haven’t already, turn off auto-renew in Settings → your name → Subscriptions. If Apple charges you after today, we will refund it.'
    : '';
  await queueEmail(q, {
    userId: user.id,
    to: user.email,
    kind: 'cancellation_confirmation',
    subject: 'Your Tracking Plan is cancelled',
    text: `Cancelled on ${when}. No further charges.\n\n${owe}\n\n${access} Your letters, reports and dispute history stay in your account until ${formatDate(effect.retainedUntil)}, and you can export them anytime from Settings.${appleNote}`,
  });
  return { alreadyCancelled: false, sub, effect, cancelledLabel: when };
}

export function periodLabel(start: string, end: string) {
  return `${formatDate(start)} – ${formatDate(end)}`;
}

export function dateLabelInZone(instant: Date | null, tz: string) {
  return instant ? formatDate(dateInZone(instant, tz)) : null;
}
