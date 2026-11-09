# Credit Repair App

A do-it-yourself iOS app that drafts dispute, validation, goodwill, and pay-for-delete letters in the
customer's own name for all three bureaus. It tracks every deadline and outcome on one timeline for
one flat price of **$24.99/month**, with nothing charged until the first letter is generated.

This folder is the **Phase 1 MVP** built from *Credit Repair App — Complete Build Package*
(Nov 8, 2026), on the stack the package recommends:

| Part | What it is |
| --- | --- |
| `app/` | Expo (React Native) app for iPhone. It also runs in a web browser, which is how it was tested. |
| `supabase/` | Supabase backend: Postgres schema, an `api` Edge Function (every product rule), a `jobs` Edge Function (reminders, billing cycles, email, data purge), and the tests. |
| `admin/` | Support console for staff (one HTML page, served at `/admin` by the dev server). |
| `samples/` | Three **synthetic** credit reports (fake data, one per bureau) to upload while testing. |
| `scripts/` | Local setup, dev web server, job runner. |

> **Not launchable yet.** Real customers can't be charged until the pre-launch gates in
> 04-COMPLIANCE-CHECKLIST.md are all "yes": counsel approval, the state launch matrix, and the
> others. The app labels the legal documents **DRAFT** until then. See
> [What still needs you](#what-still-needs-you).

---

## Try it on your computer

You need **Node.js 22+** and **Docker Desktop** (running).

```bash
cd credit-repair-app
npm install            # Supabase CLI + Deno (for tests)
npm run setup          # writes supabase/functions/.env with fresh local encryption keys
npm run db:start       # starts the local Supabase stack in Docker (first run downloads images)
npm run db:reset       # creates the database tables
npm run functions      # serves the API — leave this running
```

In a second terminal, start the app in a browser:

```bash
cd credit-repair-app/app
npm install
EXPO_PUBLIC_SUPABASE_URL=/supabase npx expo start --web --port 8081
```

In a third terminal, start the one-origin dev server (app + API on one port):

```bash
cd credit-repair-app
node scripts/web-proxy.mjs
```

Open **http://localhost:8080**. Sign up (any email works locally) and upload
`samples/sample-experian-report.pdf`.

**On your iPhone:** install **Expo Go** from the App Store and keep the phone on the same Wi-Fi as your
computer. Run `npx expo start` in `app/` and scan the QR code. The app finds the API on your computer
by itself. Sign in with Apple, push notifications, and Apple In-App Purchase need a development build
(`npx eas-cli build --profile development`), not Expo Go.

**Support console:** open **http://localhost:8080/admin**. A staff member is a normal account added to
`app.staff`:

```sql
-- in Supabase Studio's SQL editor (http://127.0.0.1:54323) or psql on port 54322
insert into app.staff (user_id, email, display_name)
select id, email, 'Your Name' from auth.users where email = 'you@example.com';
```

**Scheduled jobs** (reminders, monthly test-mode billing, email): run them once with `npm run jobs`.

## Tests

```bash
npm test               # 40 unit tests: rules, letter templates, parser, claims check, encryption
npm run test:api       # end-to-end API test against the running local stack
```

- **Rules:** R1 deadlines (month boundaries, leap years, weekends, Certified Mail delivery dates), R2
  round 2, and S1 with the federal holiday calendar and DST. Also S2/S3 and billing acceptance tests
  (a)–(e), outcomes O1/O2, the strategy table, and all six templates (no placeholders, no app name,
  missing-field prompts).
- **Parser:** 30 synthetic reports (10 per bureau). Negative items detected: 100% (target ≥ 90%).
  Field accuracy: 100% (target ≥ 95%). False positives: 0. Plus the four error states: password,
  scan, wrong document, zero accounts.
- **Claims check (§7):** scans every screen, letter, help article, and notice for prohibited claims
  ("guaranteed removal", "boost your score", "erase bad credit", urgency, banned status words).
- **API end to end:** covers the following.
  - The CROA order is enforced on the server (E-SIGN consent → disclosure → contract → plan).
  - Upload: duplicate and wrong-document detection.
  - Analysis → picker → letters. The first charge comes only after the first letter (S2).
  - A new version on edit, then locked once mailed (L1). Mark mailed → deadline at +35 days (R1).
  - An early "No response" is refused. Verified → round 2 (R2).
  - Support with a staff reply; users can't see each other's data.
  - Cancel inside 3 business days: refunded, then read-only. Sign up and never upload: never charged.

The three user flows were also run in a real browser (Playwright):

- **Flow A** (install → printed letter → mailed) completes.
- **Flow B** goes mailed → Verified → round-2 letter with the right paragraph.
- **Flow D** cancels in **2 taps** from Billing (target ≤ 3).

## How the build package maps to the code

| Package | Where |
| --- | --- |
| 01 Screens 1.1–1.9 (onboarding and CROA flow) | `app/src/app/onboarding/*`; server order checks in `supabase/functions/api/routes/account.ts` |
| Screen 2 Upload, 3 Analysis, 4 Item Picker | `app/src/app/upload.tsx`, `analysis.tsx`, `picker.tsx`; `api/routes/reports.ts` |
| Screen 5 Letter Studio | `app/src/app/letter/*`, `(tabs)/letters.tsx`; `_shared/services/disputes.ts` |
| Screen 6 Tracker, 7 Progress | `app/src/app/(tabs)/tracker.tsx`, `progress.tsx`, `dispute/[id].tsx`; `api/routes/letters.ts` |
| Screen 8 Billing + Flow D | `app/src/app/billing.tsx`, `cancel.tsx`; `api/routes/billing.ts`, `_shared/services/billing.ts` |
| Screen 9 Support | `app/src/app/support/*`, `help/*`; `api/routes/support.ts`, `_shared/help.ts` |
| 02 Data model | `supabase/migrations/20261108000001_core_schema.sql` |
| Rules R1/R2, O1–O3 | `_shared/deadlines.ts` |
| Rules S1–S3, guarantee | `_shared/billing.ts`, `_shared/holidays.ts` (federal holiday calendar) |
| Rules T1–T3, L1–L2 | `_shared/services/disputes.ts`, `_shared/strategy.ts`; L1 and S2 are also database triggers |
| 03 Letter templates + mailing checklist | `_shared/templates.ts`, `_shared/bureaus.ts` (address book) |
| 04 Compliance: disclosure, contract, E-SIGN | `_shared/legal.ts` (versioned drafts); acknowledgements in `app.legal_acceptances` |
| 04 §7 prohibited claims | `_shared/claims.ts`, enforced by `tests/claims.test.ts` |
| 05 Pricing copy | onboarding plan screen, Billing, `_shared/legal.ts` (guarantee text) |
| 06 Parser v1 | `_shared/parser/*` (text PDFs; Google Vision OCR for photos when configured) |
| 07 Design direction | `app/src/theme/tokens.ts`, `app/src/components/signature.tsx` (countdown ring, timeline, letter sheet) |

**Security.** Personal details are encrypted field by field with AES-256-GCM and rotatable keys:
names, date of birth, address, SSN-4, signatures, letter bodies, and support messages. Report files
and letter PDFs are encrypted again before they reach private storage. Downloads use short-lived
signed links tied to the user. The database tables sit in a private schema the public API can't
reach, and request logs never contain bodies, personal details, or download tokens.

### Data model additions

All additions are in the migration, with comments:

- `tradelines`: `field_confidence` (per-field confidence behind the "Check this" tags), `flags`
  (possible duplicate, personal info), `group_key` (T2 cross-bureau grouping), and the encrypted
  `creditor_address_enc` and `personal_value_enc`.
- `disputes`: `reason_code`, `template_options`, `received_estimate_date`, `delivered_date`,
  `original_response_due_date`, and an encrypted free-form recipient address.
- `letters`: `version` and `superseded_at`, the versions that Rule L1 requires.
- `subscriptions`: `provider` (test or revenuecat) and `next_charge_at`.
- New tables: `charges`, `dispute_events` (the append-only proof-of-work log), `legal_acceptances`,
  `notifications`, `email_outbox`, `audit_log`, `staff`.

---

## What still needs you

These are the package's "Decisions Greg needs to make next", plus what the build turned up.

1. **Lawyer (blocks charging anyone).** Counsel must approve the following:
   - The disclosure. Its text is the statute, 15 U.S.C. § 1679c(a); verify it against the official
     U.S. Code.
   - The contract and the Notice of Cancellation.
   - All six letter templates and the guarantee wording.
   - The state launch matrix. Only Georgia is blocked now (`BLOCKED_STATES`).

   When approved, set `LEGAL_STATUS = 'counsel_approved'` in `supabase/functions/_shared/legal.ts`.
   Any wording change gets a new version, and people re-acknowledge it.
2. **Business entity, name, and icon.** Set `BUSINESS_LEGAL_NAME` and `BUSINESS_ADDRESS`; until
   then the contract shows placeholders. Pick the app's public name (`EXPO_PUBLIC_APP_NAME` and
   `app/app.json`), and replace the placeholder icon and splash image in `app/assets/images/`.
3. **Apple billing.** The app runs in **test billing mode**: charges are simulated by the same rules,
   so everything can be tested. Going live needs an Apple Developer account and an App Store Connect
   product at $24.99/month, plus RevenueCat. The webhook is built (`/api/webhooks/revenuecat`), but
   the in-app purchase call isn't wired yet; it needs a development build. Two Apple realities to
   decide on with counsel:
   - **Apple can't hold the first charge until a backend event.** So the purchase has to happen when
     the first letter is generated, not at sign-up (step 1.8 records the plan and shows the terms).
   - **Developers can't refund App Store charges directly.** Refunds for cancelling within 3
     business days and for the 90-day guarantee need a process. One option is a short free-trial
     offer in App Store Connect, so Apple's first charge always lands after the 3-day window, plus
     direct refunds from the business for the guarantee.
4. **Real-report parser test.** The parser hits 100% on synthetic reports modeled on each bureau's
   style. Before launch it must be tuned on at least 30 real reports (consented and redacted), as the
   build plan says. Photo uploads need `GOOGLE_VISION_API_KEY`; without it, the app asks for the PDF
   or routes the user to support.
5. **Email and push.** Set `POSTMARK_SERVER_TOKEN` and `EMAIL_FROM`; until then emails are only
   logged. For push, run `eas init` (project ID).
6. **Sign in with Apple.** Enable the Apple provider in Supabase Auth with your Apple credentials.
7. **Usability tests.** The package requires these with real people: a median of 15 minutes or less
   from install to printed letter, and 30 seconds or less to cancel.

**Not built, on purpose:** Phase 2 (progress diffing on re-upload), Phase 3 (live monitoring),
in-app mailing, Android release, and annual plans.

## Deploying (outline)

1. **Create the Supabase project:** `npx supabase link --project-ref <ref>` then
   `npx supabase db push`.
2. **Set the secrets:**
   `npx supabase secrets set FIELD_ENCRYPTION_KEYS=k1:$(openssl rand -base64 32) JOBS_SECRET=... BILLING_PROVIDER=revenuecat BUSINESS_LEGAL_NAME=... BUSINESS_ADDRESS=... POSTMARK_SERVER_TOKEN=... EMAIL_FROM=... REVENUECAT_WEBHOOK_SECRET=...`.
   Back up the encryption key: data encrypted with a lost key can't be read.
3. **Deploy the functions:** `npx supabase functions deploy api jobs`.
4. **Turn on the 15-minute job schedule:** add the two Vault secrets described in
   `supabase/migrations/20261108000002_jobs_schedule.sql`.
5. **Build the app:**
   - Copy `app/.env.example` to `app/.env` with the project URL and key.
   - Set the bundle identifier in `app/app.json`.
   - Run `npx eas-cli build -p ios` and then `npx eas-cli submit`.
