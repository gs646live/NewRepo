-- Credit Repair App — core schema (Phase 1).
--
-- Mirrors 02-DATA-MODEL.md. Conventions:
--   * Every table lives in the private `app` schema. It is NOT exposed through the Supabase Data API
--     (PostgREST): the mobile app never reads tables directly. All access goes through the `api` Edge
--     Function, which enforces the product rules and decrypts PII server-side.
--   * Columns ending in `_enc` hold field-level encrypted PII (AES-256-GCM, key held only by the Edge
--     Functions). They are the 🔒 fields of the data model.
--   * All timestamps are UTC (`timestamptz`). Money is integer cents.
--   * Soft delete (`deleted_at`) on users, reports, disputes, letters.
--
-- Additions to the data model (documented in README → "Data model additions"):
--   tradelines.field_confidence / flags / group_key / creditor_address_enc / personal_value_enc,
--   disputes.reason_code /
--   template_options / received_estimate_date / delivered_date / original_response_due_date /
--   recipient_address_enc, letters.version / superseded_at, subscriptions.provider / next_charge_at,
--   and the supporting tables charges, dispute_events, legal_acceptances, support_*, notifications,
--   email_outbox, audit_log, staff.

create schema if not exists app;
revoke all on schema app from public;
revoke all on schema app from anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------------
create or replace function app.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------------------------
-- Entity 1 — User
-- id equals auth.users.id. There is deliberately no foreign key to auth.users: the CROA record
-- retention rule keeps acknowledgements, contracts and letters for 2 years after the relationship
-- ends, even after the login itself is deleted.
-- ---------------------------------------------------------------------------------------------
create table app.users (
  id                          uuid primary key,
  email                       text not null,
  auth_provider               text not null default 'email' check (auth_provider in ('apple', 'email')),
  legal_first_name_enc        text,
  legal_middle_name_enc       text,
  legal_last_name_enc         text,
  suffix                      text,
  date_of_birth_enc           text,
  ssn_last4_enc               text,
  ssn_prompt_dismissed        boolean not null default false,
  mailing_address_line1_enc   text,
  mailing_address_line2_enc   text,
  mailing_city_enc            text,
  mailing_state               char(2),
  mailing_zip_enc             text,
  phone_enc                   text,
  timezone                    text not null default 'America/New_York',
  eligibility                 jsonb,
  esign_consent_at            timestamptz,
  esign_consent_version       text,
  disclosure_version          text,
  disclosure_acknowledged_at  timestamptz,
  contract_version            text,
  contract_signed_at          timestamptz,
  contract_signature_name_enc text,
  cancel_notice_seen_at       timestamptz,
  account_status              text not null default 'onboarding'
                                check (account_status in ('onboarding', 'active', 'cancelled', 'deleted')),
  marketing_opt_in            boolean not null default false,
  notify_push                 boolean not null default true,
  notify_email                boolean not null default true,
  push_token                  text,
  deletion_requested_at       timestamptz,
  parsed_data_purged_at       timestamptz,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  deleted_at                  timestamptz,
  -- CROA order, enforced in the database as well as in code: Disclosure → Contract.
  constraint users_contract_after_disclosure check (
    contract_signed_at is null
    or (disclosure_acknowledged_at is not null and contract_signed_at >= disclosure_acknowledged_at)
  )
);
create unique index users_email_active_key on app.users (lower(email)) where deleted_at is null;
create trigger users_touch before update on app.users
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Entity 2 — Report
-- ---------------------------------------------------------------------------------------------
create table app.reports (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references app.users (id),
  bureau                text not null check (bureau in ('equifax', 'experian', 'transunion', 'unknown_detected')),
  bureau_slot           text check (bureau_slot in ('equifax', 'experian', 'transunion', 'unknown')),
  source_type           text not null check (source_type in ('pdf_upload', 'photo_scan')),
  file_ref_enc          text,
  file_sha256           text not null,
  file_page_count       integer,
  file_size_bytes       integer,
  report_date           date,
  pulled_at             timestamptz not null default now(),
  parser_status         text not null default 'queued'
                          check (parser_status in ('queued', 'parsing', 'parsed', 'needs_review', 'failed')),
  parser_error          text,
  parser_version        text,
  parser_confidence     numeric(3, 2) check (parser_confidence between 0 and 1),
  score_on_report       integer,
  score_source_note     text,
  supersedes_report_id  uuid references app.reports (id),
  raw_file_deleted_at   timestamptz,
  diff_cache            jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  deleted_at            timestamptz
);
create index reports_user_bureau_idx on app.reports (user_id, bureau, report_date desc);
create index reports_user_sha_idx on app.reports (user_id, file_sha256);
create trigger reports_touch before update on app.reports
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Entity 3 — Tradeline / NegativeItem
-- ---------------------------------------------------------------------------------------------
create table app.tradelines (
  id                        uuid primary key default gen_random_uuid(),
  report_id                 uuid not null references app.reports (id),
  user_id                   uuid not null references app.users (id),
  bureau                    text not null check (bureau in ('equifax', 'experian', 'transunion')),
  creditor_name             text not null,
  collector_name            text,
  account_number_masked     text,
  account_type              text not null default 'other' check (account_type in (
                              'collection', 'credit_card', 'auto_loan', 'mortgage', 'student_loan',
                              'personal_loan', 'medical', 'utility', 'other')),
  item_category             text not null check (item_category in (
                              'collection', 'charge_off', 'late_payment', 'repossession', 'foreclosure',
                              'bankruptcy', 'hard_inquiry', 'personal_info_error', 'other_negative',
                              'positive_or_neutral')),
  is_negative               boolean not null default false,
  status_text               text,
  balance_cents             bigint,
  original_amount_cents     bigint,
  date_opened               date,
  date_of_first_delinquency date,
  last_reported_date        date,
  late_payment_history      jsonb,
  inquiry_date              date,
  creditor_address_enc      text,
  personal_value_enc        text,
  parser_confidence         numeric(3, 2) not null default 1 check (parser_confidence between 0 and 1),
  field_confidence          jsonb not null default '{}'::jsonb,
  flags                     text[] not null default '{}',
  group_key                 text,
  user_review_status        text not null default 'unreviewed' check (user_review_status in (
                              'unreviewed', 'confirmed', 'corrected', 'marked_accurate', 'marked_not_recognized')),
  user_corrected_fields     jsonb,
  dispute_reason_user_text  text,
  -- Rule T3: complex items never get an automatic letter; the Item Picker routes them to Support.
  requires_support_review   boolean generated always as
                              (item_category in ('bankruptcy', 'foreclosure', 'repossession')) stored,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now()
);
create index tradelines_report_idx on app.tradelines (report_id);
create index tradelines_user_negative_idx on app.tradelines (user_id, is_negative);
create trigger tradelines_touch before update on app.tradelines
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Entity 4 — Dispute (one tradeline × one recipient; rounds live on the same dispute)
-- ---------------------------------------------------------------------------------------------
create table app.disputes (
  id                          uuid primary key default gen_random_uuid(),
  user_id                     uuid not null references app.users (id),
  tradeline_id                uuid not null references app.tradelines (id),
  recipient_type              text not null check (recipient_type in ('bureau', 'collector', 'creditor')),
  recipient_name              text not null,
  recipient_address_id        text,
  recipient_address_enc       text,
  strategy                    text not null check (strategy in (
                                'inaccuracy_dispute', 'debt_validation', 'goodwill', 'pay_for_delete',
                                'cease_and_desist')),
  reason_code                 text,
  template_options            jsonb not null default '{}'::jsonb,
  status                      text not null default 'draft' check (status in (
                                'draft', 'ready_to_mail', 'mailed', 'awaiting_response', 'outcome_recorded',
                                'round2_available', 'closed_removed', 'closed_verified', 'closed_no_response')),
  current_round               integer not null default 1 check (current_round >= 1),
  mailed_date                 date,
  delivery_allowance_days     integer not null default 5 check (delivery_allowance_days between 0 and 30),
  received_estimate_date      date,
  delivered_date              date,
  response_due_date           date,
  original_response_due_date  date,
  grace_end_date              date,
  mail_method                 text check (mail_method in (
                                'certified_return_receipt', 'certified', 'first_class', 'other')),
  mail_tracking_number        text,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  deleted_at                  timestamptz,
  constraint disputes_bureau_address check (recipient_type <> 'bureau' or recipient_address_id is not null)
);
create index disputes_user_status_idx on app.disputes (user_id, status);
create index disputes_tradeline_idx on app.disputes (tradeline_id);
create trigger disputes_touch before update on app.disputes
  for each row execute function app.touch_updated_at();

-- ---------------------------------------------------------------------------------------------
-- Entity 5 — Letter (versioned; frozen at generation, locked once mailed — rule L1)
-- ---------------------------------------------------------------------------------------------
create table app.letters (
  id                   uuid primary key default gen_random_uuid(),
  dispute_id           uuid not null references app.disputes (id),
  user_id              uuid not null references app.users (id),
  round_number         integer not null check (round_number >= 1),
  version              integer not null default 1 check (version >= 1),
  superseded_at        timestamptz,
  template_type        text not null check (template_type in (
                         'fcra_dispute_bureau', 'debt_validation_collector', 'goodwill_creditor',
                         'pay_for_delete', 'round2_followup', 'cease_and_desist')),
  template_version     text not null,
  rendered_body_enc    text not null,
  merge_snapshot_enc   text not null,
  user_edited_reason   boolean not null default false,
  pdf_ref_enc          text,
  generated_at         timestamptz not null default now(),
  exported_at          timestamptz,
  mailed_confirmed_at  timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  deleted_at           timestamptz,
  -- "Mark as mailed" unlocks only after the letter has been exported (downloaded/printed/shared).
  constraint letters_mailed_after_export check (mailed_confirmed_at is null or exported_at is not null)
);
create unique index letters_current_per_round on app.letters (dispute_id, round_number)
  where superseded_at is null and deleted_at is null;
create index letters_user_idx on app.letters (user_id, generated_at);

create or replace function app.letters_enforce_l1() returns trigger
language plpgsql as $$
begin
  if current_setting('app.purge', true) = 'on' then
    return new;
  end if;
  if new.rendered_body_enc is distinct from old.rendered_body_enc
     or new.merge_snapshot_enc is distinct from old.merge_snapshot_enc
     or new.template_type is distinct from old.template_type
     or new.template_version is distinct from old.template_version
     or new.round_number is distinct from old.round_number
     or new.dispute_id is distinct from old.dispute_id
     or new.generated_at is distinct from old.generated_at then
    raise exception 'Rule L1: letter % is immutable after generation; create a new version instead', old.id
      using errcode = 'check_violation';
  end if;
  if old.mailed_confirmed_at is not null
     and (new.mailed_confirmed_at is distinct from old.mailed_confirmed_at
          or new.superseded_at is distinct from old.superseded_at
          or new.deleted_at is distinct from old.deleted_at) then
    raise exception 'Rule L1: letter % was mailed and is locked as the proof-of-work record', old.id
      using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger letters_l1 before update on app.letters
  for each row execute function app.letters_enforce_l1();

-- ---------------------------------------------------------------------------------------------
-- Entity 6 — Outcome (user-reported; "You recorded…" — rule O3)
-- ---------------------------------------------------------------------------------------------
create table app.outcomes (
  id                          uuid primary key default gen_random_uuid(),
  dispute_id                  uuid not null references app.disputes (id),
  letter_id                   uuid not null references app.letters (id),
  round_number                integer not null,
  outcome_type                text not null check (outcome_type in (
                                'removed', 'verified', 'changed_partial', 'no_response', 'validation_received',
                                'validation_not_received', 'goodwill_granted', 'goodwill_declined',
                                'pay_for_delete_agreed', 'pay_for_delete_declined')),
  outcome_date                date not null,
  recorded_at                 timestamptz not null default now(),
  response_document_ref_enc   text,
  user_note                   text,
  verified_by_diff            boolean not null default false,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now()
);
create index outcomes_dispute_idx on app.outcomes (dispute_id, round_number);
create trigger outcomes_touch before update on app.outcomes
  for each row execute function app.touch_updated_at();

-- Proof-of-work timeline: append-only log of everything that happened on a dispute.
create table app.dispute_events (
  id            bigint generated always as identity primary key,
  dispute_id    uuid not null references app.disputes (id),
  user_id       uuid not null references app.users (id),
  round_number  integer not null,
  event_type    text not null,
  event_date    date,
  occurred_at   timestamptz not null default now(),
  data          jsonb not null default '{}'::jsonb
);
create index dispute_events_dispute_idx on app.dispute_events (dispute_id, id);

create or replace function app.append_only() returns trigger
language plpgsql as $$
begin
  if current_setting('app.purge', true) = 'on' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  raise exception '% is append-only', tg_table_name using errcode = 'check_violation';
end $$;
create trigger dispute_events_append_only before update or delete on app.dispute_events
  for each row execute function app.append_only();

-- ---------------------------------------------------------------------------------------------
-- Entity 7 — Subscription (mirrors the billing provider; the backend decides "service performed")
-- ---------------------------------------------------------------------------------------------
create table app.subscriptions (
  id                             uuid primary key default gen_random_uuid(),
  user_id                        uuid not null references app.users (id),
  plan                           text not null default 'tracking_monthly'
                                   check (plan in ('tracking_monthly', 'monitoring_premium')),
  price_cents                    integer not null check (price_cents > 0),
  currency                       char(3) not null default 'USD',
  provider                       text not null check (provider in ('test', 'revenuecat')),
  status                         text not null default 'pending_first_service' check (status in (
                                   'pending_first_service', 'active', 'in_3day_window', 'cancelled', 'expired',
                                   'refund_requested', 'refunded')),
  contract_version               text not null,
  contract_signed_at             timestamptz not null,
  three_day_cancel_deadline      timestamptz not null,
  first_service_performed_at     timestamptz,
  first_charge_at                timestamptz,
  apple_original_transaction_id  text,
  apple_latest_receipt_ref       text,
  provider_customer_id           text,
  current_period_start           date,
  current_period_end             date,
  next_charge_at                 timestamptz,
  cancelled_at                   timestamptz,
  cancel_reason                  text,
  guarantee_claim_at             timestamptz,
  guarantee_claim_note           text,
  guarantee_outcome              text check (guarantee_outcome in ('approved_refund', 'denied_with_explanation')),
  guarantee_outcome_note         text,
  is_current                     boolean not null default true,
  created_at                     timestamptz not null default now(),
  updated_at                     timestamptz not null default now(),
  -- Rule S2 — no fee before services are performed.
  constraint subscriptions_s2_no_fee_before_service check (
    first_charge_at is null
    or (first_service_performed_at is not null and first_charge_at >= first_service_performed_at)
  ),
  constraint subscriptions_s1_deadline_after_signing check (three_day_cancel_deadline > contract_signed_at)
);
create unique index subscriptions_one_current on app.subscriptions (user_id) where is_current;
create trigger subscriptions_touch before update on app.subscriptions
  for each row execute function app.touch_updated_at();

-- Charge history (mirrors App Store transactions, or test-mode charges).
create table app.charges (
  id               uuid primary key default gen_random_uuid(),
  subscription_id  uuid not null references app.subscriptions (id),
  user_id          uuid not null references app.users (id),
  amount_cents     integer not null check (amount_cents >= 0),
  currency         char(3) not null default 'USD',
  charged_at       timestamptz not null,
  period_start     date not null,
  period_end       date not null,
  status           text not null default 'succeeded' check (status in ('succeeded', 'refunded', 'failed')),
  refunded_at      timestamptz,
  refund_reason    text,
  provider_ref     text,
  idempotency_key  text unique,
  created_at       timestamptz not null default now()
);
create index charges_subscription_idx on app.charges (subscription_id, charged_at);

-- Rule S2 again, at the charge level: a charge can never predate the first performed service.
create or replace function app.charges_enforce_s2() returns trigger
language plpgsql as $$
declare
  service_at timestamptz;
begin
  select first_service_performed_at into service_at from app.subscriptions where id = new.subscription_id;
  if service_at is null or new.charged_at < service_at then
    raise exception 'Rule S2: no charge may be recorded before the first service is performed'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger charges_s2 before insert on app.charges
  for each row execute function app.charges_enforce_s2();

-- ---------------------------------------------------------------------------------------------
-- Legal records (CROA §1679c disclosure acknowledgement, §1679d contract, E-SIGN consent).
-- Retained for the life of the account + 2 years.
-- ---------------------------------------------------------------------------------------------
create table app.legal_acceptances (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references app.users (id),
  doc_type             text not null check (doc_type in ('esign_consent', 'disclosure', 'contract')),
  doc_version          text not null,
  doc_sha256           text not null,
  accepted_at          timestamptz not null default now(),
  signature_name_enc   text,
  ip_address           text,
  user_agent           text,
  signed_pdf_ref_enc   text,
  signed_pdf_sha256    text
);
create index legal_acceptances_user_idx on app.legal_acceptances (user_id, doc_type, accepted_at desc);
create trigger legal_acceptances_append_only before update or delete on app.legal_acceptances
  for each row execute function app.append_only();

-- ---------------------------------------------------------------------------------------------
-- Support (Screen 9): a real person, in-app.
-- ---------------------------------------------------------------------------------------------
create table app.staff (
  user_id       uuid primary key,
  email         text not null,
  display_name  text not null,
  role          text not null default 'support' check (role in ('support', 'admin')),
  created_at    timestamptz not null default now()
);

create table app.support_threads (
  id                       uuid primary key default gen_random_uuid(),
  user_id                  uuid not null references app.users (id),
  subject                  text not null,
  topic                    text not null default 'general' check (topic in (
                             'general', 'dispute', 'billing', 'cancellation', 'identity_theft', 'court_notice',
                             'complex_item', 'parsing', 'guarantee')),
  dispute_id               uuid references app.disputes (id),
  letter_id                uuid references app.letters (id),
  report_id                uuid references app.reports (id),
  tradeline_id             uuid references app.tradelines (id),
  status                   text not null default 'open' check (status in ('open', 'answered', 'closed')),
  channel                  text not null default 'in_app' check (channel = 'in_app'),
  first_human_response_at  timestamptz,
  is_complaint             boolean not null default false,
  last_message_at          timestamptz not null default now(),
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now()
);
create index support_threads_user_idx on app.support_threads (user_id, last_message_at desc);
create index support_threads_open_idx on app.support_threads (status, last_message_at);
create trigger support_threads_touch before update on app.support_threads
  for each row execute function app.touch_updated_at();

create table app.support_messages (
  id           uuid primary key default gen_random_uuid(),
  thread_id    uuid not null references app.support_threads (id) on delete cascade,
  author_type  text not null check (author_type in ('user', 'staff', 'system')),
  author_name  text,
  body_enc     text not null,
  created_at   timestamptz not null default now(),
  read_at      timestamptz
);
create index support_messages_thread_idx on app.support_messages (thread_id, created_at);

-- ---------------------------------------------------------------------------------------------
-- Reminders, in-app notifications, transactional email outbox, audit log.
-- ---------------------------------------------------------------------------------------------
create table app.notifications (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references app.users (id),
  dispute_id    uuid references app.disputes (id),
  kind          text not null,
  dedupe_key    text not null unique,
  title         text not null,
  body          text not null,
  created_at    timestamptz not null default now(),
  read_at       timestamptz,
  push_status   text,
  email_status  text
);
create index notifications_user_idx on app.notifications (user_id, created_at desc);

create table app.email_outbox (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid references app.users (id),
  to_email_enc         text not null,
  kind                 text not null,
  subject              text not null,
  body_text_enc        text not null,
  attachments          jsonb not null default '[]'::jsonb,
  status               text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'logged')),
  provider_message_id  text,
  attempts             integer not null default 0,
  last_error           text,
  created_at           timestamptz not null default now(),
  sent_at              timestamptz
);
create index email_outbox_status_idx on app.email_outbox (status, created_at);

create table app.audit_log (
  id          bigint generated always as identity primary key,
  actor_type  text not null check (actor_type in ('user', 'staff', 'system')),
  actor_id    uuid,
  user_id     uuid,
  action      text not null,
  entity      text,
  entity_id   text,
  at          timestamptz not null default now(),
  meta        jsonb not null default '{}'::jsonb
);
create index audit_log_user_idx on app.audit_log (user_id, at desc);

-- ---------------------------------------------------------------------------------------------
-- Lock everything down. RLS is enabled with no policies, so even if the schema were ever exposed
-- through the Data API, anon/authenticated roles would see nothing. Only the Edge Functions'
-- direct database connection reads and writes these tables.
-- ---------------------------------------------------------------------------------------------
do $$
declare
  t record;
begin
  for t in select tablename from pg_tables where schemaname = 'app' loop
    execute format('alter table app.%I enable row level security', t.tablename);
    execute format('revoke all on app.%I from anon, authenticated', t.tablename);
  end loop;
end $$;

-- Private storage buckets. Every object is additionally encrypted by the Edge Functions before upload.
insert into storage.buckets (id, name, public, file_size_limit)
values
  ('reports',   'reports',   false, 52428800),
  ('letters',   'letters',   false, 10485760),
  ('documents', 'documents', false, 26214400)
on conflict (id) do nothing;
