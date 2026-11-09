// Screen 1.4 — Account creation, then the details every letter needs. Last 4 of SSN is optional,
// explained, and skipped by default.
import * as AppleAuthentication from 'expo-apple-authentication';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { api, ApiError, errorMessage } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { STEP_ROUTES, useSession } from '@/lib/session';
import { Banner, Button, Card, Checkbox, Chip, Field, Row, Screen, T } from '@/components/ui';
import { StatePicker, StepText } from '@/components/signature';

const SUFFIXES = ['', 'Jr.', 'Sr.', 'II', 'III', 'IV'];

export default function Account() {
  const { session, me, eligibility, refresh } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [checkEmail, setCheckEmail] = useState(false);
  const [appleAvailable, setAppleAvailable] = useState(false);

  const p = me?.profile;
  const [first, setFirst] = useState(p?.first_name ?? '');
  const [middle, setMiddle] = useState(p?.middle_name ?? '');
  const [last, setLast] = useState(p?.last_name ?? '');
  const [suffix, setSuffix] = useState(p?.suffix ?? '');
  const dob = p?.date_of_birth?.split('-') ?? [];
  const [month, setMonth] = useState(dob[1] ?? '');
  const [day, setDay] = useState(dob[2] ?? '');
  const [year, setYear] = useState(dob[0] ?? '');
  const [line1, setLine1] = useState(p?.address_line1 ?? '');
  const [line2, setLine2] = useState(p?.address_line2 ?? '');
  const [city, setCity] = useState(p?.city ?? '');
  const [state, setState] = useState<string | null>(p?.state ?? eligibility.state ?? me?.onboarding.eligibility?.state ?? null);
  const [zip, setZip] = useState(p?.zip ?? '');
  const [wantsSsn, setWantsSsn] = useState(false);
  const [ssn, setSsn] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (Platform.OS === 'ios') AppleAuthentication.isAvailableAsync().then(setAppleAvailable).catch(() => {});
  }, []);

  const signUp = async () => {
    setAuthError(null);
    if (password.length < 8) return setAuthError('Use at least 8 characters for your password.');
    const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
    if (error) return setAuthError(error.message);
    if (!data.session) setCheckEmail(true);
  };

  const apple = async () => {
    try {
      const cred = await AppleAuthentication.signInAsync({
        requestedScopes: [AppleAuthentication.AppleAuthenticationScope.FULL_NAME, AppleAuthentication.AppleAuthenticationScope.EMAIL],
      });
      if (!cred.identityToken) throw new Error('Apple didn’t return a sign-in token.');
      const { error } = await supabase.auth.signInWithIdToken({ provider: 'apple', token: cred.identityToken });
      if (error) throw error;
      if (cred.fullName?.givenName) setFirst(cred.fullName.givenName);
      if (cred.fullName?.familyName) setLast(cred.fullName.familyName);
    } catch (e) {
      const code = (e as { code?: string }).code;
      if (code !== 'ERR_REQUEST_CANCELED') setAuthError(errorMessage(e));
    }
  };

  const save = async () => {
    setErrors({});
    setFormError(null);
    const dobIso = year.length === 4 && month && day ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` : '';
    try {
      await api('/profile', {
        method: 'PUT',
        body: {
          first_name: first,
          middle_name: middle,
          last_name: last,
          suffix,
          date_of_birth: dobIso,
          address_line1: line1,
          address_line2: line2,
          city,
          state: state ?? '',
          zip,
          ssn_last4: wantsSsn ? ssn : '',
          ssn_prompt_dismissed: !wantsSsn,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          ...(eligibility.state ? { eligibility } : {}),
        },
      });
      const next = await refresh();
      router.replace((STEP_ROUTES[next?.onboarding.next_step ?? 'disclosure'] ?? '/onboarding/disclosure') as never);
    } catch (e) {
      if (e instanceof ApiError && e.details && typeof e.details === 'object') setErrors(e.details as Record<string, string>);
      setFormError(errorMessage(e));
    }
  };

  if (!session) {
    return (
      <Screen footer={<Button testID="create-account" label="Create account" onPress={signUp} disabled={!email.includes('@') || !password} />}>
        <StepText step={4} />
        <T variant="title">Create your account</T>
        {appleAvailable ? (
          <AppleAuthentication.AppleAuthenticationButton
            buttonType={AppleAuthentication.AppleAuthenticationButtonType.SIGN_UP}
            buttonStyle={AppleAuthentication.AppleAuthenticationButtonStyle.BLACK}
            cornerRadius={12}
            style={{ height: 52 }}
            onPress={apple}
          />
        ) : null}
        <Field testID="email" label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" inputMode="email" />
        <Field testID="password" label="Password" hint="At least 8 characters." value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" />
        {authError ? <Banner tone="red" icon="alert-circle">{authError}</Banner> : null}
        {checkEmail ? <Banner tone="navy" icon="mail" title="Check your email">We sent you a link to confirm your address. Open it, then come back and sign in.</Banner> : null}
        <T variant="small" tone="secondary">We use your email to sign you in and to send your contract, receipts, and deadline reminders. Never for sales calls.</T>
      </Screen>
    );
  }

  return (
    <Screen footer={<Button testID="save-details" label="Continue" onPress={save} />}>
      <StepText step={4} />
      <T variant="title">Your details</T>
      <Banner tone="navy" icon="edit-3">Letters must come from you, so they need your legal name and return address — exactly as the bureaus have them.</Banner>
      <Card>
        <T variant="subheading">Legal name</T>
        <Field testID="first-name" label="First name" value={first} onChangeText={setFirst} autoComplete="given-name" error={errors.first_name} />
        <Field testID="middle-name" label="Middle name or initial (optional)" value={middle} onChangeText={setMiddle} error={errors.middle_name} />
        <Field testID="last-name" label="Last name" value={last} onChangeText={setLast} autoComplete="family-name" error={errors.last_name} />
        <T variant="small" style={{ fontWeight: '600' }}>Suffix (optional)</T>
        <Row wrap>
          {SUFFIXES.map((s) => <Chip key={s || 'none'} label={s || 'None'} selected={suffix === s} onPress={() => setSuffix(s)} />)}
        </Row>
      </Card>
      <Card>
        <T variant="subheading">Date of birth</T>
        <T variant="small" tone="secondary">Bureaus use it to find your file. It’s printed on bureau letters.</T>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}><Field testID="dob-month" label="Month" placeholder="MM" value={month} onChangeText={(t) => setMonth(t.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" /></View>
          <View style={{ flex: 1 }}><Field testID="dob-day" label="Day" placeholder="DD" value={day} onChangeText={(t) => setDay(t.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" /></View>
          <View style={{ flex: 1.4 }}><Field testID="dob-year" label="Year" placeholder="YYYY" value={year} onChangeText={(t) => setYear(t.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" /></View>
        </Row>
        {errors.date_of_birth ? <T variant="small" tone="red">{errors.date_of_birth}</T> : null}
      </Card>
      <Card>
        <T variant="subheading">Mailing address</T>
        <T variant="small" tone="secondary">Your return address on every letter. Bureaus send their results here.</T>
        <Field testID="address1" label="Street address" value={line1} onChangeText={setLine1} autoComplete="address-line1" error={errors.address_line1} />
        <Field testID="address2" label="Apartment, unit (optional)" value={line2} onChangeText={setLine2} autoComplete="address-line2" error={errors.address_line2} />
        <Field testID="city" label="City" value={city} onChangeText={setCity} error={errors.city} />
        <StatePicker testID="address-state" value={state} onChange={setState} />
        {errors.state ? <T variant="small" tone="red">{errors.state}</T> : null}
        <Field testID="zip" label="ZIP code" value={zip} onChangeText={(t) => setZip(t.replace(/[^\d-]/g, '').slice(0, 10))} inputMode="numeric" autoComplete="postal-code" error={errors.zip} />
      </Card>
      <Card>
        <T variant="subheading">Last 4 of your Social Security number (optional)</T>
        <T variant="small" tone="secondary">Only needed if you want it printed on bureau letters to help them match your file. Most people skip this. We never ask for your full number.</T>
        <Checkbox label="Print the last 4 of my SSN on bureau letters" checked={wantsSsn} onChange={setWantsSsn} />
        {wantsSsn ? <Field testID="ssn4" label="Last 4 digits" value={ssn} onChangeText={(t) => setSsn(t.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" secureTextEntry error={errors.ssn_last4} /> : null}
      </Card>
      {formError ? <Banner tone="red" icon="alert-circle">{formError}</Banner> : null}
    </Screen>
  );
}

