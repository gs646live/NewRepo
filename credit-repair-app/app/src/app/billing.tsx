// Screen 8 — Billing: everything about money in one place. Looks like a receipt, not a sales page.
// The Cancel button sits on this screen at the same visual weight as every other action.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { openLink, openPdf } from '@/lib/files';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Badge, Banner, Button, Card, Divider, ErrorNote, Field, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { space } from '@/theme/tokens';

interface Billing {
  plan: { name: string; price_label: string; provider: string | null; test_mode: boolean };
  status: { code: string; label: string } | null;
  first_charge: { charged: boolean; label: string } | null;
  next_charge: { label: string | null; note?: string } | null;
  three_day_window: { open: boolean; ends_label?: string; text?: string };
  charges: Array<{ id: string; date: string; amount: string; period: string; status: string; note: string | null }>;
  fixed_line: string;
  guarantee: { terms: string[]; eligible: boolean; missing: string[]; window_ends: string | null; claim: { filed: string; outcome: string | null; note: string | null } | null };
  documents: Array<{ type: string; title: string; signed: string | null }>;
  payment_method: { text: string; manage_url: string | null };
  cancel: { available: boolean; access_until?: string | null };
  resubscribe: { available: boolean; needs_contract?: boolean };
}

export default function BillingScreen() {
  const { refresh } = useSession();
  const { data, error, loading, reload } = useApi<Billing>('/billing');
  const [claimNote, setClaimNote] = useState('');
  const [claimOpen, setClaimOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;

  const doc = async (type: string, action: 'view' | 'download') => {
    if (action === 'view') return router.push({ pathname: '/legal/[type]', params: { type } });
    const { url } = await api<{ url: string }>(`/legal/${type}/link`, { body: {} });
    await openPdf(url, 'download', `${type}.pdf`);
  };

  return (
    <Screen testID="billing">
      <Card testID="plan-card">
        <Row style={{ justifyContent: 'space-between' }} wrap>
          <T variant="heading">{data.plan.name} — {data.plan.price_label}</T>
          {data.status ? <Badge label={data.status.label} tone={data.status.code === 'cancelled' || data.status.code === 'refunded' ? 'muted' : 'green'} /> : null}
        </Row>
        {data.next_charge ? <T>Next charge: <T style={{ fontWeight: '700' }}>{data.next_charge.label ?? data.next_charge.note}</T></T> : null}
        {data.first_charge ? <T variant="small">{data.first_charge.label}</T> : null}
        <Divider />
        <T variant="small" style={{ fontWeight: '600' }}>{data.fixed_line}</T>
        {data.plan.test_mode ? <T variant="small" tone="secondary">Test mode — no real payment method is charged.</T> : null}
      </Card>

      {data.three_day_window.open ? (
        <Banner testID="three-day-window" tone="green" icon="calendar">{data.three_day_window.text}</Banner>
      ) : null}

      {data.cancel.available ? (
        <Button testID="cancel-subscription" label="Cancel subscription" variant="secondary" icon="x-circle" onPress={() => router.push('/cancel')} />
      ) : data.status?.code === 'cancelled' || data.status?.code === 'refunded' ? (
        <Card tone="muted">
          <T variant="subheading">Your plan is cancelled</T>
          {data.cancel.access_until ? <T variant="small">You keep full access until {data.cancel.access_until}.</T> : <T variant="small">You can view and export your letters, reports, and history for 12 months.</T>}
          {data.resubscribe.available ? (
            <Button label="Restart my plan" variant="secondary" onPress={async () => {
              if (data.resubscribe.needs_contract) return router.push('/onboarding/contract');
              try {
                await api('/billing/resubscribe', { body: {} });
                await refresh();
                reload();
              } catch (e) {
                setMsg(errorMessage(e));
              }
            }} />
          ) : null}
        </Card>
      ) : null}

      <Section title="Charge history">
        <Card>
          {!data.charges.length ? <T variant="small" tone="secondary">No charges yet.</T> : null}
          {data.charges.map((c) => (
            <View key={c.id} style={{ gap: 2, paddingVertical: space.xs }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <T>{c.date}</T>
                <T style={{ fontWeight: '700', textDecorationLine: c.status === 'refunded' ? 'line-through' : 'none' }}>{c.amount}</T>
              </Row>
              <T variant="small" tone="secondary">For {c.period}{c.status !== 'succeeded' ? ` · ${c.status}` : ''}</T>
              {c.note ? <T variant="small" tone="green">{c.note}</T> : null}
            </View>
          ))}
        </Card>
      </Section>

      <Section title="Your contract and rights">
        {data.documents.map((d) => (
          <Card key={d.type}>
            <T variant="subheading">{d.title}</T>
            {d.signed ? <T variant="small" tone="secondary">{d.signed}</T> : null}
            <Row>
              <View style={{ flex: 1 }}><Button label="View" variant="secondary" onPress={() => doc(d.type, 'view')} /></View>
              <View style={{ flex: 1 }}><Button label="Download" variant="secondary" icon="download" onPress={() => doc(d.type, 'download')} /></View>
            </Row>
          </Card>
        ))}
      </Section>

      <Section title="Payment method">
        <Card>
          <T variant="small">{data.payment_method.text}</T>
          {data.payment_method.manage_url ? <Button label="Manage in Apple settings" variant="secondary" icon="external-link" onPress={() => openLink(data.payment_method.manage_url!)} /> : null}
        </Card>
      </Section>

      <Section title="90-day guarantee">
        <Card>
          {data.guarantee.terms.map((t) => <T key={t} variant="small">{t}</T>)}
          {data.guarantee.window_ends ? <T variant="small" style={{ fontWeight: '600' }}>Your guarantee window ends {data.guarantee.window_ends}.</T> : null}
          {data.guarantee.claim ? (
            <Banner tone="navy" icon="clock" title={`Request filed ${data.guarantee.claim.filed}`}>
              {data.guarantee.claim.outcome === 'approved_refund' ? 'Approved — your refund is being processed.' : data.guarantee.claim.outcome === 'denied_with_explanation' ? data.guarantee.claim.note ?? 'Not approved.' : 'A person is reviewing it and will reply within 1 business day.'}
            </Banner>
          ) : data.guarantee.eligible ? (
            claimOpen ? (
              <Stack gap={space.sm}>
                <Field label="Anything you want us to know? (optional)" multiline value={claimNote} onChangeText={setClaimNote} />
                <Button label="Send my refund request" onPress={async () => {
                  try {
                    await api('/billing/guarantee', { body: { note: claimNote } });
                    setClaimOpen(false);
                    reload();
                  } catch (e) {
                    setMsg(errorMessage(e));
                  }
                }} />
              </Stack>
            ) : (
              <Button label="Request a guarantee refund" variant="secondary" onPress={() => setClaimOpen(true)} />
            )
          ) : (
            <Stack gap={4}>
              <T variant="small" tone="secondary">To use the guarantee:</T>
              {data.guarantee.missing.map((m) => <T key={m} variant="small" tone="secondary">• {m}</T>)}
            </Stack>
          )}
        </Card>
      </Section>
      {msg ? <Banner tone="red" icon="alert-circle">{msg}</Banner> : null}
    </Screen>
  );
}
