// Item Picker strategy engine (Screen 4) — deterministic rules, not ML.
//
// | Item situation                                         | Strategy                               | Letter  |
// | Not recognized / not mine                              | Inaccuracy dispute to bureau            | A       |
// | Wrong balance, dates, status, duplicate                | Inaccuracy dispute to bureau            | A       |
// | Collection not verified as theirs / amount unclear     | Debt validation first, then bureau      | B, then A|
// | Accurate late payments on an otherwise good account    | Goodwill request to the creditor        | C       |
// | Collection the user is willing to pay if deleted       | Pay-for-delete negotiation              | D       |
// | Bankruptcy, foreclosure, repossession                  | No letter — talk to support first       | —       |

import type { Strategy } from './deadlines.ts';

export type ItemCategory =
  | 'collection' | 'charge_off' | 'late_payment' | 'repossession' | 'foreclosure' | 'bankruptcy'
  | 'hard_inquiry' | 'personal_info_error' | 'other_negative' | 'positive_or_neutral';

export type ReviewStatus = 'unreviewed' | 'confirmed' | 'corrected' | 'marked_accurate' | 'marked_not_recognized';

export type ReasonCode =
  | 'not_mine' | 'wrong_balance' | 'wrong_dates' | 'wrong_status' | 'duplicate' | 'incomplete'
  | 'unauthorized_inquiry' | 'personal_info' | 'inaccurate' | 'failed_validation';

export interface PickerItem {
  item_category: ItemCategory;
  /** "corrected" means the user fixed how we READ the report, not that the report is wrong — what is
   *  wrong with an item comes from the reason the user picks for an inaccuracy dispute. */
  user_review_status: ReviewStatus;
  flags: string[];
}

export interface Recommendation {
  strategy: Strategy | null;
  /** When the strategy is debt validation, the bureau dispute (Template A) is the follow-up. */
  thenStrategy: Strategy | null;
  reasonCode: ReasonCode | null;
  why: string;
  routeToSupport: boolean;
}

export const COMPLEX_CATEGORIES: ItemCategory[] = ['bankruptcy', 'foreclosure', 'repossession'];

export const STRATEGY_LABELS: Record<Strategy, string> = {
  inaccuracy_dispute: 'Dispute with the bureau',
  debt_validation: 'Ask the collector to validate the debt',
  goodwill: 'Ask the creditor for a goodwill adjustment',
  pay_for_delete: 'Offer to pay in exchange for removal',
  cease_and_desist: 'Tell the collector to stop contacting you',
};

/** One-line tradeoff shown when the user overrides the recommendation. */
export const STRATEGY_TRADEOFFS: Record<Strategy, string> = {
  inaccuracy_dispute: 'Asks the bureau to investigate. Use it only when something on the item is wrong, incomplete, or not yours.',
  debt_validation: 'Asks the collector to prove the debt is yours and the amount is right. It goes to the collector, not the bureaus.',
  goodwill: 'Asks the creditor for a favor on an accurate late payment. They don’t have to say yes, and many say no.',
  pay_for_delete: 'Offers payment in exchange for removal. Get their agreement in writing before you pay anything.',
  cease_and_desist: 'Tells a collector to stop contacting you. It doesn’t erase the debt or stop it from being reported.',
};

export const REASON_LABELS: Record<ReasonCode, string> = {
  not_mine: 'It’s not mine',
  wrong_balance: 'Wrong balance',
  wrong_dates: 'Wrong dates',
  wrong_status: 'Wrong status',
  duplicate: 'It’s listed twice',
  incomplete: 'Information is incomplete',
  unauthorized_inquiry: 'I didn’t apply for this',
  personal_info: 'This information isn’t mine',
  inaccurate: 'Something else is inaccurate',
  failed_validation: 'The collector didn’t validate it',
};

/** Pre-filled suggestion for the reason sentence. The user confirms or rewrites it in their own words. */
export function reasonSuggestion(code: ReasonCode, opts: { validationMailedOn?: string } = {}): string {
  switch (code) {
    case 'not_mine':
      return 'I do not recognize this account. It is not mine, and I did not open it or authorize anyone to open it.';
    case 'wrong_balance':
      return 'The balance reported for this account is not correct.';
    case 'wrong_dates':
      return 'The dates reported for this account are not correct.';
    case 'wrong_status':
      return 'The status reported for this account is not correct.';
    case 'duplicate':
      return 'This account appears more than once on my report. It is the same debt reported twice.';
    case 'incomplete':
      return 'The information reported for this account is incomplete.';
    case 'unauthorized_inquiry':
      return 'I did not apply for credit with this company, and I did not authorize this inquiry.';
    case 'personal_info':
      return 'This personal information is not mine and does not belong in my credit file.';
    case 'failed_validation':
      return opts.validationMailedOn
        ? `I asked the collector to validate this debt on ${opts.validationMailedOn}, and it did not provide validation.`
        : 'I asked the collector to validate this debt, and it did not provide validation.';
    case 'inaccurate':
    default:
      return 'I believe the information reported for this account is inaccurate or incomplete.';
  }
}

export function recommend(item: PickerItem): Recommendation {
  const { item_category: cat, user_review_status: review } = item;

  if (COMPLEX_CATEGORIES.includes(cat)) {
    return {
      strategy: null,
      thenStrategy: null,
      reasonCode: null,
      routeToSupport: true,
      why: 'These are complex. Talk to our support team before disputing — a person can look at it with you.',
    };
  }
  if (review === 'marked_not_recognized') {
    const reasonCode = cat === 'hard_inquiry' ? 'unauthorized_inquiry' : cat === 'personal_info_error' ? 'personal_info' : 'not_mine';
    return {
      strategy: 'inaccuracy_dispute',
      thenStrategy: null,
      reasonCode,
      routeToSupport: false,
      why: 'You said you don’t recognize this. The bureau must investigate items you dispute and remove what can’t be verified.',
    };
  }
  if (cat === 'personal_info_error') {
    return {
      strategy: 'inaccuracy_dispute', thenStrategy: null, reasonCode: 'personal_info', routeToSupport: false,
      why: 'Wrong personal information — a name, address, or employer that isn’t yours — can be disputed with the bureau.',
    };
  }
  if (cat === 'hard_inquiry') {
    return {
      strategy: 'inaccuracy_dispute', thenStrategy: null, reasonCode: 'unauthorized_inquiry', routeToSupport: false,
      why: 'Only dispute an inquiry if you did not apply for credit with this company. Inquiries you authorized are accurate.',
    };
  }
  if (item.flags.includes('possible_duplicate') && review !== 'marked_accurate') {
    return {
      strategy: 'inaccuracy_dispute', thenStrategy: null, reasonCode: 'duplicate', routeToSupport: false,
      why: 'This looks like the same account listed twice. A duplicate is inaccurate and can be disputed with the bureau.',
    };
  }
  if (cat === 'collection') {
    if (review === 'marked_accurate') {
      return {
        strategy: 'pay_for_delete', thenStrategy: null, reasonCode: null, routeToSupport: false,
        why: 'You said this collection is accurate. If you’re able to pay it, you can offer payment in exchange for removal — get the agreement in writing first.',
      };
    }
    return {
      strategy: 'debt_validation', thenStrategy: 'inaccuracy_dispute', reasonCode: null, routeToSupport: false,
      why: 'Ask the collector to prove the debt is yours and the amount is right. If they can’t, dispute it with each bureau next.',
    };
  }
  if (cat === 'late_payment') {
    return {
      strategy: 'goodwill', thenStrategy: null, reasonCode: null, routeToSupport: false,
      why: 'If these late payments really happened and the account is in good standing now, a goodwill letter asks the creditor for a courtesy adjustment. If they’re wrong, choose “Dispute with the bureau” instead.',
    };
  }
  if (review === 'marked_accurate') {
    return {
      strategy: 'goodwill', thenStrategy: null, reasonCode: null, routeToSupport: false,
      why: 'You said this is accurate, so it shouldn’t be disputed as wrong. A goodwill letter asks the creditor for a courtesy adjustment instead.',
    };
  }
  return {
    strategy: 'inaccuracy_dispute', thenStrategy: null, reasonCode: 'inaccurate', routeToSupport: false,
    why: 'Dispute it with the bureau if something on it is inaccurate, incomplete, or you can’t confirm it’s yours.',
  };
}

/** Strategies the user may switch to for an item. Accurate items can never be disputed as inaccurate. */
export function allowedStrategies(item: PickerItem): Strategy[] {
  if (COMPLEX_CATEGORIES.includes(item.item_category)) return [];
  const accurate = item.user_review_status === 'marked_accurate';
  let list: Strategy[];
  switch (item.item_category) {
    case 'collection':
      list = ['debt_validation', 'inaccuracy_dispute', 'pay_for_delete', 'cease_and_desist'];
      break;
    case 'charge_off':
      list = ['inaccuracy_dispute', 'goodwill', 'pay_for_delete'];
      break;
    case 'late_payment':
      list = ['goodwill', 'inaccuracy_dispute'];
      break;
    case 'hard_inquiry':
    case 'personal_info_error':
      list = ['inaccuracy_dispute'];
      break;
    default:
      list = ['inaccuracy_dispute', 'goodwill'];
  }
  return accurate ? list.filter((s) => s !== 'inaccuracy_dispute') : list;
}

/** Bureau disputes are one letter per bureau; collector/creditor letters are one letter per account. */
export function letterCount(strategy: Strategy, bureausInGroup: number): number {
  return strategy === 'inaccuracy_dispute' ? bureausInGroup : 1;
}

/** Rule T2 grouping key: fuzzy match on creditor name + masked account number. */
export function groupKey(input: {
  creditor_name: string;
  collector_name?: string | null;
  account_number_masked?: string | null;
  item_category: ItemCategory;
  inquiry_date?: string | null;
}): string {
  const name = normalizeName(input.collector_name || input.creditor_name);
  const last4 = (input.account_number_masked ?? '').replace(/[^0-9]/g, '').slice(-4);
  if (input.item_category === 'hard_inquiry') return `inq|${name}|${input.inquiry_date ?? ''}`;
  if (input.item_category === 'personal_info_error') return `pi|${name}`;
  return `${input.item_category === 'collection' ? 'col' : 'acct'}|${name}|${last4 || 'none'}`;
}

const NAME_NOISE = /\b(INC|LLC|L L C|CORP|CORPORATION|CO|COMPANY|NA|N A|BANK|FSB|THE|OF|USA|US|SERVICES|SERVICE|SVCS|FINANCIAL|FINL|GROUP)\b/g;

export function normalizeName(name: string): string {
  return name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]+/g, ' ')
    .replace(NAME_NOISE, ' ')
    .replace(/\s+/g, '')
    .slice(0, 12);
}
