// More: Support first ("talk to a person" is a marketed feature, not buried), then Billing,
// Settings, Legal documents, Help.
import { router } from 'expo-router';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Button, Card, ListRow, Row, Screen, Section, Stack, T } from '@/components/ui';
import { Illustration } from '@/components/signature';
import { space } from '@/theme/tokens';

export default function More() {
  const { signOut, me } = useSession();
  const { data } = useApi<{ hours: { label: string; responseTarget: string } }>('/support');
  return (
    <Screen testID="more">
      <Card tone="navy">
        <Row style={{ gap: space.md }}>
          <Illustration kind="chat" size={64} />
          <Stack gap={2} style={{ flex: 1 }}>
            <T variant="heading">Talk to a person</T>
            <T variant="small">{data?.hours.responseTarget ?? 'A person aims to reply within 1 business day.'}</T>
            {data ? <T variant="small" tone="secondary">Hours: {data.hours.label}</T> : null}
          </Stack>
        </Row>
        <Button testID="message-support" label="Message support" icon="message-circle" onPress={() => router.push('/support/new')} />
        <Button label="Your conversations & help articles" variant="secondary" onPress={() => router.push('/support')} />
      </Card>
      <Section title="Account">
        <Card style={{ paddingVertical: 0 }}>
          <ListRow testID="open-billing" icon="credit-card" label="Billing" detail="Plan, charges, guarantee, cancel" onPress={() => router.push('/billing')} />
          <ListRow icon="settings" label="Settings" detail="Your details, reminders, export, delete" onPress={() => router.push('/settings')} />
          <ListRow icon="file" label="Legal documents" detail="Your contract and your rights disclosure" onPress={() => router.push('/legal/contract')} />
          <ListRow icon="book-open" label="Help articles" onPress={() => router.push('/support')} />
        </Card>
      </Section>
      <T variant="small" tone="secondary">Signed in as {me?.user.email}</T>
      <Button label="Sign out" variant="quiet" onPress={async () => { await signOut(); router.replace('/'); }} />
    </Screen>
  );
}
