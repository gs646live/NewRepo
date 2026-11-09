// Flow D — cancellation in under 30 seconds: one plain confirmation screen with two equal buttons.
// No discount maze, no "pause instead?", no feedback form before it takes effect. The optional
// "What made you leave?" appears only after cancellation is complete, with Skip.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { openLink } from '@/lib/files';
import { useSession } from '@/lib/session';
import { Banner, Button, Card, Field, Loading, Row, Screen, Stack, T } from '@/components/ui';
import { space } from '@/theme/tokens';

interface Preview { title: string; body: string; within_window: boolean; window_note: string | null }
interface Done { message: string; apple_step: { text: string; url: string } | null; retained_until: string; access_until: string | null }

export default function Cancel() {
  const { refresh } = useSession();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [reasonSent, setReasonSent] = useState(false);

  useEffect(() => {
    api<Preview>('/billing/cancel-preview').then(setPreview).catch((e) => setError(errorMessage(e)));
  }, []);

  if (done) {
    return (
      <Screen testID="cancelled">
        <T variant="title">You’re cancelled</T>
        <Card tone="green" testID="cancel-confirmation">
          <T variant="subheading">{done.message}</T>
          <T variant="small">{done.access_until ? `You keep full access until ${done.access_until}.` : 'You can still view and export everything.'} Your letters, reports, and dispute history stay in your account until {done.retained_until}. We emailed you a confirmation.</T>
        </Card>
        {done.apple_step ? (
          <Banner tone="navy" icon="info" title="One more thing for Apple">
            <Stack gap={space.sm}>
              <T variant="small">{done.apple_step.text}</T>
              <Button label="Open Apple subscription settings" variant="secondary" onPress={() => openLink(done.apple_step!.url)} />
            </Stack>
          </Banner>
        ) : null}
        {!reasonSent ? (
          <Card>
            <T variant="subheading">What made you leave? (optional)</T>
            <Field label="Your answer" value={reason} onChangeText={setReason} multiline maxLength={300} />
            <Row>
              <View style={{ flex: 1 }}><Button label="Send" variant="secondary" disabled={!reason.trim()} onPress={async () => { await api('/billing/cancel-reason', { body: { reason } }).catch(() => {}); setReasonSent(true); }} /></View>
              <View style={{ flex: 1 }}><Button testID="skip-reason" label="Skip" variant="secondary" onPress={() => setReasonSent(true)} /></View>
            </Row>
          </Card>
        ) : null}
        <Button label="Done" onPress={() => router.navigate('/home')} />
      </Screen>
    );
  }

  if (!preview) return error ? <Screen><Banner tone="red" icon="alert-circle">{error}</Banner></Screen> : <Loading />;
  return (
    <Screen testID="cancel">
      <T variant="title">{preview.title}</T>
      <T>{preview.body}</T>
      {preview.window_note ? <Banner tone="green" icon="check-circle">{preview.window_note}</Banner> : null}
      {error ? <Banner tone="red" icon="alert-circle">{error}</Banner> : null}
      <Row style={{ marginTop: space.md }}>
        <View style={{ flex: 1 }}>
          <Button
            testID="confirm-cancel"
            label="Yes, cancel"
            variant="secondary"
            onPress={async () => {
              setError(null);
              try {
                const r = await api<Done>('/billing/cancel', { body: {} });
                setDone(r);
                refresh().catch(() => {});
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Button testID="keep-plan" label="Keep my plan" variant="secondary" onPress={() => router.back()} />
        </View>
      </Row>
    </Screen>
  );
}
