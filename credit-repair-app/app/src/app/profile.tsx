// Edit the details printed on letters. Letters already generated keep the details they were made
// with; new letters use the updated ones.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, ApiError, errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Banner, Button, Card, Field, Row, Screen, T } from '@/components/ui';
import { StatePicker } from '@/components/signature';

export default function Profile() {
  const { me, refresh } = useSession();
  const p = me?.profile;
  const [v, setV] = useState({
    first_name: p?.first_name ?? '', middle_name: p?.middle_name ?? '', last_name: p?.last_name ?? '', suffix: p?.suffix ?? '',
    address_line1: p?.address_line1 ?? '', address_line2: p?.address_line2 ?? '', city: p?.city ?? '', state: p?.state ?? '', zip: p?.zip ?? '',
  });
  const dob = (p?.date_of_birth ?? '').split('-');
  const [month, setMonth] = useState(dob[1] ?? '');
  const [day, setDay] = useState(dob[2] ?? '');
  const [year, setYear] = useState(dob[0] ?? '');
  const [ssn, setSsn] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const set = (k: keyof typeof v, value: string) => setV((x) => ({ ...x, [k]: value }));

  return (
    <Screen footer={<Button label="Save" onPress={async () => {
      setErrors({});
      setMsg(null);
      try {
        await api('/profile', { method: 'PUT', body: { ...v, date_of_birth: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, ...(ssn ? { ssn_last4: ssn } : {}) } });
        await refresh();
        router.back();
      } catch (e) {
        if (e instanceof ApiError && e.details) setErrors(e.details as Record<string, string>);
        setMsg(errorMessage(e));
      }
    }} />}>
      <T variant="title">Your details</T>
      <T variant="small" tone="secondary">These print on your letters. Letters you already generated keep the details they were made with.</T>
      <Card>
        <Field label="First name" value={v.first_name} onChangeText={(t) => set('first_name', t)} error={errors.first_name} />
        <Field label="Middle name (optional)" value={v.middle_name} onChangeText={(t) => set('middle_name', t)} />
        <Field label="Last name" value={v.last_name} onChangeText={(t) => set('last_name', t)} error={errors.last_name} />
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1 }}><Field label="Birth month" value={month} onChangeText={(t) => setMonth(t.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" /></View>
          <View style={{ flex: 1 }}><Field label="Day" value={day} onChangeText={(t) => setDay(t.replace(/\D/g, '').slice(0, 2))} inputMode="numeric" /></View>
          <View style={{ flex: 1.3 }}><Field label="Year" value={year} onChangeText={(t) => setYear(t.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" /></View>
        </Row>
        {errors.date_of_birth ? <T variant="small" tone="red">{errors.date_of_birth}</T> : null}
      </Card>
      <Card>
        <Field label="Street address" value={v.address_line1} onChangeText={(t) => set('address_line1', t)} error={errors.address_line1} />
        <Field label="Apartment, unit (optional)" value={v.address_line2} onChangeText={(t) => set('address_line2', t)} />
        <Field label="City" value={v.city} onChangeText={(t) => set('city', t)} error={errors.city} />
        <StatePicker value={v.state || null} onChange={(s) => set('state', s)} />
        <Field label="ZIP code" value={v.zip} onChangeText={(t) => set('zip', t)} inputMode="numeric" error={errors.zip} />
      </Card>
      <Card>
        <Field label={p?.ssn_last4_set ? 'Last 4 of SSN (saved — type to replace)' : 'Last 4 of SSN (optional)'} value={ssn} onChangeText={(t) => setSsn(t.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" secureTextEntry />
        {p?.ssn_last4_set ? <Button label="Remove it from my letters" variant="quiet" onPress={async () => { await api('/profile', { method: 'PUT', body: { ssn_last4: '' } }); await refresh(); }} /> : null}
      </Card>
      {msg ? <Banner tone="red" icon="alert-circle">{msg}</Banner> : null}
    </Screen>
  );
}
