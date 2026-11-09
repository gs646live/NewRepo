// Screen 3 — Report Analysis: what is on the report and what may be hurting it, in plain English.
// No score estimate, no prediction. A letter can never be generated from an unchecked
// low-confidence field — the user confirms or corrects it here first.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Badge, Banner, Button, Card, CheckThis, ErrorNote, Field, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { space } from '@/theme/tokens';

interface FieldRow { key: string; label: string; value: string; confidence: number; check: boolean; corrected: boolean }
interface Tradeline { id: string; bureau: string; bureau_name: string; review_status: string; fields: FieldRow[]; personal_value: string | null; check_needed: boolean }
interface Item {
  key: string;
  category: string;
  category_label: string;
  title: string;
  subtitle: string | null;
  is_negative: boolean;
  personal_kind: string | null;
  bureaus: string[];
  review_status: string;
  check_needed: boolean;
  requires_support: boolean;
  tradelines: Tradeline[];
}
interface Analysis {
  bureaus: Array<{ bureau: string; name: string; report_date: string | null; total_accounts: number; negative_count: number }>;
  summary: { negative_items: number; reports: number; text: string | null };
  items: Item[];
  scores: Array<{ bureau: string; score: number; note: string }>;
  education: string;
}

const EDITABLE = ['creditor_name', 'collector_name', 'account_number_masked', 'status_text', 'balance', 'date_opened', 'date_of_first_delinquency'];

function ItemCard({ item, onChange }: { item: Item; onChange: () => void }) {
  const [open, setOpen] = useState(item.check_needed);
  const [editing, setEditing] = useState<{ tradeline: string; key: string; label: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const accurate = item.review_status === 'marked_accurate';
  const notMine = item.review_status === 'marked_not_recognized';
  const first = item.tradelines[0];
  const status = first.fields.find((f) => f.key === 'status_text')?.value;
  const balance = first.fields.find((f) => f.key === 'balance')?.value;

  const mark = async (review_status: string) => {
    setError(null);
    try {
      await api(`/tradelines/${first.id}`, { method: 'PATCH', body: { review_status, apply_to_group: true } });
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const confirmAll = async () => {
    setError(null);
    try {
      for (const t of item.tradelines) await api(`/tradelines/${t.id}`, { method: 'PATCH', body: { review_status: 'confirmed' } });
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    }
  };
  const saveEdit = async () => {
    if (!editing) return;
    setError(null);
    try {
      await api(`/tradelines/${editing.tradeline}`, { method: 'PATCH', body: { corrections: { [editing.key]: editing.value } } });
      setEditing(null);
      onChange();
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <Card style={accurate ? { opacity: 0.6 } : undefined} testID={`item-${item.key}`}>
      <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <Stack gap={2} style={{ flex: 1 }}>
          <T variant="subheading">{item.title}</T>
          {item.subtitle ? <T variant="small" tone="secondary">{item.subtitle}</T> : null}
          {status || balance ? <T variant="small">{[status, balance && `balance ${balance}`].filter(Boolean).join(' · ')}</T> : null}
        </Stack>
        {item.check_needed ? <CheckThis /> : null}
      </Row>
      <Row wrap>
        {item.bureaus.map((b) => <Badge key={b} label={b} tone="muted" />)}
        {notMine ? <Badge label="You don’t recognize this" tone="navy" icon="flag" /> : null}
        {accurate ? <Badge label="You marked this accurate" tone="muted" icon="check" /> : null}
      </Row>
      {item.requires_support ? (
        <Banner tone="navy" icon="message-circle" title="These are complex">
          <Stack gap={space.sm}>
            <T variant="small">Bankruptcies, foreclosures, and repossessions need a conversation before disputing. A person on our team can look at it with you.</T>
            <Button label="Talk to support" variant="secondary" onPress={() => router.push({ pathname: '/support/new', params: { topic: 'complex_item', tradeline_id: first.id } })} />
          </Stack>
        </Banner>
      ) : null}
      <Button label={open ? 'Hide details' : 'Show all details'} variant="quiet" icon={open ? 'chevron-up' : 'chevron-down'} onPress={() => setOpen((o) => !o)} />
      {open ? (
        <Stack gap={space.md}>
          {item.tradelines.map((t) => (
            <View key={t.id} style={{ gap: space.xs }}>
              {item.tradelines.length > 1 ? <T variant="small" style={{ fontWeight: '700' }}>As shown by {t.bureau_name}</T> : null}
              {t.personal_value ? <T>{t.personal_value}</T> : null}
              {t.fields.map((f) => (
                <Row key={f.key} style={{ justifyContent: 'space-between', alignItems: 'flex-start' }} wrap>
                  <T variant="small" tone="secondary" style={{ width: 140 }}>{f.label}</T>
                  <View style={{ flex: 1, gap: 2, minWidth: 140 }}>
                    <T variant="small" style={{ fontWeight: '600' }}>{f.value}{f.corrected ? ' (you corrected this)' : ''}</T>
                    {f.check ? <CheckThis /> : null}
                    {EDITABLE.includes(f.key) && !item.requires_support ? (
                      <Button label="Correct" variant="quiet" full={false} onPress={() => setEditing({ tradeline: t.id, key: f.key, label: f.label, value: f.value.replace(/^ending in /, '') })} />
                    ) : null}
                  </View>
                </Row>
              ))}
            </View>
          ))}
          {editing ? (
            <Card tone="muted">
              <Field label={`Correct “${editing.label}” to match your report`} value={editing.value} onChangeText={(v) => setEditing({ ...editing, value: v })} hint={editing.key.includes('date') ? 'Use MM/DD/YYYY or MM/YYYY.' : undefined} />
              <Row>
                <View style={{ flex: 1 }}><Button label="Save" onPress={saveEdit} /></View>
                <View style={{ flex: 1 }}><Button label="Cancel" variant="secondary" onPress={() => setEditing(null)} /></View>
              </Row>
            </Card>
          ) : null}
          {item.check_needed ? (
            <Button testID={`confirm-${item.key}`} label="These details match my report" variant="secondary" icon="check" onPress={confirmAll} />
          ) : null}
        </Stack>
      ) : null}
      {!item.requires_support ? (
        <Row wrap>
          {item.category === 'personal_info_error' ? (
            notMine
              ? <Button label="Undo" variant="quiet" full={false} onPress={() => mark('unreviewed')} />
              : <Button testID={`not-mine-${item.key}`} label={item.personal_kind === 'address' ? 'I never lived here' : item.personal_kind === 'employer' ? 'I never worked here' : 'This isn’t me'} variant="secondary" full={false} onPress={() => mark('marked_not_recognized')} />
          ) : (
            <>
              {notMine || accurate ? (
                <Button label="Undo" variant="quiet" full={false} onPress={() => mark('unreviewed')} />
              ) : (
                <>
                  <Button testID={`not-mine-${item.key}`} label="I don’t recognize this" variant="secondary" full={false} onPress={() => mark('marked_not_recognized')} />
                  <Button label="This is accurate" variant="quiet" full={false} onPress={() => mark('marked_accurate')} />
                </>
              )}
            </>
          )}
        </Row>
      ) : null}
      {error ? <T variant="small" tone="red">{error}</T> : null}
    </Card>
  );
}

export default function AnalysisScreen() {
  const { data, error, loading, reload } = useApi<Analysis>('/analysis');
  if (loading) return <Loading label="Reading your report…" />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const negatives = data.items.filter((i) => i.is_negative && i.category !== 'personal_info_error');
  const groups = [...new Set(negatives.map((i) => i.category_label))];
  const personal = data.items.filter((i) => i.category === 'personal_info_error');

  return (
    <Screen
      testID="analysis"
      footer={negatives.length ? <Button testID="to-picker" label="Pick items to dispute →" onPress={() => router.push('/picker')} /> : <Button label="Upload a report" onPress={() => router.push('/upload')} />}>
      {data.bureaus.filter((b) => b.report_date).map((b) => (
        <Row key={b.bureau} style={{ justifyContent: 'space-between' }}>
          <T variant="subheading">{b.name}</T>
          <T variant="small" tone="secondary">{b.report_date} · {b.total_accounts} accounts · {b.negative_count} flagged</T>
        </Row>
      ))}
      {data.summary.text ? <Card tone="navy"><T variant="heading">{data.summary.text}</T></Card> : null}
      {data.scores.map((s) => (
        <T key={s.bureau} variant="small" tone="secondary">Score shown on your {s.bureau} report: {s.score} ({s.note}).</T>
      ))}
      {groups.map((g) => (
        <Section key={g} title={g}>
          {negatives.filter((i) => i.category_label === g).map((i) => <ItemCard key={i.key} item={i} onChange={reload} />)}
        </Section>
      ))}
      {personal.length ? (
        <Section title="Personal information on your report">
          <T variant="small" tone="secondary">Check these. A name you’ve never used, an address you never lived at, or an employer you never worked for can be disputed as inaccurate.</T>
          {personal.map((i) => <ItemCard key={i.key} item={i} onChange={reload} />)}
        </Section>
      ) : null}
      <Card tone="muted">
        <T variant="small">{data.education}</T>
      </Card>
    </Screen>
  );
}
