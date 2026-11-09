// Screen 1.3 — Eligibility: 18+, own report, US resident (+ state). Georgia is blocked from paid
// signup by default pending counsel's state matrix.
import { router } from 'expo-router';
import { useState } from 'react';
import { api } from '@/lib/api';
import { Banner, Button, Card, Chip, Row, Screen, Stack, T } from '@/components/ui';
import { StatePicker, StepText, stateName } from '@/components/signature';
import { useSession } from '@/lib/session';
import { space } from '@/theme/tokens';

const BLOCKED = ['GA'];

function YesNo({ label, value, onChange, testID }: { label: string; value: boolean | null; onChange: (v: boolean) => void; testID: string }) {
  return (
    <Card>
      <T variant="subheading">{label}</T>
      <Row>
        <Chip testID={`${testID}-yes`} label="Yes" selected={value === true} onPress={() => onChange(true)} />
        <Chip testID={`${testID}-no`} label="No" selected={value === false} onPress={() => onChange(false)} />
      </Row>
    </Card>
  );
}

export default function Eligibility() {
  const { eligibility, setEligibility, session, refresh } = useSession();
  const [e, setE] = useState(eligibility);
  const update = (patch: Partial<typeof e>) => setE((x) => ({ ...x, ...patch }));
  const stop =
    e.is_adult === false
      ? 'You need to be 18 or older to use this app.'
      : e.own_report === false
      ? 'This app is only for your own credit report. To help a family member, they can sign up with their own account.'
      : e.us_resident === false
      ? 'For now, this app is only available to people who live in the United States.'
      : null;
  const blocked = !!e.state && BLOCKED.includes(e.state);
  const ready = e.is_adult === true && e.own_report === true && e.us_resident === true && !!e.state && !blocked;

  return (
    <Screen
      footer={
        <Button
          testID="eligibility-continue"
          label="Continue"
          disabled={!ready}
          onPress={async () => {
            setEligibility(e);
            if (session) {
              // Signed-in user finishing sign-up on a new device: save it now.
              await api('/profile', { method: 'PUT', body: { eligibility: e } });
              await refresh();
            }
            router.push('/onboarding/account');
          }}
        />
      }>
      <StepText step={3} />
      <T variant="title">A few quick questions</T>
      <YesNo testID="adult" label="Are you 18 or older?" value={e.is_adult} onChange={(v) => update({ is_adult: v })} />
      <YesNo testID="own" label="Is this your own credit report?" value={e.own_report} onChange={(v) => update({ own_report: v })} />
      <YesNo testID="us" label="Do you live in the United States?" value={e.us_resident} onChange={(v) => update({ us_resident: v })} />
      {e.us_resident ? (
        <Card>
          <StatePicker testID="state" label="Which state do you live in?" value={e.state} onChange={(s) => update({ state: s })} />
        </Card>
      ) : null}
      {stop ? <Banner tone="muted" icon="info" title="We can’t help with this one">{stop}</Banner> : null}
      {blocked ? (
        <Banner tone="amber" icon="map-pin" title={`Not available in ${stateName(e.state)} yet`}>
          <Stack gap={space.xs}>
            <T variant="small">State law in {stateName(e.state)} limits who can charge for credit services, so we can’t offer paid plans there until our lawyers confirm a lawful way to do it.</T>
            <T variant="small">You can still dispute errors yourself for free by writing to each bureau directly.</T>
          </Stack>
        </Banner>
      ) : null}
    </Screen>
  );
}
