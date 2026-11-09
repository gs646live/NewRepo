// Letters tab — Letter Studio overview, including "Ready to mail".
import { router } from 'expo-router';
import { api, errorMessage } from '@/lib/api';
import { openPdf } from '@/lib/files';
import { useApi } from '@/lib/hooks';
import { Badge, Banner, Button, Card, ErrorNote, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { Illustration, MailingChecklist } from '@/components/signature';
import { useState } from 'react';
import { space } from '@/theme/tokens';

interface LetterItem {
  dispute_id: string;
  letter_id: string | null;
  state: 'needs_details' | 'ready_to_mail' | 'mailed';
  exported: boolean;
  item: string;
  recipient: string;
  template: { code: string; title: string };
  strategy_label: string;
  round: number;
  generated_on: string | null;
  mailed_on: string | null;
  missing: Array<{ prompt: string }>;
}

export default function Letters() {
  const { data, error, loading, reload } = useApi<{ letters: LetterItem[]; counts: Record<string, number>; bundle_available: boolean; checklist: Array<{ title: string; items: string[] }> }>('/letters');
  const [bundleError, setBundleError] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const needs = data.letters.filter((l) => l.state === 'needs_details');
  const ready = data.letters.filter((l) => l.state === 'ready_to_mail');
  const mailed = data.letters.filter((l) => l.state === 'mailed');

  const open = (l: LetterItem) =>
    l.letter_id ? router.push({ pathname: '/letter/[id]', params: { id: l.letter_id } }) : router.push({ pathname: '/letter/details/[disputeId]', params: { disputeId: l.dispute_id } });

  if (!data.letters.length) {
    return (
      <Screen testID="letters">
        <Card>
          <Illustration kind="envelope" size={96} />
          <T variant="heading">No letters yet</T>
          <T tone="secondary">When you pick items to dispute, your letters appear here — written in your name, ready to print, sign, and mail.</T>
          <Button label="Pick items to dispute" onPress={() => router.push('/picker')} />
        </Card>
      </Screen>
    );
  }

  return (
    <Screen testID="letters">
      {data.bundle_available ? (
        <Card tone="navy">
          <T variant="subheading">Print everything at once</T>
          <T variant="small">One PDF with a cover sheet listing each letter and its mailing address, plus the mailing checklist.</T>
          <Button
            testID="download-all"
            label="Download all letters (one PDF)"
            icon="download"
            onPress={async () => {
              setBundleError(null);
              try {
                const { url } = await api<{ url: string }>('/letters/bundle', { body: {} });
                await openPdf(url, 'download', 'letters.pdf');
                reload();
              } catch (e) {
                setBundleError(errorMessage(e));
              }
            }}
          />
          {bundleError ? <T variant="small" tone="red">{bundleError}</T> : null}
        </Card>
      ) : null}

      {needs.length ? (
        <Section title="Needs a few details">
          {needs.map((l) => (
            <Card key={l.dispute_id} onPress={() => open(l)} accessibilityLabel={`${l.template.title} to ${l.recipient}`}>
              <T variant="subheading">{l.recipient}</T>
              <T variant="small" tone="secondary">{l.item} · {l.strategy_label}</T>
              {l.missing[0] ? <Banner tone="amber" icon="edit-3">{l.missing[0].prompt}</Banner> : null}
            </Card>
          ))}
        </Section>
      ) : null}

      {ready.length ? (
        <Section title="Ready to mail">
          {ready.map((l) => (
            <Card key={l.letter_id} testID={`letter-${l.letter_id}`} onPress={() => open(l)} accessibilityLabel={`Letter to ${l.recipient}, ready to mail`}>
              <Row style={{ justifyContent: 'space-between' }}>
                <T variant="subheading" style={{ flex: 1 }}>{l.recipient}</T>
                <Badge label={`Letter ${l.template.code}${l.round > 1 ? ` · round ${l.round}` : ''}`} tone="navy" />
              </Row>
              <T variant="small" tone="secondary">{l.item} · {l.strategy_label}</T>
              <T variant="small">{l.exported ? 'Printed or downloaded. Tap “Mark as mailed” once it’s in the mail.' : `Created ${l.generated_on}. No deadline runs until you mail it.`}</T>
            </Card>
          ))}
        </Section>
      ) : null}

      {mailed.length ? (
        <Section title="Mailed">
          {mailed.map((l) => (
            <Card key={l.letter_id} onPress={() => open(l)} tone="muted">
              <T variant="subheading">{l.recipient}</T>
              <T variant="small" tone="secondary">{l.item} · {l.mailed_on ? `mailed ${l.mailed_on}` : 'mailed'}{l.round > 1 ? ` · round ${l.round}` : ''}</T>
            </Card>
          ))}
        </Section>
      ) : null}

      {ready.length ? (
        <Section title="Mailing checklist">
          <Card><MailingChecklist sections={data.checklist} /></Card>
        </Section>
      ) : null}
      <Stack gap={space.sm}><T variant="small" tone="secondary">Every letter is from you, signed by you. We never mail anything on your behalf.</T></Stack>
    </Screen>
  );
}
