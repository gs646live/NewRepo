// The User entity's PII fields are encrypted at rest. This module is the only place they are
// decrypted, and decrypted values never go to logs.

import type { Db } from './db.ts';
import { decryptField, encryptField } from './crypto.ts';
import { formatDate, type ISODate } from './dates.ts';

export interface UserRow {
  id: string;
  email: string;
  auth_provider: 'apple' | 'email';
  legal_first_name_enc: string | null;
  legal_middle_name_enc: string | null;
  legal_last_name_enc: string | null;
  suffix: string | null;
  date_of_birth_enc: string | null;
  ssn_last4_enc: string | null;
  ssn_prompt_dismissed: boolean;
  mailing_address_line1_enc: string | null;
  mailing_address_line2_enc: string | null;
  mailing_city_enc: string | null;
  mailing_state: string | null;
  mailing_zip_enc: string | null;
  phone_enc: string | null;
  timezone: string;
  eligibility: Record<string, unknown> | null;
  esign_consent_at: Date | null;
  esign_consent_version: string | null;
  disclosure_version: string | null;
  disclosure_acknowledged_at: Date | null;
  contract_version: string | null;
  contract_signed_at: Date | null;
  contract_signature_name_enc: string | null;
  cancel_notice_seen_at: Date | null;
  account_status: 'onboarding' | 'active' | 'cancelled' | 'deleted';
  marketing_opt_in: boolean;
  notify_push: boolean;
  notify_email: boolean;
  push_token: string | null;
  deletion_requested_at: Date | null;
  created_at: Date;
  deleted_at: Date | null;
}

export interface Profile {
  firstName: string | null;
  middleName: string | null;
  lastName: string | null;
  suffix: string | null;
  dateOfBirth: ISODate | null;
  ssnLast4: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
}

export async function loadUser(q: Db, id: string): Promise<UserRow | null> {
  const [row] = await q<UserRow[]>`select * from app.users where id = ${id}`;
  return row ?? null;
}

export async function decryptProfile(u: UserRow): Promise<Profile> {
  const [firstName, middleName, lastName, dateOfBirth, ssnLast4, addressLine1, addressLine2, city, zip, phone] =
    await Promise.all([
      decryptField(u.legal_first_name_enc),
      decryptField(u.legal_middle_name_enc),
      decryptField(u.legal_last_name_enc),
      decryptField(u.date_of_birth_enc),
      decryptField(u.ssn_last4_enc),
      decryptField(u.mailing_address_line1_enc),
      decryptField(u.mailing_address_line2_enc),
      decryptField(u.mailing_city_enc),
      decryptField(u.mailing_zip_enc),
      decryptField(u.phone_enc),
    ]);
  return {
    firstName, middleName, lastName, suffix: u.suffix, dateOfBirth, ssnLast4, addressLine1, addressLine2, city,
    state: u.mailing_state, zip, phone,
  };
}

export async function encryptProfile(p: Partial<Profile>) {
  return {
    legal_first_name_enc: await encryptField(p.firstName),
    legal_middle_name_enc: await encryptField(p.middleName),
    legal_last_name_enc: await encryptField(p.lastName),
    date_of_birth_enc: await encryptField(p.dateOfBirth),
    ssn_last4_enc: await encryptField(p.ssnLast4),
    mailing_address_line1_enc: await encryptField(p.addressLine1),
    mailing_address_line2_enc: await encryptField(p.addressLine2),
    mailing_city_enc: await encryptField(p.city),
    mailing_zip_enc: await encryptField(p.zip),
    phone_enc: await encryptField(p.phone),
  };
}

export function fullName(p: Pick<Profile, 'firstName' | 'middleName' | 'lastName' | 'suffix'>): string {
  return [p.firstName, p.middleName, p.lastName, p.suffix].filter((x) => x && x.trim()).join(' ').replace(/\s+/g, ' ').trim();
}

export function profileMissing(p: Profile): string[] {
  const missing: string[] = [];
  if (!p.firstName) missing.push('first name');
  if (!p.lastName) missing.push('last name');
  if (!p.dateOfBirth) missing.push('date of birth');
  if (!p.addressLine1) missing.push('street address');
  if (!p.city) missing.push('city');
  if (!p.state) missing.push('state');
  if (!p.zip) missing.push('ZIP code');
  return missing;
}

export function dobLabel(p: Profile): string | null {
  return p.dateOfBirth ? formatDate(p.dateOfBirth) : null;
}

/** "Jordan A. Rivera" vs "jordan a rivera" — the typed signature must be the legal name. */
export function signatureMatches(typed: string, p: Profile): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
  const t = norm(typed);
  const full = norm(fullName(p));
  const firstLast = norm(`${p.firstName ?? ''} ${p.lastName ?? ''}`);
  return !!t && (t === full || t === firstLast || t === norm(fullName({ ...p, suffix: null })));
}

export const US_STATES = [
  'AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME',
  'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'RI',
  'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY',
];

/** States where paid signup is blocked pending counsel's state matrix (Georgia by default). */
export function blockedStates(): string[] {
  return (Deno.env.get('BLOCKED_STATES') ?? 'GA').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
}
