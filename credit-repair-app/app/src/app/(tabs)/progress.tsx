// Screen 7 — Progress: real change over time, only from reports the user uploads and outcomes they
// record. Counters first, chart second, upload always visible. Every number can show its source.
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Share, Pressable, View } from 'react-native';
import { useApi } from '@/lib/hooks';
import { Button, Card, ErrorNote, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { MonthlyBars } from '@/components/signature';
import { space, usePalette } from '@/theme/tokens';

interface Counter { value: number; sources: Array<{ text: string; date: string | null; dispute_id: string }> }
interface Progress {
  counters: { removed: Counter; in_dispute: Counter; letters_sent: Counter };
  removals_by_month: Array<{ month: string; count: number }>;
  empty_state: string | null;
  reports: Array<{ bureau: string; report_date: string | null }>;
  scores: Array<{ bureau: string; score: number; note: string }>;
  share_text: string;
}

function CounterTile({ label, counter, testID }: { label: string; counter: Counter; testID: string }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ flex: 1, minWidth: 150 }}>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`${label}: ${counter.value}. Tap to see where this number comes from.`} onPress={() => setOpen((o) => !o)}
        style={{ backgroundColor: p.surface, borderRadius: 16, padding: space.lg, borderWidth: 1, borderColor: p.border, gap: 2 }}>
        <T variant="figure">{counter.value}</T>
        <T variant="small" tone="secondary">{label}</T>
      </Pressable>
      {open ? (
        <Card tone="muted" style={{ marginTop: space.xs }}>
          {counter.sources.length ? counter.sources.map((s, i) => (
            <Pressable key={`${s.dispute_id}-${i}`} onPress={() => router.push({ pathname: '/dispute/[id]', params: { id: s.dispute_id } })}>
              <T variant="small">{s.text}{s.date ? ` — ${s.date}` : ''}</T>
            </Pressable>
          )) : <T variant="small" tone="secondary">Nothing yet.</T>}
        </Card>
      ) : null}
    </View>
  );
}

export default function ProgressScreen() {
  const { data, error, loading, reload } = useApi<Progress>('/progress');
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  return (
    <Screen testID="progress">
      <Row wrap style={{ alignItems: 'flex-start' }}>
        <CounterTile testID="counter-removed" label="Items removed" counter={data.counters.removed} />
        <CounterTile testID="counter-in-dispute" label="Items still in dispute" counter={data.counters.in_dispute} />
        <CounterTile testID="counter-sent" label="Disputes sent" counter={data.counters.letters_sent} />
      </Row>
      <T variant="small" tone="secondary">Tap a number to see exactly where it comes from. Outcomes are as you recorded them.</T>
      <Button label="Upload a new report" icon="upload" onPress={() => router.push('/upload')} />
      {data.empty_state ? <Card tone="navy"><T>{data.empty_state}</T></Card> : null}
      {data.removals_by_month.length ? (
        <Section title="Removals over time">
          <Card><MonthlyBars data={data.removals_by_month} /></Card>
        </Section>
      ) : null}
      {data.scores.length ? (
        <Section title="Scores printed on your reports">
          {data.scores.map((s) => <T key={s.bureau}>Score shown on your {s.bureau} report: {s.score} <T variant="small" tone="secondary">({s.note})</T></T>)}
          <T variant="small" tone="secondary">We only show a score when your report prints one. We never estimate, average, or predict a score.</T>
        </Section>
      ) : null}
      {data.reports.length ? (
        <Section title="Your latest reports">
          <Stack gap={space.xs}>
            {data.reports.map((r) => <T key={r.bureau} variant="small">{r.bureau}: dated {r.report_date ?? 'unknown'}</T>)}
          </Stack>
          <T variant="small" tone="secondary">A fresh free report from annualcreditreport.com shows what changed. Upload one after each round of outcomes.</T>
        </Section>
      ) : null}
      <Button
        label="Share a progress summary"
        variant="secondary"
        icon="share-2"
        onPress={async () => {
          if (Platform.OS === 'web') {
            if (typeof navigator !== 'undefined' && 'share' in navigator) await navigator.share({ text: data.share_text }).catch(() => {});
            else await (navigator as Navigator).clipboard?.writeText(data.share_text);
          } else await Share.share({ message: data.share_text });
        }}
      />
      <T variant="small" tone="secondary">The summary shares counts only — never account details.</T>
    </Screen>
  );
}
