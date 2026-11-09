// Screen 1.7 — 3-day cancellation notice with the exact calendar deadline.
import { router } from 'expo-router';
import { api } from '@/lib/api';
import { STEP_ROUTES, useSession } from '@/lib/session';
import { Button, Card, Screen, T } from '@/components/ui';
import { Illustration } from '@/components/signature';

export default function CancellationNotice() {
  const { me, refresh } = useSession();
  const deadline = (me?.onboarding as { cancel_deadline_label?: string } | undefined)?.cancel_deadline_label;
  return (
    <Screen
      footer={
        <Button
          testID="notice-continue"
          label="Continue"
          onPress={async () => {
            await api('/onboarding/notice-seen', { body: {} });
            const next = await refresh();
            router.replace((STEP_ROUTES[next?.onboarding.next_step ?? 'plan'] ?? '/onboarding/plan') as never);
          }}
        />
      }>
      <Illustration kind="calendar" size={96} />
      <T variant="title">You can change your mind</T>
      <Card tone="green">
        <T variant="subheading">Cancel for any reason within 3 business days and owe nothing.</T>
        {deadline ? <T testID="cancel-deadline">Your deadline: {deadline}.</T> : null}
      </Card>
      <T>After that, you can cancel anytime in two taps — More → Billing → Cancel subscription. No phone call, no questions first.</T>
      <T variant="small" tone="secondary">Business days don’t include Sundays or federal holidays.</T>
    </Screen>
  );
}
