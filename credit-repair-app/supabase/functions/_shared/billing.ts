// Subscription engine: Rules S1 (3-business-day cancellation deadline), S2 (no fee before services
// are performed) and S3 (cancellation effect), plus the 90-day guarantee conditions.
//
// The engine is provider-agnostic. The `test` provider records charges itself (development, demos and
// the billing acceptance tests). The `revenuecat` provider mirrors Apple In-App Purchase events.

import { addDays, addMonths, compareDates, dateInZone, type ISODate, zonedTimeToUtc } from './dates.ts';
import { addBusinessDays } from './holidays.ts';

export const PLAN = {
  code: 'tracking_monthly',
  name: 'Tracking Plan',
  priceCents: 2499,
  currency: 'USD',
} as const;

export const GUARANTEE_DAYS = 90;
/** Read/export access kept after cancellation (S3). */
export const RETENTION_MONTHS_AFTER_CANCEL = 12;

export type SubscriptionStatus =
  | 'pending_first_service' | 'active' | 'in_3day_window' | 'cancelled' | 'expired' | 'refund_requested' | 'refunded';

export interface Subscription {
  id: string;
  status: SubscriptionStatus;
  provider: 'test' | 'revenuecat';
  price_cents: number;
  contract_signed_at: Date;
  three_day_cancel_deadline: Date;
  first_service_performed_at: Date | null;
  first_charge_at: Date | null;
  current_period_start: ISODate | null;
  current_period_end: ISODate | null;
  cancelled_at: Date | null;
}

export interface Charge {
  id: string;
  amount_cents: number;
  charged_at: Date;
  period_start: ISODate;
  period_end: ISODate;
  status: 'succeeded' | 'refunded' | 'failed';
}

/**
 * Rule S1. CROA lets the consumer cancel until midnight of the third business day after signing.
 * Business days exclude Sundays and federal holidays. The deadline is the last instant of that day in
 * the user's own timezone.
 */
export function threeDayCancelDeadline(signedAt: Date, timeZone: string): { deadline: Date; date: ISODate } {
  const signedDate = dateInZone(signedAt, timeZone);
  const date = addBusinessDays(signedDate, 3);
  return { deadline: zonedTimeToUtc(date, timeZone, 23, 59, 59, 999), date };
}

export function isWithinCancelWindow(sub: Pick<Subscription, 'three_day_cancel_deadline'>, at: Date): boolean {
  return at.getTime() <= sub.three_day_cancel_deadline.getTime();
}

export interface PlannedCharge {
  index: number;
  chargedAt: Date;
  periodStart: ISODate;
  periodEnd: ISODate;
  idempotencyKey: string;
}

/**
 * Test-provider charge schedule (Rule S2 + billing in arrears):
 *   charge #0 — once the first service is performed (first report analysis + first letter generated);
 *   charge #k — on the k-th monthly anniversary of the first charge date.
 * Returns every charge that is due by `now` and has not been recorded yet. Nothing is ever due while
 * first_service_performed_at is null, or after cancellation.
 */
export function dueCharges(sub: Subscription, existing: Charge[], now: Date, timeZone: string): PlannedCharge[] {
  if (!sub.first_service_performed_at || sub.cancelled_at) return [];
  if (['cancelled', 'expired', 'refunded', 'refund_requested'].includes(sub.status)) return [];
  if (now.getTime() < sub.first_service_performed_at.getTime()) return [];

  const anchorInstant = sub.first_charge_at ?? sub.first_service_performed_at;
  const anchor = dateInZone(anchorInstant, timeZone);
  const today = dateInZone(now, timeZone);
  const planned: PlannedCharge[] = [];
  for (let k = existing.length; ; k += 1) {
    const periodStart = addMonths(anchor, k);
    if (compareDates(periodStart, today) > 0) break;
    planned.push({
      index: k,
      chargedAt: k === 0 ? new Date(Math.max(now.getTime(), anchorInstant.getTime())) : now,
      periodStart,
      periodEnd: addMonths(anchor, k + 1),
      idempotencyKey: `${sub.id}:${k}`,
    });
    if (planned.length > 24) break; // safety valve
  }
  return planned;
}

export interface CancellationEffect {
  withinWindow: boolean;
  refundChargeIds: string[];
  /** Tracking access continues to this date when a period was paid for (and not refunded). */
  accessUntil: ISODate | null;
  /** Read/export access to reports, letters and history lasts until this date. */
  retainedUntil: ISODate;
}

/** Rule S3 (and S1's refund requirement). */
export function cancellationEffect(sub: Subscription, charges: Charge[], cancelledAt: Date, timeZone: string): CancellationEffect {
  const withinWindow = isWithinCancelWindow(sub, cancelledAt);
  const succeeded = charges.filter((c) => c.status === 'succeeded');
  const refundChargeIds = withinWindow ? succeeded.map((c) => c.id) : [];
  const today = dateInZone(cancelledAt, timeZone);
  let accessUntil: ISODate | null = null;
  if (!withinWindow) {
    const paidThrough = succeeded
      .map((c) => c.period_end)
      .sort()
      .at(-1);
    if (paidThrough && compareDates(paidThrough, today) > 0) accessUntil = paidThrough;
  }
  return {
    withinWindow,
    refundChargeIds,
    accessUntil,
    retainedUntil: addMonths(today, RETENTION_MONTHS_AFTER_CANCEL),
  };
}

export interface Entitlements {
  /** Upload reports, analyze, draft new letters. */
  canCreate: boolean;
  /** Record outcomes, mark mailed, add notes. */
  canTrack: boolean;
  /** Reports, letters and history can always be read and exported while retained. */
  canExport: boolean;
  reason: 'active' | 'onboarding' | 'paid_period' | 'cancelled' | 'deleted';
  accessUntil: ISODate | null;
}

export function entitlements(input: {
  accountStatus: 'onboarding' | 'active' | 'cancelled' | 'deleted';
  sub: Subscription | null;
  charges: Charge[];
  today: ISODate;
}): Entitlements {
  const { sub } = input;
  if (input.accountStatus === 'deleted') {
    return { canCreate: false, canTrack: false, canExport: false, reason: 'deleted', accessUntil: null };
  }
  if (!sub) return { canCreate: false, canTrack: false, canExport: true, reason: 'onboarding', accessUntil: null };
  if (!sub.cancelled_at && ['pending_first_service', 'active', 'in_3day_window'].includes(sub.status)) {
    return { canCreate: true, canTrack: true, canExport: true, reason: 'active', accessUntil: null };
  }
  const paidThrough = input.charges
    .filter((c) => c.status === 'succeeded')
    .map((c) => c.period_end)
    .sort()
    .at(-1);
  if (sub.status === 'cancelled' && paidThrough && compareDates(paidThrough, input.today) > 0) {
    return { canCreate: true, canTrack: true, canExport: true, reason: 'paid_period', accessUntil: paidThrough };
  }
  return { canCreate: false, canTrack: false, canExport: true, reason: 'cancelled', accessUntil: null };
}

export interface GuaranteeCheck {
  eligible: boolean;
  windowEnds: ISODate | null;
  missing: string[];
}

/**
 * 90-day guarantee (05-PRICING.md): within 90 days of the first charge, after uploading at least one
 * report, generating at least one letter and mailing at least one dispute.
 */
export function guaranteeCheck(input: {
  sub: Subscription | null;
  hasReport: boolean;
  hasLetter: boolean;
  hasMailedDispute: boolean;
  now: Date;
  timeZone: string;
  alreadyClaimed: boolean;
}): GuaranteeCheck {
  const missing: string[] = [];
  const first = input.sub?.first_charge_at ?? null;
  const windowEnds = first ? addDays(dateInZone(first, input.timeZone), GUARANTEE_DAYS) : null;
  if (!first) missing.push('You haven’t been charged yet, so there is nothing to refund.');
  if (windowEnds && compareDates(dateInZone(input.now, input.timeZone), windowEnds) > 0) {
    missing.push('It has been more than 90 days since your first charge.');
  }
  if (!input.hasReport) missing.push('Upload at least one credit report.');
  if (!input.hasLetter) missing.push('Generate at least one letter.');
  if (!input.hasMailedDispute) missing.push('Mail at least one dispute and mark it as mailed.');
  if (input.alreadyClaimed) missing.push('A guarantee claim is already on file for this plan.');
  return { eligible: missing.length === 0, windowEnds, missing };
}

export function formatMoney(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${Math.floor(abs / 100).toLocaleString('en-US')}.${String(abs % 100).padStart(2, '0')}`;
}
