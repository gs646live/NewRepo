// Screen 6 — Dispute Tracker: what did I send, when, when must they answer, what happened.
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { openPdf } from '@/lib/files';
import { useApi } from '@/lib/hooks';
import type { DisputeView } from '@/lib/types';
import { Badge, Button, Card, Chip, ErrorNote, Loading, Row, Screen, Stack, T } from '@/components/ui';
import { Illustration, ProgressRing } from '@/components/signature';
import { space } from '@/theme/tokens';

interface Tracker {
  strip: { in_progress: number; deadlines_upcoming: number; removed: number };
  disputes: DisputeView[];
  ready_to_mail: number;
}

export function DisputeCard({ d }: { d: DisputeView }) {
  const [basis, setBasis] = useState(false);
  const steps = d.timeline.at(-1)?.steps ?? [];
  const open = () => router.push({ pathname: '/dispute/[id]', params: { id: d.id } });
  return (
    <Card testID={`dispute-${d.id}`}>
      {/* The header is the tap target; the "how we counted" toggle sits outside it (no nested buttons). */}
      <Pressable accessibilityRole="button" accessibilityLabel={`${d.item}, ${d.recipient}. ${d.status_line}. ${d.ring?.a11y ?? ''}`} onPress={open}
        style={({ pressed }) => [{ gap: space.sm }, pressed && { opacity: 0.85 }]}>
        <Row style={{ alignItems: 'flex-start', gap: space.md }}>
          {d.ring ? <ProgressRing ring={d.ring} size={92} /> : null}
          <Stack gap={4} style={{ flex: 1 }}>
            <T variant="subheading">{d.item}</T>
            <T variant="small" tone="secondary">To {d.recipient} · {d.strategy_label}{d.round > 1 ? ` · round ${d.round}` : ''}</T>
            <Badge
              label={d.status_line}
              tone={d.status === 'closed_removed' ? 'green' : d.ring?.state === 'approaching' || d.ring?.state === 'due_today' ? 'amber' : d.status === 'round2_available' ? 'navy' : 'muted'}
            />
            {d.ring && d.ring.state !== 'passed' ? <T variant="small">{d.ring.caption}</T> : null}
            {d.ring?.state === 'passed' ? <T variant="small">Deadline passed — record what you heard, or draft round 2.</T> : null}
          </Stack>
        </Row>
        <Row wrap>
          {steps.map((s) => (
            <Badge key={s.key} label={`${s.label}${s.date ? ` · ${s.date}` : ''}`} tone={s.state === 'done' ? 'green' : 'muted'} icon={s.state === 'done' ? 'check' : undefined} />
          ))}
        </Row>
        {d.actions.draft_round2 || d.actions.confirm_no_response ? <Badge label="Round 2 ready to draft" tone="navy" icon="corner-up-right" /> : null}
      </Pressable>
      {d.ring ? (
        <View>
          <Button label={basis ? 'Hide how we counted' : 'How we counted this →'} variant="quiet" full={false} onPress={() => setBasis((b) => !b)} />
          {basis ? <T variant="small" tone="secondary">{d.ring.basis}</T> : null}
        </View>
      ) : null}
      <Button label="Open" variant="secondary" onPress={open} />
    </Card>
  );
}

export default function TrackerScreen() {
  const [filter, setFilter] = useState<'in_progress' | 'done' | 'all'>('in_progress');
  const [sort, setSort] = useState<'deadline' | 'recent'>('deadline');
  const { data, error, loading, reload } = useApi<Tracker>(`/tracker?filter=${filter}&sort=${sort}`);
  const [exportError, setExportError] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const s = data.strip;
  return (
    <Screen testID="tracker">
      <Card tone="navy" testID="tracker-strip">
        <T variant="subheading">
          {s.in_progress} {s.in_progress === 1 ? 'dispute' : 'disputes'} in progress · {s.deadlines_upcoming} {s.deadlines_upcoming === 1 ? 'deadline' : 'deadlines'} coming up · {s.removed} {s.removed === 1 ? 'item' : 'items'} removed so far
        </T>
      </Card>
      {data.ready_to_mail ? (
        <Card onPress={() => router.push('/letters')}>
          <T variant="subheading">{data.ready_to_mail} {data.ready_to_mail === 1 ? 'letter is' : 'letters are'} ready to mail</T>
          <T variant="small" tone="secondary">No deadline runs until you mail it. Tap to open your letters.</T>
        </Card>
      ) : null}
      <Row wrap>
        <Chip label="In progress" selected={filter === 'in_progress'} onPress={() => setFilter('in_progress')} />
        <Chip label="Done" selected={filter === 'done'} onPress={() => setFilter('done')} />
        <Chip label="All" selected={filter === 'all'} onPress={() => setFilter('all')} />
      </Row>
      <Row wrap>
        <T variant="small" tone="secondary">Sort:</T>
        <Chip label="Nearest deadline" selected={sort === 'deadline'} onPress={() => setSort('deadline')} />
        <Chip label="Recently mailed" selected={sort === 'recent'} onPress={() => setSort('recent')} />
      </Row>
      {!data.disputes.length ? (
        <Card>
          <Illustration kind="calendar" size={96} />
          <T>{filter === 'done' ? 'Finished disputes will show up here.' : 'When you mail your first letter, its timeline and deadline will live here.'}</T>
        </Card>
      ) : (
        data.disputes.map((d) => <DisputeCard key={d.id} d={d} />)
      )}
      <Button
        label="Export proof-of-work PDF"
        variant="secondary"
        icon="download"
        onPress={async () => {
          setExportError(null);
          try {
            const { url } = await api<{ url: string }>('/export/history', { body: {} });
            await openPdf(url, 'download', 'dispute-history.pdf');
          } catch (e) {
            setExportError(errorMessage(e));
          }
        }}
      />
      {exportError ? <T variant="small" tone="red">{exportError}</T> : null}
    </Screen>
  );
}
