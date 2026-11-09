// A support conversation. Staff appear with their name and initials — a person, never a mascot.
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Button, Card, ErrorNote, Field, Loading, Row, Screen, Stack, T } from '@/components/ui';
import { space, usePalette } from '@/theme/tokens';

interface Thread {
  thread: { id: string; subject: string; status: string };
  messages: Array<{ id: string; author_type: 'user' | 'staff' | 'system'; author_name: string; body: string; at: string }>;
  hours: { label: string; responseTarget: string };
}

function Initials({ name }: { name: string }) {
  const p = usePalette();
  const letters = name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  return (
    <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: p.navy, alignItems: 'center', justifyContent: 'center' }}>
      <T variant="small" tone="onNavy" style={{ fontWeight: '700' }}>{letters}</T>
    </View>
  );
}

export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<Thread>(`/support/threads/${id}`);
  const [text, setText] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  return (
    <Screen
      testID="thread"
      footer={
        <Stack gap={space.sm}>
          <Field label="Reply" value={text} onChangeText={setText} multiline maxLength={4000} />
          {sendError ? <T variant="small" tone="red">{sendError}</T> : null}
          <Button label="Send" icon="send" disabled={!text.trim()} onPress={async () => {
            setSendError(null);
            try {
              await api(`/support/threads/${id}/messages`, { body: { body: text } });
              setText('');
              reload();
            } catch (e) {
              setSendError(errorMessage(e));
            }
          }} />
        </Stack>
      }>
      <T variant="heading">{data.thread.subject}</T>
      <T variant="small" tone="secondary">{data.hours.responseTarget}</T>
      {data.messages.map((m) => (
        <Card key={m.id} tone={m.author_type === 'user' ? 'surface' : m.author_type === 'staff' ? 'navy' : 'muted'}>
          <Row>
            {m.author_type === 'staff' ? <Initials name={m.author_name} /> : null}
            <Stack gap={0} style={{ flex: 1 }}>
              <T variant="small" style={{ fontWeight: '700' }}>{m.author_type === 'staff' ? `${m.author_name} · Support team` : m.author_name}</T>
              <T variant="small" tone="secondary">{m.at}</T>
            </Stack>
          </Row>
          <T>{m.body}</T>
        </Card>
      ))}
    </Screen>
  );
}
