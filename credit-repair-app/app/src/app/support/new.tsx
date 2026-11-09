// New support conversation. The user can attach a specific dispute, letter, or report so support
// sees that reference — not the user's whole report.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { Badge, Banner, Button, Chip, Field, Row, Screen, T } from '@/components/ui';

const TOPICS = [
  ['general', 'Something else'],
  ['dispute', 'A dispute or letter'],
  ['billing', 'Billing'],
  ['cancellation', 'Cancelling'],
  ['parsing', 'My report didn’t read right'],
  ['complex_item', 'Bankruptcy, foreclosure, repossession'],
  ['identity_theft', 'Identity theft'],
  ['court_notice', 'A collector is suing me / court notice'],
] as const;

export default function NewThread() {
  const params = useLocalSearchParams<{ topic?: string; dispute_id?: string; letter_id?: string; report_id?: string; tradeline_id?: string }>();
  const [topic, setTopic] = useState(params.topic || 'general');
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);
  const attached = params.dispute_id ? 'This dispute' : params.letter_id ? 'This letter' : params.report_id ? 'The report file you uploaded' : params.tradeline_id ? 'This item from your report' : null;
  return (
    <Screen
      footer={
        <Button
          testID="send-message"
          label="Send"
          icon="send"
          disabled={!body.trim()}
          onPress={async () => {
            setError(null);
            try {
              const r = await api<{ id: string }>('/support/threads', {
                body: { topic, body, dispute_id: params.dispute_id || undefined, letter_id: params.letter_id || undefined, report_id: params.report_id || undefined, tradeline_id: params.tradeline_id || undefined },
              });
              router.replace({ pathname: '/support/[id]', params: { id: r.id } });
            } catch (e) {
              setError(errorMessage(e));
            }
          }}
        />
      }>
      <T variant="title">Message a person</T>
      <T tone="secondary">A real person on our team reads every message. We aim to reply within 1 business day.</T>
      {topic === 'court_notice' ? <Banner tone="amber" icon="alert-triangle">If you were served with court papers, respond to the court by its deadline and talk to an attorney. We’ll still help you here.</Banner> : null}
      <T variant="small" style={{ fontWeight: '600' }}>What’s it about?</T>
      <Row wrap>{TOPICS.map(([k, l]) => <Chip key={k} label={l} selected={topic === k} onPress={() => setTopic(k)} />)}</Row>
      {attached ? <Badge label={`Attached: ${attached}`} tone="navy" icon="paperclip" /> : null}
      <Field testID="support-body" label="Your message" multiline value={body} onChangeText={setBody} maxLength={4000} />
      {error ? <Banner tone="red" icon="alert-circle">{error}</Banner> : null}
    </Screen>
  );
}
