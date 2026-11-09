// Screen 1.8 — The plan. Price, billing timing, and the cancel path are on this screen itself —
// not behind a "details" link. No setup fee, no first-work fee, ever.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';
import { Banner, Button, Card, Icon, Row, Screen, Stack, T } from '@/components/ui';
import { StepText } from '@/components/signature';
import { space } from '@/theme/tokens';

const POINTS = [
  'All three bureaus — Equifax, Experian, and TransUnion.',
  'Unlimited letters in your name. No per-letter fees.',
  'Every deadline tracked, with reminders and round-2 letters.',
  'A real person to message in the app.',
];

export default function Plan() {
  const { me, refresh } = useSession();
  const [error, setError] = useState<string | null>(null);
  const [provider, setProvider] = useState<'test' | 'revenuecat'>('test');
  useEffect(() => {
    api<{ billing_provider: 'test' | 'revenuecat' }>('/config').then((c) => setProvider(c.billing_provider)).catch(() => {});
  }, []);
  const blocked = me?.onboarding.blocked_state;
  return (
    <Screen
      footer={
        <>
          {error ? <Banner tone="red" icon="alert-circle">{error}</Banner> : null}
          <Button
            testID="start-plan"
            label="Start my plan — $24.99/month"
            disabled={blocked}
            onPress={async () => {
              setError(null);
              try {
                await api('/onboarding/plan', { body: {} });
                await refresh();
                router.replace('/upload');
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          />
        </>
      }>
      <StepText step={8} />
      <T variant="title">Tracking Plan</T>
      <Card>
        <T variant="figure">$24.99<T variant="heading" tone="secondary">/month</T></T>
        <T variant="subheading">No setup fee, no first-work fee — ever.</T>
        <T>You are not charged today. Your first charge happens only after your first letter is generated. If you sign up and never upload a report, you never pay.</T>
        <T>After that, $24.99 is charged on the same day each month, for the month just provided.</T>
      </Card>
      <Card>
        <Stack gap={space.sm}>
          {POINTS.map((pt) => (
            <Row key={pt} style={{ alignItems: 'flex-start' }}>
              <Icon name="check" tone="green" />
              <T style={{ flex: 1 }}>{pt}</T>
            </Row>
          ))}
        </Stack>
      </Card>
      <Card tone="navy">
        <T variant="subheading">Cancel anytime in the app</T>
        <T>More → Billing → Cancel subscription. Under 30 seconds, no phone call.</T>
      </Card>
      {provider === 'revenuecat' ? (
        <T variant="small" tone="secondary">Payment is through Apple. You’ll confirm the subscription with Apple once your first letter is ready — not before.</T>
      ) : (
        <Banner tone="muted" icon="info">Test mode: no real payment is taken. Production billing runs through Apple In-App Purchase.</Banner>
      )}
      {blocked ? <Banner tone="amber" icon="map-pin">Paid plans aren’t available in your state yet.</Banner> : null}
    </Screen>
  );
}
