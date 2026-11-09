export interface Me {
  user: {
    id: string;
    email: string;
    auth_provider: 'apple' | 'email';
    timezone: string;
    account_status: string;
    marketing_opt_in: boolean;
    notify_push: boolean;
    notify_email: boolean;
    ssn_prompt_dismissed: boolean;
  };
  profile: {
    first_name: string | null;
    middle_name: string | null;
    last_name: string | null;
    suffix: string | null;
    full_name: string;
    date_of_birth: string | null;
    ssn_last4_set: boolean;
    address_line1: string | null;
    address_line2: string | null;
    city: string | null;
    state: string | null;
    zip: string | null;
    phone: string | null;
  };
  onboarding: {
    next_step: 'eligibility' | 'account' | 'disclosure' | 'contract' | 'cancellation_notice' | 'plan' | 'done';
    eligibility: { state?: string } | null;
    blocked_state: boolean;
    legal_versions: Record<string, string>;
  };
  entitlements: { can_create: boolean; can_track: boolean; can_export: boolean; reason: string; access_until: string | null };
  subscription: {
    status: string;
    provider: 'test' | 'revenuecat';
    cancelled: boolean;
    in_3day_window: boolean;
    three_day_deadline_label: string;
    first_service_performed: boolean;
    first_charge_at: string | null;
    purchase_required: boolean;
  } | null;
  counts: Record<string, number>;
  next_actions: Array<{ kind: string; title: string; body: string; route: string }>;
}

export interface MissingField {
  field: string;
  prompt: string;
  action: 'profile' | 'recipient_address' | 'letter_options' | 'item_details';
}

export interface TimelineStep {
  key: string;
  label: string;
  date: string | null;
  detail: string | null;
  state: 'done' | 'current' | 'upcoming';
}

export interface Ring {
  daysLeft: number;
  state: 'comfortable' | 'approaching' | 'due_today' | 'passed';
  progress: number;
  bureau: string;
  due_label: string;
  headline: string;
  caption: string;
  a11y: string;
  basis: string;
}

export interface DisputeView {
  id: string;
  item: string;
  item_label: string;
  bureau: string;
  recipient: string;
  recipient_type: 'bureau' | 'collector' | 'creditor';
  strategy: string;
  strategy_label: string;
  status: string;
  status_line: string;
  round: number;
  mailed_date: string | null;
  response_due_date: string | null;
  tracking_number: string | null;
  ring: Ring | null;
  timeline: Array<{ round: number; letter_id: string; mailed: boolean; steps: TimelineStep[] }>;
  outcomes_allowed: Array<{ type: string; label: string; enabled: boolean }>;
  actions: {
    record_outcome: boolean;
    draft_round2: boolean;
    confirm_no_response: boolean;
    open_round2_letter: string | null;
    add_tracking: boolean;
    follow_up_bureaus: boolean;
    close: boolean;
    support_nudge: boolean;
    mark_mailed_letter: string | null;
  };
  last_outcome: string | null;
  history?: Array<{ id: number; round: number; type: string; date: string | null; text: string }>;
  outcomes?: Array<{ id: string; round: number; type: string; label: string; date: string; note: string | null; has_document: boolean }>;
}
