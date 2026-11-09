// /me, onboarding (Screens 1.1–1.9), profile, legal documents, settings, notifications, help, export,
// deletion.

import { Hono } from 'npm:hono@4.13.17';
import { audit, db } from '../../_shared/db.ts';
import { ApiError, body, clientInfo, loadCtx } from '../context.ts';
import { encryptField, sha256Hex, signDownloadToken } from '../../_shared/crypto.ts';
import { compareDates, daysBetween, formatDate, formatInstant, formatMonthDay, isISODate, isValidTimeZone } from '../../_shared/dates.ts';
import {
  blockedStates,
  decryptProfile,
  encryptProfile,
  fullName,
  loadUser,
  type Profile,
  profileMissing,
  signatureMatches,
  US_STATES,
  type UserRow,
} from '../../_shared/profile.ts';
import { contract, CURRENT_VERSIONS, disclosure, documentFor, esignConsent, type LegalDocType, privacySummary } from '../../_shared/legal.ts';
import { legalPdf } from '../../_shared/pdf.ts';
import { putObject, removeObject, supabaseAdmin } from '../../_shared/storage.ts';
import { queueEmail } from '../../_shared/notify.ts';
import { threeDayCancelDeadline, PLAN } from '../../_shared/billing.ts';
import { cancelSubscription, createSubscription, currentSubscription, userEntitlements } from '../../_shared/services/billing.ts';
import { HELP_ARTICLES, articleBySlug } from '../../_shared/help.ts';
import { IN_DISPUTE_STATUSES, type Ctx } from '../../_shared/services/disputes.ts';
import { publicBaseUrl } from '../context.ts';

export const account = new Hono();

type Step = 'eligibility' | 'account' | 'disclosure' | 'contract' | 'cancellation_notice' | 'plan' | 'done';

export function onboardingStep(u: UserRow, p: Profile, hasPlan: boolean): Step {
  if (!u.eligibility) return 'eligibility';
  if (profileMissing(p).length) return 'account';
  if (!u.esign_consent_at || u.esign_consent_version !== CURRENT_VERSIONS.esign_consent) return 'disclosure';
  if (!u.disclosure_acknowledged_at || u.disclosure_version !== CURRENT_VERSIONS.disclosure) return 'disclosure';
  if (!u.contract_signed_at || u.contract_version !== CURRENT_VERSIONS.contract) return 'contract';
  if (!u.cancel_notice_seen_at) return 'cancellation_notice';
  if (!hasPlan) return 'plan';
  return 'done';
}

function profileOut(p: Profile) {
  return {
    first_name: p.firstName,
    middle_name: p.middleName,
    last_name: p.lastName,
    suffix: p.suffix,
    full_name: fullName(p),
    date_of_birth: p.dateOfBirth,
    ssn_last4_set: !!p.ssnLast4,
    address_line1: p.addressLine1,
    address_line2: p.addressLine2,
    city: p.city,
    state: p.state,
    zip: p.zip,
    phone: p.phone,
  };
}

account.get('/me', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const u = ctx.user;
  const ent = await userEntitlements(sql, u, ctx.today);
  const sub = ent.sub;
  const [counts] = await sql<Array<Record<string, number>>>`
    select
      (select count(*)::int from app.reports where user_id = ${u.id} and deleted_at is null) as reports,
      (select count(*)::int from app.reports where user_id = ${u.id} and deleted_at is null and parser_status in ('parsed','needs_review')) as parsed_reports,
      (select count(*)::int from app.letters l join app.disputes d on d.id = l.dispute_id
         where l.user_id = ${u.id} and l.superseded_at is null and l.deleted_at is null and l.mailed_confirmed_at is null and d.deleted_at is null) as letters_ready,
      (select count(*)::int from app.disputes where user_id = ${u.id} and deleted_at is null and status = 'draft') as letters_needing_details,
      (select count(*)::int from app.disputes where user_id = ${u.id} and deleted_at is null and status in ${sql(IN_DISPUTE_STATUSES)}) as disputes_in_progress,
      (select count(*)::int from app.disputes where user_id = ${u.id} and deleted_at is null and status = 'awaiting_response'
         and response_due_date between ${ctx.today}::date and (${ctx.today}::date + 7)) as deadlines_soon,
      (select count(*)::int from app.disputes where user_id = ${u.id} and deleted_at is null and status = 'round2_available') as round2_ready,
      (select count(distinct tradeline_id)::int from app.disputes where user_id = ${u.id} and deleted_at is null and status = 'closed_removed') as removed,
      (select count(*)::int from app.notifications where user_id = ${u.id} and read_at is null) as unread`;
  const step = onboardingStep(u, ctx.profile, !!sub);
  const blocked = blockedStates().includes(String((u.eligibility as Record<string, unknown> | null)?.state ?? u.mailing_state ?? ''));
  const nextActions: Array<{ kind: string; title: string; body: string; route: string }> = [];
  if (step === 'done') {
    if (!counts.parsed_reports) nextActions.push({ kind: 'upload', title: 'Upload your first credit report', body: 'Your reports are free at annualcreditreport.com. It usually takes under a minute to analyze.', route: '/upload' });
    if (counts.letters_needing_details) nextActions.push({ kind: 'details', title: `${counts.letters_needing_details} ${counts.letters_needing_details === 1 ? 'letter needs' : 'letters need'} a few details`, body: 'Add the missing details so the letter can be printed.', route: '/letters' });
    if (counts.letters_ready) nextActions.push({ kind: 'mail', title: `${counts.letters_ready} ${counts.letters_ready === 1 ? 'letter is' : 'letters are'} ready to mail`, body: 'Print, sign by hand, and mail. Then tap “Mark as mailed” so the deadline starts.', route: '/letters' });
    if (counts.round2_ready) nextActions.push({ kind: 'round2', title: `${counts.round2_ready} round-2 ${counts.round2_ready === 1 ? 'letter' : 'letters'} ready to draft`, body: 'A follow-up letter can reference your first dispute.', route: '/tracker' });
    if (counts.deadlines_soon) nextActions.push({ kind: 'deadline', title: `${counts.deadlines_soon} ${counts.deadlines_soon === 1 ? 'response is' : 'responses are'} due within 7 days`, body: 'When a bureau’s letter arrives, record what it says.', route: '/tracker' });
  }
  return c.json({
    user: {
      id: u.id,
      email: u.email,
      auth_provider: u.auth_provider,
      timezone: u.timezone,
      account_status: u.account_status,
      marketing_opt_in: u.marketing_opt_in,
      notify_push: u.notify_push,
      notify_email: u.notify_email,
      ssn_prompt_dismissed: u.ssn_prompt_dismissed,
    },
    profile: profileOut(ctx.profile),
    onboarding: {
      next_step: step,
      eligibility: u.eligibility,
      blocked_state: blocked,
      legal_versions: CURRENT_VERSIONS,
      contract_signed_at: u.contract_signed_at,
      cancel_deadline_label: u.contract_signed_at ? formatInstant(threeDayCancelDeadline(u.contract_signed_at, u.timezone).deadline, u.timezone) : null,
    },
    entitlements: { can_create: ent.canCreate, can_track: ent.canTrack, can_export: ent.canExport, reason: ent.reason, access_until: ent.accessUntil },
    subscription: sub
      ? {
        status: sub.status,
        provider: sub.provider,
        cancelled: !!sub.cancelled_at,
        in_3day_window: !sub.cancelled_at && ctx.now <= sub.three_day_cancel_deadline,
        three_day_deadline_label: formatInstant(sub.three_day_cancel_deadline, u.timezone),
        first_service_performed: !!sub.first_service_performed_at,
        first_charge_at: sub.first_charge_at,
        purchase_required: sub.provider === 'revenuecat' && !!sub.first_service_performed_at && !sub.first_charge_at && !sub.cancelled_at,
      }
      : null,
    counts,
    next_actions: nextActions,
  });
});

// ------------------------------------------------------------------------------------------------
// 1.3 eligibility + 1.4 account details
// ------------------------------------------------------------------------------------------------
const NAME_RE = /^[A-Za-zÀ-ÖØ-öø-ÿ' .-]{1,60}$/;
const SUFFIXES = ['', 'Jr.', 'Sr.', 'II', 'III', 'IV', 'V'];

account.put('/profile', async (c) => {
  const ctx = await loadCtx(c);
  const sql = db();
  const b = await body(c);
  const errors: Record<string, string> = {};
  const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : b[k] === null ? '' : undefined);
  const current = ctx.profile;
  const next: Profile = { ...current };

  const first = str('first_name'), middle = str('middle_name'), last = str('last_name'), suffix = str('suffix');
  if (first !== undefined) { if (!NAME_RE.test(first)) errors.first_name = 'Enter your first name as it appears on your ID.'; else next.firstName = first; }
  if (middle !== undefined) { if (middle && !NAME_RE.test(middle)) errors.middle_name = 'Use letters only.'; else next.middleName = middle || null; }
  if (last !== undefined) { if (!NAME_RE.test(last)) errors.last_name = 'Enter your last name as it appears on your ID.'; else next.lastName = last; }
  if (suffix !== undefined) { if (!SUFFIXES.includes(suffix)) errors.suffix = 'Choose a suffix from the list.'; else next.suffix = suffix || null; }

  const dob = str('date_of_birth');
  if (dob !== undefined) {
    if (!isISODate(dob) || dob < '1900-01-01') errors.date_of_birth = 'Enter your date of birth.';
    else {
      const [y, m, d] = dob.split('-').map(Number);
      const eighteenth = `${y + 18}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      if (compareDates(ctx.today, isISODate(eighteenth) ? eighteenth : `${y + 18}-03-01`) < 0) errors.date_of_birth = 'You need to be 18 or older to use this app.';
      else next.dateOfBirth = dob;
    }
  }
  const a1 = str('address_line1'), a2 = str('address_line2'), city = str('city'), state = str('state'), zip = str('zip');
  if (a1 !== undefined) { if (!a1 || a1.length > 80) errors.address_line1 = 'Enter your street address.'; else next.addressLine1 = a1; }
  if (a2 !== undefined) { if (a2 && a2.length > 60) errors.address_line2 = 'Keep this under 60 characters.'; else next.addressLine2 = a2 || null; }
  if (city !== undefined) { if (!city || city.length > 60) errors.city = 'Enter your city.'; else next.city = city; }
  if (state !== undefined) { const s = state.toUpperCase(); if (!US_STATES.includes(s)) errors.state = 'Choose your state.'; else next.state = s; }
  if (zip !== undefined) { if (!/^\d{5}(-\d{4})?$/.test(zip)) errors.zip = 'Enter a 5-digit ZIP code.'; else next.zip = zip; }
  const ssn = str('ssn_last4');
  if (ssn !== undefined) { if (ssn && !/^\d{4}$/.test(ssn)) errors.ssn_last4 = 'Enter exactly 4 digits, or leave it blank.'; else next.ssnLast4 = ssn || null; }
  const phone = str('phone');
  if (phone !== undefined) {
    const digits = phone.replace(/\D/g, '');
    if (digits && digits.length !== 10) errors.phone = 'Enter a 10-digit US phone number, or leave it blank.';
    else next.phone = digits || null;
  }
  let timezone = ctx.user.timezone;
  if (typeof b.timezone === 'string') {
    if (!isValidTimeZone(b.timezone)) errors.timezone = 'Unknown timezone.';
    else timezone = b.timezone;
  }
  let eligibility = ctx.user.eligibility;
  if (b.eligibility && typeof b.eligibility === 'object') {
    const e = b.eligibility as Record<string, unknown>;
    if (e.is_adult !== true) errors.eligibility = 'You need to be 18 or older to use this app.';
    else if (e.own_report !== true) errors.eligibility = 'This app is only for your own credit report.';
    else if (e.us_resident !== true) errors.eligibility = 'For now this app is only available to people who live in the US.';
    else if (!US_STATES.includes(String(e.state ?? '').toUpperCase())) errors.eligibility = 'Choose the state you live in.';
    else eligibility = { is_adult: true, own_report: true, us_resident: true, state: String(e.state).toUpperCase(), answered_at: new Date().toISOString() };
  }
  if (Object.keys(errors).length) throw new ApiError(400, 'invalid_profile', 'Please check the highlighted fields.', errors);

  const enc = await encryptProfile(next);
  await sql`
    update app.users set
      legal_first_name_enc = ${enc.legal_first_name_enc}, legal_middle_name_enc = ${enc.legal_middle_name_enc},
      legal_last_name_enc = ${enc.legal_last_name_enc}, suffix = ${next.suffix}, date_of_birth_enc = ${enc.date_of_birth_enc},
      ssn_last4_enc = ${enc.ssn_last4_enc}, mailing_address_line1_enc = ${enc.mailing_address_line1_enc},
      mailing_address_line2_enc = ${enc.mailing_address_line2_enc}, mailing_city_enc = ${enc.mailing_city_enc},
      mailing_state = ${next.state}, mailing_zip_enc = ${enc.mailing_zip_enc}, phone_enc = ${enc.phone_enc},
      timezone = ${timezone}, eligibility = ${eligibility ? sql.json(eligibility as never) : null},
      ssn_prompt_dismissed = ${b.ssn_prompt_dismissed === true ? true : ctx.user.ssn_prompt_dismissed}
    where id = ${ctx.user.id}`;
  return c.json({ ok: true, profile: profileOut(next) });
});

// ------------------------------------------------------------------------------------------------
// Legal documents: 1.5 disclosure (+ E-SIGN consent), 1.6 contract, 1.7 notice, 1.8 plan
// ------------------------------------------------------------------------------------------------
function contractFill(u: UserRow, p: Profile, now: Date) {
  const signedAt = u.contract_signed_at ?? null;
  const at = signedAt ?? now;
  const { deadline } = threeDayCancelDeadline(at, u.timezone);
  return {
    consumerName: signedAt ? fullName(p) : null,
    signedOn: signedAt ? formatInstant(signedAt, u.timezone) : null,
    cancelDeadline: formatInstant(deadline, u.timezone),
  };
}

account.get('/legal/:type', async (c) => {
  const ctx = await loadCtx(c);
  const type = c.req.param('type') as LegalDocType;
  if (!['esign_consent', 'disclosure', 'contract', 'privacy_summary'].includes(type)) throw new ApiError(404, 'not_found', 'Unknown document.');
  const doc = documentFor(type, { state: ctx.profile.state, fill: contractFill(ctx.user, ctx.profile, ctx.now) });
  const [acceptance] = await db()<Array<{ accepted_at: Date; doc_version: string }>>`
    select accepted_at, doc_version from app.legal_acceptances where user_id = ${ctx.user.id} and doc_type = ${type}
    order by accepted_at desc limit 1`;
  const preview = type === 'contract' && !ctx.user.contract_signed_at ? threeDayCancelDeadline(ctx.now, ctx.user.timezone) : null;
  return c.json({
    document: doc,
    accepted: acceptance ? { at: formatInstant(acceptance.accepted_at, ctx.user.timezone), version: acceptance.doc_version, current: acceptance.doc_version === doc.version } : null,
    cancel_deadline_if_signed_now: preview ? { label: formatInstant(preview.deadline, ctx.user.timezone), date: formatDate(preview.date) } : null,
  });
});

account.post('/legal/:type/link', async (c) => {
  const ctx = await loadCtx(c);
  const type = c.req.param('type');
  if (!['esign_consent', 'disclosure', 'contract', 'privacy_summary'].includes(type)) throw new ApiError(404, 'not_found', 'Unknown document.');
  const token = await signDownloadToken(ctx.user.id, `legal:${type}`);
  return c.json({ url: `${publicBaseUrl(c)}/api/files/${token}` });
});

async function storeLegalPdf(ctx: Ctx, type: LegalDocType, signature: { name: string; signedAt: string; ip: string | null; device: string | null; docHash: string } | null) {
  const doc = documentFor(type, { state: ctx.profile.state, fill: contractFill(ctx.user, ctx.profile, ctx.now) });
  const pdf = await legalPdf({ document: doc, signature, authorName: fullName(ctx.profile) || 'Consumer' });
  const ref = await putObject('documents', `${ctx.user.id}/legal/${type}-${doc.version}-${Date.now()}.pdf.enc`, pdf);
  return { ref, sha: await sha256Hex(pdf), doc };
}

account.post('/onboarding/esign', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const doc = esignConsent();
  if (b.version !== doc.version) throw new ApiError(409, 'version_changed', 'This document was updated. Please review it again.');
  if (b.agree !== true) throw new ApiError(400, 'consent_required', 'Check the box to agree to electronic documents and signatures.');
  const sql = db();
  const info = clientInfo(c);
  await sql`insert into app.legal_acceptances (user_id, doc_type, doc_version, doc_sha256, ip_address, user_agent)
            values (${ctx.user.id}, 'esign_consent', ${doc.version}, ${await sha256Hex(doc.body)}, ${info.ip}, ${info.userAgent})`;
  await sql`update app.users set esign_consent_at = now(), esign_consent_version = ${doc.version} where id = ${ctx.user.id}`;
  return c.json({ ok: true });
});

account.post('/onboarding/disclosure', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const u = ctx.user;
  if (!u.esign_consent_at || u.esign_consent_version !== CURRENT_VERSIONS.esign_consent) {
    throw new ApiError(409, 'esign_required', 'First agree to receive and sign documents electronically.');
  }
  const doc = disclosure(ctx.profile.state);
  if (b.version !== doc.version) throw new ApiError(409, 'version_changed', 'Your rights disclosure was updated. Please read it again.');
  if (b.read_to_end !== true) throw new ApiError(400, 'read_required', 'Scroll to the end of the disclosure, then tap “I have read my rights”.');
  const sql = db();
  const info = clientInfo(c);
  const stored = await storeLegalPdf(ctx, 'disclosure', null);
  await sql`insert into app.legal_acceptances (user_id, doc_type, doc_version, doc_sha256, ip_address, user_agent, signed_pdf_ref_enc, signed_pdf_sha256)
            values (${u.id}, 'disclosure', ${doc.version}, ${await sha256Hex(doc.body)}, ${info.ip}, ${info.userAgent}, ${stored.ref}, ${stored.sha})`;
  await sql`update app.users set disclosure_version = ${doc.version}, disclosure_acknowledged_at = now() where id = ${u.id}`;
  await audit(sql, { actor: 'user', actorId: u.id, userId: u.id, action: 'legal.disclosure_acknowledged', meta: { version: doc.version } });
  await queueEmail(sql, {
    userId: u.id, to: u.email, kind: 'disclosure_copy', subject: 'Your copy: Consumer Credit File Rights Under State and Federal Law',
    text: `Here is your copy of the "Consumer Credit File Rights Under State and Federal Law" disclosure you acknowledged on ${formatInstant(ctx.now, u.timezone)}. It is also always available in the app under More → Legal documents.`,
    attachments: [{ filename: 'consumer-credit-file-rights.pdf', ref: stored.ref, contentType: 'application/pdf' }],
  });
  return c.json({ ok: true });
});

account.post('/onboarding/contract', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const u = ctx.user;
  if (!u.disclosure_acknowledged_at || u.disclosure_version !== CURRENT_VERSIONS.disclosure) {
    throw new ApiError(409, 'disclosure_required', 'Read and acknowledge your rights before signing the contract.');
  }
  const missing = profileMissing(ctx.profile);
  if (missing.length) throw new ApiError(409, 'profile_incomplete', `Add your ${missing.join(', ')} first.`);
  if (b.version !== CURRENT_VERSIONS.contract) throw new ApiError(409, 'version_changed', 'The contract was updated. Please read it again.');
  const typed = typeof b.typed_name === 'string' ? b.typed_name.trim() : '';
  if (!signatureMatches(typed, ctx.profile)) {
    throw new ApiError(400, 'signature_mismatch', `Type your full legal name exactly as it appears in your profile: ${fullName(ctx.profile)}.`);
  }
  const sql = db();
  const info = clientInfo(c);
  const signedAt = new Date();
  const { deadline } = threeDayCancelDeadline(signedAt, u.timezone);
  const signedUser = { ...u, contract_signed_at: signedAt, contract_version: CURRENT_VERSIONS.contract };
  const fill = { consumerName: fullName(ctx.profile), signedOn: formatInstant(signedAt, u.timezone), cancelDeadline: formatInstant(deadline, u.timezone) };
  const doc = contract(fill);
  const templateDoc = contract();
  const docHash = await sha256Hex(templateDoc.body);
  const pdf = await legalPdf({
    document: doc,
    signature: { name: typed, signedAt: formatInstant(signedAt, u.timezone), ip: info.ip, device: info.device ?? info.userAgent, docHash },
    authorName: fullName(ctx.profile),
  });
  const ref = await putObject('documents', `${u.id}/legal/contract-${doc.version}-${signedAt.getTime()}.pdf.enc`, pdf);
  const pdfSha = await sha256Hex(pdf);
  await sql.begin(async (tx) => {
    await tx`insert into app.legal_acceptances (user_id, doc_type, doc_version, doc_sha256, accepted_at, signature_name_enc, ip_address, user_agent, signed_pdf_ref_enc, signed_pdf_sha256)
             values (${u.id}, 'contract', ${doc.version}, ${docHash}, ${signedAt}, ${await encryptField(typed)}, ${info.ip}, ${info.device ?? info.userAgent}, ${ref}, ${pdfSha})`;
    await tx`update app.users set contract_version = ${doc.version}, contract_signed_at = ${signedAt},
             contract_signature_name_enc = ${await encryptField(typed)}, cancel_notice_seen_at = null where id = ${u.id}`;
    await audit(tx, { actor: 'user', actorId: u.id, userId: u.id, action: 'legal.contract_signed', meta: { version: doc.version, deadline: deadline.toISOString() } });
    const [disc] = await tx<Array<{ signed_pdf_ref_enc: string }>>`
      select signed_pdf_ref_enc from app.legal_acceptances where user_id = ${u.id} and doc_type = 'disclosure' order by accepted_at desc limit 1`;
    await queueEmail(tx, {
      userId: u.id, to: u.email, kind: 'contract_copy', subject: 'Your signed contract and Notice of Cancellation',
      text: `Thanks for signing up. Attached is your signed service contract, with the Notice of Cancellation.\n\nYou can cancel for any reason and owe nothing until ${formatInstant(deadline, u.timezone)}. After that you can cancel anytime in the app: More → Billing → Cancel subscription.\n\nYou are not charged until your first letter is generated. $24.99/month. No setup fee, no per-letter fees.`,
      attachments: [
        { filename: 'service-contract.pdf', ref, contentType: 'application/pdf' },
        ...(disc?.signed_pdf_ref_enc ? [{ filename: 'consumer-credit-file-rights.pdf', ref: disc.signed_pdf_ref_enc, contentType: 'application/pdf' }] : []),
      ],
    });
  });
  void signedUser;
  return c.json({ ok: true, three_day_deadline: { label: formatInstant(deadline, u.timezone) } });
});

account.post('/onboarding/notice-seen', async (c) => {
  const ctx = await loadCtx(c);
  if (!ctx.user.contract_signed_at) throw new ApiError(409, 'contract_required', 'Sign the contract first.');
  await db()`update app.users set cancel_notice_seen_at = now() where id = ${ctx.user.id}`;
  return c.json({ ok: true });
});

account.post('/onboarding/plan', async (c) => {
  const ctx = await loadCtx(c);
  const u = ctx.user;
  const step = onboardingStep(u, ctx.profile, false);
  if (step !== 'plan' && step !== 'done') throw new ApiError(409, 'onboarding_order', 'Finish the earlier steps first: your rights, then your contract.');
  const state = String((u.eligibility as Record<string, unknown> | null)?.state ?? u.mailing_state ?? '');
  if (blockedStates().includes(state) || blockedStates().includes(u.mailing_state ?? '')) {
    throw new ApiError(403, 'state_restricted', 'We can’t offer paid plans in your state yet.');
  }
  const sub = await createSubscription(db(), u, ctx.now);
  return c.json({ ok: true, subscription: { status: sub.status, provider: sub.provider, price: '$24.99/month' } });
});

// ------------------------------------------------------------------------------------------------
// Settings, notifications, help, export, deletion
// ------------------------------------------------------------------------------------------------
account.put('/settings', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const sql = db();
  const u = ctx.user;
  const tz = typeof b.timezone === 'string' && isValidTimeZone(b.timezone) ? b.timezone : u.timezone;
  await sql`update app.users set
      notify_push = ${typeof b.notify_push === 'boolean' ? b.notify_push : u.notify_push},
      notify_email = ${typeof b.notify_email === 'boolean' ? b.notify_email : u.notify_email},
      marketing_opt_in = ${typeof b.marketing_opt_in === 'boolean' ? b.marketing_opt_in : u.marketing_opt_in},
      ssn_prompt_dismissed = ${typeof b.ssn_prompt_dismissed === 'boolean' ? b.ssn_prompt_dismissed : u.ssn_prompt_dismissed},
      timezone = ${tz}
    where id = ${u.id}`;
  return c.json({ ok: true });
});

account.post('/settings/push-token', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  const token = typeof b.token === 'string' && /^Expo(nent)?PushToken\[.+\]$/.test(b.token) ? b.token : null;
  await db()`update app.users set push_token = ${token} where id = ${ctx.user.id}`;
  return c.json({ ok: true });
});

account.get('/notifications', async (c) => {
  const ctx = await loadCtx(c);
  const rows = await db()`select id, kind, title, body, dispute_id, created_at, read_at from app.notifications
                          where user_id = ${ctx.user.id} order by created_at desc limit 50`;
  return c.json({ notifications: rows });
});

account.post('/notifications/read', async (c) => {
  const ctx = await loadCtx(c);
  await db()`update app.notifications set read_at = now() where user_id = ${ctx.user.id} and read_at is null`;
  return c.json({ ok: true });
});

account.get('/help', (c) => c.json({ articles: HELP_ARTICLES.map(({ slug, title, summary, urgent }) => ({ slug, title, summary, urgent: !!urgent })) }));

account.get('/help/:slug', (c) => {
  const a = articleBySlug(c.req.param('slug'));
  if (!a) throw new ApiError(404, 'not_found', 'Article not found.');
  return c.json({ article: a });
});

account.get('/config', (c) =>
  c.json({
    plan: { name: PLAN.name, price_cents: PLAN.priceCents, price_label: '$24.99/month' },
    legal_versions: CURRENT_VERSIONS,
    blocked_states: blockedStates(),
    states: US_STATES,
    billing_provider: Deno.env.get('BILLING_PROVIDER') === 'revenuecat' ? 'revenuecat' : 'test',
    privacy: privacySummary(),
  })
);

account.post('/account/export', async (c) => {
  const ctx = await loadCtx(c);
  const base = publicBaseUrl(c);
  const make = async (res: string) => `${base}/api/files/${await signDownloadToken(ctx.user.id, res, 600)}`;
  return c.json({
    letters_pdf: await make('bundle:all'),
    history_pdf: await make('history'),
    history_csv: await make('csv:disputes'),
    contract_pdf: await make('legal:contract'),
    disclosure_pdf: await make('legal:disclosure'),
  });
});

account.post('/account/delete', async (c) => {
  const ctx = await loadCtx(c);
  const b = await body(c);
  if (b.confirm !== 'DELETE') throw new ApiError(400, 'confirm_required', 'Type DELETE to confirm.');
  const sql = db();
  const u = ctx.user;
  const sub = await currentSubscription(sql, u.id);
  if (sub && !sub.cancelled_at) await cancelSubscription(sql, u, ctx.now);
  // Raw report files are purged first, right away; parsed data within 30 days (jobs → purge).
  const files = await sql<Array<{ id: string; file_ref_enc: string | null }>>`
    select id, file_ref_enc from app.reports where user_id = ${u.id} and raw_file_deleted_at is null`;
  for (const f of files) {
    await removeObject(f.file_ref_enc);
    await sql`update app.reports set raw_file_deleted_at = now(), file_ref_enc = null where id = ${f.id}`;
  }
  await sql`update app.users set account_status = 'deleted', deletion_requested_at = now(), deleted_at = now(), push_token = null,
            notify_push = false, marketing_opt_in = false where id = ${u.id}`;
  await audit(sql, { actor: 'user', actorId: u.id, userId: u.id, action: 'account.deletion_requested' });
  await queueEmail(sql, {
    userId: u.id, to: u.email, kind: 'account_deleted', subject: 'Your account has been deleted',
    text: 'Your account is deleted. Your uploaded report files were removed today, and the information we read from them will be removed within 30 days.\n\nThe law requires us to keep a few records for 2 years after you leave — your signed contract and rights acknowledgement, cancellation records, the letters you generated, and charge records. They stay encrypted and are deleted when that period ends.',
  });
  await supabaseAdmin().auth.admin.deleteUser(u.id).catch(() => {});
  return c.json({ ok: true });
});

export { loadUser, decryptProfile, daysBetween, formatMonthDay };
