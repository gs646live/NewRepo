// Rule R1 (FCRA deadline), Rule R2 (round-2 trigger), outcome effects (O1/O2) and the countdown
// states shown in the Dispute Tracker.

import { addDays, compareDates, daysBetween, type ISODate } from './dates.ts';

export const FCRA_INVESTIGATION_DAYS = 30;
export const DEFAULT_DELIVERY_ALLOWANCE_DAYS = 5;
export const GRACE_DAYS = 5;
export const APPROACHING_DAYS = 7;
/** Collector/creditor letters have no statutory clock; we only check in after this many days. */
export const NON_BUREAU_CHECKIN_DAYS = 35;
/** "A person on our team can look at this with you" nudge from this round on. */
export const SUPPORT_NUDGE_ROUND = 3;

export type Strategy = 'inaccuracy_dispute' | 'debt_validation' | 'goodwill' | 'pay_for_delete' | 'cease_and_desist';
export type RecipientType = 'bureau' | 'collector' | 'creditor';
export type DisputeStatus =
  | 'draft' | 'ready_to_mail' | 'mailed' | 'awaiting_response' | 'outcome_recorded' | 'round2_available'
  | 'closed_removed' | 'closed_verified' | 'closed_no_response';
export type OutcomeType =
  | 'removed' | 'verified' | 'changed_partial' | 'no_response' | 'validation_received'
  | 'validation_not_received' | 'goodwill_granted' | 'goodwill_declined' | 'pay_for_delete_agreed'
  | 'pay_for_delete_declined';

export interface BureauDeadlines {
  receivedEstimate: ISODate;
  responseDue: ISODate;
  graceEnd: ISODate;
  basis: 'estimate' | 'delivery';
}

/**
 * Rule R1.
 *   received_estimate = mailed_date + delivery_allowance_days (default 5 calendar days)
 *   response_due_date = received_estimate + 30 calendar days
 *   grace_end_date    = response_due_date + 5 calendar days
 * When the user enters the actual Certified Mail delivery date, the 30 days run from that date.
 */
export function computeBureauDeadlines(input: {
  mailedDate: ISODate;
  deliveryAllowanceDays?: number;
  deliveredDate?: ISODate | null;
}): BureauDeadlines {
  const allowance = input.deliveryAllowanceDays ?? DEFAULT_DELIVERY_ALLOWANCE_DAYS;
  const estimate = addDays(input.mailedDate, allowance);
  const received = input.deliveredDate ?? estimate;
  const responseDue = addDays(received, FCRA_INVESTIGATION_DAYS);
  return {
    receivedEstimate: estimate,
    responseDue,
    graceEnd: addDays(responseDue, GRACE_DAYS),
    basis: input.deliveredDate ? 'delivery' : 'estimate',
  };
}

export type CountdownState = 'comfortable' | 'approaching' | 'due_today' | 'passed';

export interface Countdown {
  daysLeft: number;
  state: CountdownState;
  /** Share of the mailed → due window that has elapsed, 0…1. The ring fills as time passes. */
  progress: number;
}

export function countdown(today: ISODate, mailedDate: ISODate, responseDue: ISODate): Countdown {
  const daysLeft = daysBetween(today, responseDue);
  const total = Math.max(1, daysBetween(mailedDate, responseDue));
  const elapsed = daysBetween(mailedDate, today);
  const progress = Math.min(1, Math.max(0, elapsed / total));
  let state: CountdownState;
  if (daysLeft < 0) state = 'passed';
  else if (daysLeft === 0) state = 'due_today';
  else if (daysLeft <= APPROACHING_DAYS) state = 'approaching';
  else state = 'comfortable';
  return { daysLeft, state, progress: daysLeft <= 0 ? 1 : progress };
}

/** Which outcomes the user can record for each strategy. Cease-and-desist letters have none. */
export const OUTCOMES_BY_STRATEGY: Record<Strategy, OutcomeType[]> = {
  inaccuracy_dispute: ['removed', 'verified', 'changed_partial', 'no_response'],
  debt_validation: ['validation_received', 'validation_not_received', 'removed'],
  goodwill: ['goodwill_granted', 'goodwill_declined', 'no_response'],
  pay_for_delete: ['pay_for_delete_agreed', 'pay_for_delete_declined', 'removed', 'no_response'],
  cease_and_desist: [],
};

export function recipientTypeFor(strategy: Strategy): RecipientType {
  if (strategy === 'inaccuracy_dispute') return 'bureau';
  if (strategy === 'goodwill') return 'creditor';
  return 'collector';
}

/**
 * Rules O1/O2 + R2: the dispute status that follows a recorded outcome.
 */
export function statusAfterOutcome(strategy: Strategy, outcome: OutcomeType): DisputeStatus {
  switch (outcome) {
    case 'removed':
    case 'goodwill_granted':
      return 'closed_removed';
    case 'verified':
    case 'changed_partial':
      return 'round2_available';
    case 'no_response':
      return strategy === 'inaccuracy_dispute' ? 'round2_available' : 'closed_no_response';
    case 'goodwill_declined':
    case 'pay_for_delete_declined':
      return 'closed_verified';
    case 'validation_received':
    case 'validation_not_received':
    case 'pay_for_delete_agreed':
      return 'outcome_recorded';
  }
}

export interface OutcomeCheck {
  allowed: boolean;
  message?: string;
}

/** Validates an outcome before it is recorded. "No response" opens only after the grace period. */
export function canRecordOutcome(input: {
  strategy: Strategy;
  status: DisputeStatus;
  outcome: OutcomeType;
  today: ISODate;
  mailedDate: ISODate | null;
  graceEnd: ISODate | null;
  outcomeDate: ISODate;
}): OutcomeCheck {
  if (!OUTCOMES_BY_STRATEGY[input.strategy].includes(input.outcome)) {
    return { allowed: false, message: 'That result does not apply to this kind of letter.' };
  }
  if (!input.mailedDate || !['mailed', 'awaiting_response', 'outcome_recorded'].includes(input.status)) {
    return { allowed: false, message: 'Mark the letter as mailed before recording what happened.' };
  }
  if (compareDates(input.outcomeDate, input.mailedDate) < 0) {
    return { allowed: false, message: 'The response date can’t be before the date you mailed your letter.' };
  }
  if (compareDates(input.outcomeDate, input.today) > 0) {
    return { allowed: false, message: 'The response date can’t be in the future.' };
  }
  if (input.outcome === 'no_response' && input.strategy === 'inaccuracy_dispute') {
    if (!input.graceEnd || compareDates(input.today, input.graceEnd) <= 0) {
      return {
        allowed: false,
        message: 'You can record “No response” once the deadline and a 5-day mail grace period have passed.',
      };
    }
  }
  return { allowed: true };
}

/**
 * Rule R2. A round-2 letter becomes available for a bureau dispute when the current round's outcome
 * is verified / changed_partial / no_response, or when the grace period has passed with no outcome
 * (the user is asked to confirm "I haven't received anything" first).
 */
export function round2Availability(input: {
  strategy: Strategy;
  status: DisputeStatus;
  currentRoundOutcome: OutcomeType | null;
  today: ISODate;
  graceEnd: ISODate | null;
}): { available: boolean; needsNoResponseConfirmation: boolean } {
  if (input.strategy !== 'inaccuracy_dispute') return { available: false, needsNoResponseConfirmation: false };
  if (input.currentRoundOutcome && ['verified', 'changed_partial', 'no_response'].includes(input.currentRoundOutcome)) {
    return { available: true, needsNoResponseConfirmation: false };
  }
  if (!input.currentRoundOutcome && input.graceEnd && input.status === 'awaiting_response'
      && compareDates(input.today, input.graceEnd) > 0) {
    return { available: true, needsNoResponseConfirmation: true };
  }
  return { available: false, needsNoResponseConfirmation: false };
}
