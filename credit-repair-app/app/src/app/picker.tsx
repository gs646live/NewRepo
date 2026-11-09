// Screen 4 — Item Picker: item by item, a recommended strategy and a plain-English reason. Nothing
// is pre-selected. The honesty banner stays at the top; the footer shows the letter count.
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Badge, Banner, Button, Card, CheckThis, Checkbox, Chip, ErrorNote, Loading, Row, Screen, Stack, T } from '@/components/ui';
import { space } from '@/theme/tokens';

interface Option { strategy: string; label: string; tradeoff: string; letters: number }
interface PickerItem {
  key: string;
  title: string;
  subtitle: string;
  category_label: string;
  status_text: string | null;
  bureaus: string[];
  cross_bureau_note: string | null;
  dimmed: boolean;
  prioritized: boolean;
  check_needed: boolean;
  requires_support: boolean;
  in_progress: Array<{ strategy: string; status: string }>;
  recommendation: { strategy: string | null; label: string; then: string | null; why: string; reason_code: string | null };
  options: Option[];
  reasons: Array<{ code: string; label: string }>;
}

// Selections persist while the app is open ("save selection and exit").
const saved: Record<string, { strategy: string; reason: string | null }> = {};

export default function Picker() {
  const { refresh } = useSession();
  const { data, error, loading, reload } = useApi<{ banner: string; items: PickerItem[] }>('/picker');
  const [sel, setSel] = useState<Record<string, { strategy: string; reason: string | null }>>(() => ({ ...saved }));
  const [why, setWhy] = useState<Record<string, boolean>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);

  const update = (next: typeof sel) => {
    Object.keys(saved).forEach((k) => delete saved[k]);
    Object.assign(saved, next);
    setSel(next);
  };

  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const chosen = data.items.filter((i) => sel[i.key]);
  const letters = chosen.reduce((n, i) => n + (i.options.find((o) => o.strategy === sel[i.key].strategy)?.letters ?? 1), 0);

  const draft = async () => {
    setSubmitError(null);
    try {
      const result = await api<{ disputes: Array<{ dispute_id: string; letter_id: string | null }>; purchase_required: boolean }>('/picker/draft', {
        body: { selections: chosen.map((i) => ({ group_key: i.key, strategy: sel[i.key].strategy, reason_code: sel[i.key].reason })) },
      });
      update({});
      await refresh();
      const first = result.disputes.find((d) => d.letter_id);
      if (first?.letter_id) router.replace({ pathname: '/letter/[id]', params: { id: first.letter_id, from: 'picker' } });
      else router.replace('/letters');
    } catch (e) {
      setSubmitError(errorMessage(e));
    }
  };

  return (
    <Screen
      testID="picker"
      footer={
        <Stack gap={space.sm}>
          {submitError ? <Banner tone="red" icon="alert-circle">{submitError}</Banner> : null}
          <T center variant="small" testID="picker-count">
            {chosen.length} {chosen.length === 1 ? 'item' : 'items'} selected · {letters} {letters === 1 ? 'letter' : 'letters'} will be created
          </T>
          <Button testID="draft-letters" label="Draft my letters →" disabled={!chosen.length} onPress={draft} />
        </Stack>
      }>
      <Banner tone="navy" icon="shield">{data.banner}</Banner>
      {!data.items.length ? <T tone="secondary">No items to dispute right now. Upload another bureau’s report, or check the analysis screen.</T> : null}
      {data.items.map((item) => {
        const s = sel[item.key];
        const selectable = !item.check_needed && !item.requires_support && item.options.length > 0;
        const strategy = s?.strategy ?? item.recommendation.strategy ?? item.options[0]?.strategy;
        const overriding = s && s.strategy !== item.recommendation.strategy;
        return (
          <Card key={item.key} style={item.dimmed ? { opacity: 0.65 } : undefined} testID={`pick-${item.key}`}>
            <Row style={{ alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <Checkbox
                  testID={`select-${item.key}`}
                  label={item.title}
                  description={[item.subtitle, item.category_label].filter(Boolean).join(' · ')}
                  checked={!!s}
                  disabled={!selectable}
                  onChange={(v) => {
                    const next = { ...sel };
                    if (v && strategy) next[item.key] = { strategy, reason: item.recommendation.reason_code };
                    else delete next[item.key];
                    update(next);
                  }}
                />
              </View>
            </Row>
            <Row wrap>
              {item.bureaus.map((b) => <Badge key={b} label={b} tone="muted" />)}
              {item.prioritized ? <Badge label="You don’t recognize this" tone="navy" icon="flag" /> : null}
              {item.in_progress.length ? <Badge label="Already in progress" tone="green" icon="clock" /> : null}
            </Row>
            {item.check_needed ? (
              <Stack gap={space.sm}>
                <CheckThis />
                <T variant="small">Some details on this item were hard to read. Check them against your report first.</T>
                <Button label="Check the details" variant="secondary" onPress={() => router.push('/analysis')} />
              </Stack>
            ) : null}
            {item.requires_support ? (
              <Banner tone="navy" icon="message-circle" title="These are complex. Talk to our support team before disputing.">
                <Button label="Message support" variant="secondary" onPress={() => router.push({ pathname: '/support/new', params: { topic: 'complex_item' } })} />
              </Banner>
            ) : null}
            {!item.requires_support ? (
              <View style={{ gap: space.xs }}>
                <Row style={{ justifyContent: 'space-between' }} wrap>
                  <T variant="small" style={{ fontWeight: '600' }}>Recommended: {item.recommendation.label}{item.recommendation.then ? `, then ${item.recommendation.then.toLowerCase()} if needed` : ''}</T>
                  <Button label={why[item.key] ? 'Hide why' : 'Why?'} variant="quiet" full={false} onPress={() => setWhy({ ...why, [item.key]: !why[item.key] })} />
                </Row>
                {why[item.key] ? <T variant="small" tone="secondary">{item.recommendation.why}</T> : null}
              </View>
            ) : null}
            {s ? (
              <Stack gap={space.sm}>
                {item.options.length > 1 ? (
                  <>
                    <T variant="small" style={{ fontWeight: '600' }}>Letter type</T>
                    <Row wrap>
                      {item.options.map((o) => (
                        <Chip key={o.strategy} label={o.label} selected={s.strategy === o.strategy} onPress={() => update({ ...sel, [item.key]: { strategy: o.strategy, reason: s.reason ?? item.recommendation.reason_code } })} />
                      ))}
                    </Row>
                    {overriding ? <T variant="small" tone="secondary">{item.options.find((o) => o.strategy === s.strategy)?.tradeoff}</T> : null}
                  </>
                ) : null}
                {s.strategy === 'inaccuracy_dispute' ? (
                  <>
                    <T variant="small" style={{ fontWeight: '600' }}>What’s wrong with it?</T>
                    <Row wrap>
                      {item.reasons.map((r) => (
                        <Chip key={r.code} testID={`reason-${item.key}-${r.code}`} label={r.label} selected={(s.reason ?? 'inaccurate') === r.code} onPress={() => update({ ...sel, [item.key]: { ...s, reason: r.code } })} />
                      ))}
                    </Row>
                    <T variant="small" tone="secondary">You’ll confirm the exact wording in your own words before printing.</T>
                  </>
                ) : null}
                {item.cross_bureau_note && s.strategy === 'inaccuracy_dispute' ? <T variant="small" tone="secondary">{item.cross_bureau_note}</T> : null}
              </Stack>
            ) : null}
          </Card>
        );
      })}
    </Screen>
  );
}
