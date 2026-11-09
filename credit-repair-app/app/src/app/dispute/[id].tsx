// One dispute: countdown, the full proof-of-work timeline across rounds, outcomes, round 2.
// Outcomes are always phrased as "You recorded…" (Rule O3).
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { appendFile, pickPdf, pickPhotos, type PickedFile } from '@/lib/files';
import { isoToday, useApi } from '@/lib/hooks';
import type { DisputeView } from '@/lib/types';
import { Badge, Banner, Button, Card, Chip, ErrorNote, Field, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { DateChoice, ProgressRing, Timeline } from '@/components/signature';
import { space } from '@/theme/tokens';

export default function DisputeScreen() {
  const { id, mailed } = useLocalSearchParams<{ id: string; mailed?: string }>();
  const { data, error, loading, reload } = useApi<{ dispute: DisputeView }>(`/disputes/${id}`);
  const [panel, setPanel] = useState<'outcome' | 'tracking' | 'note' | 'round2' | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const [outcomeDate, setOutcomeDate] = useState(isoToday());
  const [note, setNote] = useState('');
  const [photo, setPhoto] = useState<PickedFile | null>(null);
  const [tracking, setTracking] = useState('');
  const [delivered, setDelivered] = useState<string | null>(null);
  const [whatsNew, setWhatsNew] = useState('');
  const [busyError, setBusyError] = useState<string | null>(null);

  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const d = data.dispute;
  const run = async (fn: () => Promise<unknown>) => {
    setBusyError(null);
    try {
      await fn();
      setPanel(null);
      setNote('');
      setPhoto(null);
      await reload();
    } catch (e) {
      setBusyError(errorMessage(e));
    }
  };

  const recordOutcome = () => run(async () => {
    if (!outcome) throw new Error('Choose what happened.');
    if (photo) {
      const form = new FormData();
      form.append('outcome_type', outcome);
      form.append('outcome_date', outcomeDate);
      if (note) form.append('note', note);
      appendFile(form, 'photo', photo);
      await api(`/disputes/${d.id}/outcome`, { form });
    } else {
      await api(`/disputes/${d.id}/outcome`, { body: { outcome_type: outcome, outcome_date: outcomeDate, note: note || null } });
    }
  });

  return (
    <Screen testID="dispute">
      {mailed ? (
        <Banner tone="green" icon="check-circle" title="Letter sent — that’s the step that starts the clock.">
          We’ll remind you before the deadline. Record what you hear back, and we’ll suggest the next step.
        </Banner>
      ) : null}
      <Card>
        <Row style={{ alignItems: 'flex-start', gap: space.md }}>
          {d.ring ? <ProgressRing ring={d.ring} /> : null}
          <Stack gap={4} style={{ flex: 1 }}>
            <T variant="heading">{d.item}</T>
            <T variant="small" tone="secondary">To {d.recipient} · {d.strategy_label}{d.round > 1 ? ` · round ${d.round}` : ''}</T>
            <Badge label={d.status_line} tone={d.status === 'closed_removed' ? 'green' : d.ring?.state === 'approaching' || d.ring?.state === 'due_today' ? 'amber' : 'muted'} />
            {d.ring ? <T variant="small">{d.ring.caption}</T> : null}
          </Stack>
        </Row>
        {d.ring ? <T variant="small" tone="secondary">{d.ring.basis} Your real deadline may shift if the bureau takes the extra time the law sometimes allows.</T> : null}
        {!d.ring && d.recipient_type !== 'bureau' && d.mailed_date ? (
          <T variant="small" tone="secondary">The 30-day countdown is for bureaus only. {d.recipient_type === 'collector' ? 'A collector must stop collecting a disputed debt until it sends you verification, but no fixed reply deadline applies.' : 'Creditors don’t have a legal deadline to answer a goodwill request.'}</T>
        ) : null}
      </Card>

      {[...d.timeline].reverse().map((t) => (
        <Card key={t.round}>
          <Timeline title={d.timeline.length > 1 ? `Round ${t.round}` : 'Timeline'} steps={t.steps} />
          <Button label="View letter" variant="quiet" icon="file-text" onPress={() => router.push({ pathname: '/letter/[id]', params: { id: t.letter_id } })} />
        </Card>
      ))}

      {busyError ? <Banner tone="red" icon="alert-circle">{busyError}</Banner> : null}

      <Stack gap={space.sm}>
        {d.actions.mark_mailed_letter ? (
          <Button label="Open the letter to mark it mailed" onPress={() => router.push({ pathname: '/letter/[id]', params: { id: d.actions.mark_mailed_letter! } })} />
        ) : null}
        {d.actions.record_outcome ? <Button testID="record-outcome" label="Record the outcome" icon="edit" onPress={() => setPanel('outcome')} /> : null}
        {d.actions.confirm_no_response ? (
          <Card tone="navy">
            <T variant="subheading">No response from {d.recipient}?</T>
            <T variant="small">The deadline and a 5-day mail grace period have passed. If nothing arrived, confirm it and we’ll draft your round-2 letter.</T>
            <Button testID="no-response" label="I haven’t received anything" onPress={() => run(() => api(`/disputes/${d.id}/no-response`, { body: {} }))} />
          </Card>
        ) : null}
        {d.actions.draft_round2 ? <Button testID="draft-round2" label="Draft round-2 letter" icon="corner-up-right" onPress={() => setPanel('round2')} /> : null}
        {d.actions.open_round2_letter ? <Button label="Open your round-2 letter" onPress={() => router.push({ pathname: '/letter/[id]', params: { id: d.actions.open_round2_letter! } })} /> : null}
        {d.actions.follow_up_bureaus ? (
          <Card tone="navy">
            <T variant="subheading">The collector didn’t validate the debt</T>
            <T variant="small">The next step is a dispute with each bureau reporting it, mentioning that validation never came.</T>
            <Button label="Draft letters to the bureaus" onPress={() => run(async () => { await api(`/disputes/${d.id}/follow-up-bureaus`, { body: {} }); router.push('/letters'); })} />
          </Card>
        ) : null}
        {d.actions.support_nudge ? (
          <Banner tone="navy" icon="message-circle" title="A person on our team can look at this with you">
            <Button label="Message support about this dispute" variant="secondary" onPress={() => router.push({ pathname: '/support/new', params: { topic: 'dispute', dispute_id: d.id } })} />
          </Banner>
        ) : null}
        <Row wrap>
          {d.actions.add_tracking ? <Button label="Add tracking or delivery date" variant="secondary" full={false} onPress={() => setPanel('tracking')} /> : null}
          <Button label="Add a note" variant="secondary" full={false} onPress={() => setPanel('note')} />
          {d.actions.close ? <Button label="Close this dispute" variant="quiet" full={false} onPress={() => run(() => api(`/disputes/${d.id}/close`, { body: {} }))} /> : null}
        </Row>
      </Stack>

      {panel === 'outcome' ? (
        <Card testID="outcome-panel">
          <T variant="heading">What happened?</T>
          <Row wrap>
            {d.outcomes_allowed.map((o) => (
              <Chip key={o.type} testID={`outcome-${o.type}`} label={o.enabled ? o.label : `${o.label} (after the grace period)`} selected={outcome === o.type} onPress={() => o.enabled && setOutcome(o.type)} />
            ))}
          </Row>
          <DateChoice label="Date on their letter" value={outcomeDate} onChange={setOutcomeDate} />
          <Field label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={600} />
          <Row wrap>
            <Button label={photo ? `Attached: ${photo.name}` : 'Attach a photo of their letter (optional)'} variant="secondary" icon="paperclip" full={false}
              onPress={async () => { const picked = Platform.OS === 'web' ? (await pickPhotos('library'))[0] ?? (await pickPdf()) : (await pickPhotos('camera'))[0]; if (picked) setPhoto(picked); }} />
          </Row>
          <Button testID="save-outcome" label="Save" onPress={recordOutcome} />
          <Button label="Cancel" variant="quiet" onPress={() => setPanel(null)} />
        </Card>
      ) : null}

      {panel === 'tracking' ? (
        <Card>
          <T variant="heading">Tracking and delivery</T>
          <Field label="USPS tracking number" value={tracking} onChangeText={setTracking} autoCapitalize="characters" />
          <T variant="small" tone="secondary">If the green return card or USPS tracking shows when it was delivered, enter that date — we’ll count the 30 days from the real delivery date.</T>
          {delivered ? <DateChoice label="Delivered on" value={delivered} onChange={setDelivered} /> : <Button label="Add the delivery date" variant="secondary" onPress={() => setDelivered(isoToday())} />}
          <Button label="Save" onPress={() => run(() => api(`/disputes/${d.id}/tracking`, { body: { tracking_number: tracking || undefined, delivered_date: delivered } }))} />
          <Button label="Cancel" variant="quiet" onPress={() => setPanel(null)} />
        </Card>
      ) : null}

      {panel === 'note' ? (
        <Card>
          <Field label="Note" value={note} onChangeText={setNote} multiline maxLength={600} />
          <Button label="Save note" onPress={() => run(() => api(`/disputes/${d.id}/notes`, { body: { text: note } }))} />
          <Button label="Cancel" variant="quiet" onPress={() => setPanel(null)} />
        </Card>
      ) : null}

      {panel === 'round2' ? (
        <Card testID="round2-panel">
          <T variant="heading">Round 2</T>
          <T variant="small" tone="secondary">Your follow-up points to your first letter, says what is still wrong, and asks the bureau how it verified the item. It’s a new letter — you’ll print, sign, and mail it like the first.</T>
          <Field testID="round2-whats-new" label="What’s still wrong, and what’s new since your first letter?" hint="A new document, a corrected figure, a letter from the creditor, proof the account isn’t yours." multiline maxLength={600} value={whatsNew} onChangeText={setWhatsNew} />
          <Button testID="create-round2" label="Draft round-2 letter" disabled={whatsNew.trim().length < 5} onPress={() => run(async () => {
            const r = await api<{ ok: boolean; letterId?: string }>(`/disputes/${d.id}/round2`, { body: { whats_new: whatsNew } });
            if (r.ok && r.letterId) router.push({ pathname: '/letter/[id]', params: { id: r.letterId } });
          })} />
          <Button label="Cancel" variant="quiet" onPress={() => setPanel(null)} />
        </Card>
      ) : null}

      {d.history?.length ? (
        <Section title="History">
          <Card>
            {d.history.map((h) => (
              <View key={h.id} style={{ flexDirection: 'row', gap: space.md, paddingVertical: 4 }}>
                <T variant="small" tone="secondary" style={{ width: 120 }}>{h.date ?? ''}</T>
                <T variant="small" style={{ flex: 1 }}>{h.text}</T>
              </View>
            ))}
          </Card>
        </Section>
      ) : null}
    </Screen>
  );
}
