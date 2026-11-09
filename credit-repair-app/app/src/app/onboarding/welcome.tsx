// Screen 1.1 — Welcome: what the app does, and what it does not.
import { router } from 'expo-router';
import { View } from 'react-native';
import { Button, Card, Icon, Row, Screen, Stack, T } from '@/components/ui';
import { Illustration, StepText } from '@/components/signature';
import { APP_NAME } from '@/lib/config';
import { space } from '@/theme/tokens';

export default function Welcome() {
  return (
    <Screen
      testID="welcome"
      footer={
        <Stack gap={space.sm}>
          <Button testID="get-started" label="Get started" onPress={() => router.push('/onboarding/how-it-works')} />
          <Button label="I already have an account" variant="secondary" onPress={() => router.push('/sign-in')} />
        </Stack>
      }>
      <View style={{ height: space.xl }} />
      <StepText step={1} />
      <Illustration kind="envelope" size={104} />
      <T variant="title">{APP_NAME}</T>
      <T>Dispute letters in your own name, for all three credit bureaus — and a timeline that tracks every deadline and result.</T>
      <Card>
        <Row style={{ alignItems: 'flex-start' }}>
          <Icon name="check-circle" tone="green" />
          <T style={{ flex: 1 }}>We draft letters in your name and track your disputes.</T>
        </Row>
        <Row style={{ alignItems: 'flex-start' }}>
          <Icon name="info" tone="navy" />
          <T style={{ flex: 1 }}>We don’t contact bureaus for you — you sign and mail each letter yourself.</T>
        </Row>
        <Row style={{ alignItems: 'flex-start' }}>
          <Icon name="info" tone="navy" />
          <T style={{ flex: 1 }}>No one can guarantee a deletion or a score increase. Not us, not anyone.</T>
        </Row>
      </Card>
      <T variant="small" tone="secondary">$24.99/month. No setup fee. Your first charge happens only after your first letter is generated.</T>
    </Screen>
  );
}
