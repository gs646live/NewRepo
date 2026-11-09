// Screen 5 — Letter Studio: one finished, print-ready letter in the user's own name, and exactly how
// to mail it. Citations, addresses and the identity block are locked; only the user's own words and
// choices can change, and each change makes a new version (Rule L1).
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { openPdf, type PdfAction } from '@/lib/files';
import { useApi, isoToday } from '@/lib/hooks';
import { Badge, Banner, Button, Card, Checkbox, Chip, ErrorNote, Field, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { DateChoice, LetterSheet, MailingChecklist } from '@/components/signature';
import { space } from '@/theme/tokens';

interface LetterView {
  id: string;
  dispute_id: string;
  round: number;
  version: number;
  template: { type: string; code: string; title: string; version: string };
  item: string;
  recipient: { type: string; name: string; address: string[] };
  strategy_label: string;
  body: string;
  exported_at: string | null;
  mailed_at: string | null;
  locked: boolean;
  explainer: { says: string; next: string; attach: string };
  notices: Array<{ title: string; body: string[]; persistent: boolean }>;
  checklist: Array<{ title: string; items: string[] }>;
  inputs: Record<string, unknown> & { recipient_address_editable: boolean };
}

const METHODS = [
  { key: 'certified_return_receipt', label: 'Certified Mail — Return Receipt' },
  { key: 'certified', label: 'Certified Mail' },
  { key: 'first_class', label: 'First-class mail' },
  { key: 'other', label: 'Other' },
];

const SINCE = ['brought the account current', 'set up automatic payments', 'brought the account current and set up automatic payments'];

export default function LetterScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, error, loading, reload } = useApi<{ letter: LetterView; is_current: boolean; current_id: string | null }>(`/letters/${id}`);
  const [inputs, setInputs] = useState<Record<string, unknown>>({});
  const [address, setAddress] = useState('');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [mailedDate, setMailedDate] = useState(isoToday());
  const [method, setMethod] = useState('certified_return_receipt');
  const [tracking, setTracking] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (data?.letter) {
      setInputs(data.letter.inputs);
      setAddress(data.letter.recipient.type !== 'bureau' ? data.letter.recipient.address.join('\n') : '');
    }
  }, [data?.letter?.id]);

  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const L = data.letter;
  const type = L.template.type;
  const set = (k: string, v: unknown) => setInputs((x) => ({ ...x, [k]: v }));

  const save = async () => {
    setSaveError(null);
    const body: Record<string, unknown> = {};
    for (const k of ['reason_text', 'goodwill_story', 'goodwill_since_then', 'round2_whats_new', 'p4d_option', 'cnd_mode', 'validation_source', 'validation_basis', 'enclosing_id_documents', 'cnd_paired_with_validation']) {
      if (inputs[k] !== undefined && inputs[k] !== null && inputs[k] !== L.inputs[k]) body[k] = inputs[k];
    }
    if (inputs.offer_amount !== L.inputs.offer_amount && inputs.offer_amount) body.offer_amount = inputs.offer_amount;
    if (L.inputs.recipient_address_editable && address.trim() !== L.recipient.address.join('\n')) body.recipient_address = address;
    if (!Object.keys(body).length) return;
    try {
      const r = await api<{ ok: boolean; letterId?: string; missing?: Array<{ prompt: string }> }>(`/disputes/${L.dispute_id}/letter`, { method: 'PATCH', body });
      if (r.ok && r.letterId) router.replace({ pathname: '/letter/[id]', params: { id: r.letterId } });
      else setSaveError(r.missing?.map((m) => m.prompt).join(' ') ?? 'Something is still missing.');
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

  const exportAs = async (kind: PdfAction) => {
    setActionError(null);
    try {
      const r = await api<{ url: string; filename: string }>(`/letters/${L.id}/export`, { body: { kind } });
      await openPdf(r.url, kind, r.filename);
      reload();
    } catch (e) {
      setActionError(errorMessage(e));
    }
  };

  const markMailed = async () => {
    setActionError(null);
    try {
      await api(`/letters/${L.id}/mailed`, { body: { mailed_date: mailedDate, mail_method: method, tracking_number: tracking } });
      router.replace({ pathname: '/dispute/[id]', params: { id: L.dispute_id, mailed: '1' } });
    } catch (e) {
      setActionError(errorMessage(e));
    }
  };

  return (
    <Screen testID="letter">
      {!data.is_current && data.current_id ? (
        <Banner tone="amber" icon="info" title="This is an older version">
          <Button label="Open the current version" variant="secondary" onPress={() => router.replace({ pathname: '/letter/[id]', params: { id: data.current_id! } })} />
        </Banner>
      ) : null}
      <Card>
        <Row style={{ justifyContent: 'space-between' }} wrap>
          <Badge label={`Letter ${L.template.code}${L.round > 1 ? ` · round ${L.round}` : ''}${L.version > 1 ? ` · version ${L.version}` : ''}`} tone="navy" />
          {L.locked ? <Badge label="Mailed — locked" tone="green" icon="lock" /> : L.exported_at ? <Badge label="Downloaded" tone="muted" icon="check" /> : null}
        </Row>
        <T variant="heading">{L.template.title}</T>
        <T variant="small" tone="secondary">{L.item}</T>
        <T variant="small" style={{ fontWeight: '600' }}>Mail to:</T>
        <T variant="small">{L.recipient.address.join('\n') || L.recipient.name}</T>
      </Card>

      {L.locked ? (
        <Banner tone="green" icon="lock" title="Mailed — this letter is locked as your record">
          <Button label="Open the dispute timeline" variant="secondary" onPress={() => router.push({ pathname: '/dispute/[id]', params: { id: L.dispute_id } })} />
        </Banner>
      ) : null}

      {L.notices.map((n) => (
        <Banner key={n.title} tone="amber" icon="alert-triangle" title={n.title}>
          <Stack gap={4}>{n.body.map((b) => <T key={b} variant="small">• {b}</T>)}</Stack>
        </Banner>
      ))}

      <LetterSheet body={L.body} testID="letter-sheet" />

      <Card tone="navy">
        <T variant="subheading">What this letter says</T>
        <T variant="small">{L.explainer.says}</T>
        <T variant="subheading">What happens next</T>
        <T variant="small">{L.explainer.next}</T>
        <T variant="subheading">What to attach</T>
        <T variant="small">{L.explainer.attach}</T>
      </Card>

      {!L.locked && data.is_current ? (
        <Section title="Your words">
          <Card>
            {['fcra_dispute_bureau', 'round2_followup'].includes(type) ? (
              <Field testID="reason-text" label="Describe in your own words what’s wrong" hint="Short and specific works best. This is the only part of the letter you write." multiline maxLength={600}
                value={String(inputs.reason_text ?? '')} onChangeText={(v) => set('reason_text', v)} />
            ) : null}
            {type === 'round2_followup' ? (
              <Field testID="whats-new" label="What’s still wrong, and what’s new since your first letter?" hint="A new document, a corrected figure, a letter from the creditor, proof the account isn’t yours." multiline maxLength={600}
                value={String(inputs.round2_whats_new ?? '')} onChangeText={(v) => set('round2_whats_new', v)} />
            ) : null}
            {type === 'fcra_dispute_bureau' ? (
              <Checkbox label="I’ll enclose a copy of my photo ID and proof of address (recommended)" checked={inputs.enclosing_id_documents !== false} onChange={(v) => set('enclosing_id_documents', v)} />
            ) : null}
            {type === 'debt_validation_collector' ? (
              <>
                <T variant="small" style={{ fontWeight: '600' }}>Where did this debt come up?</T>
                <Row wrap>
                  {[['report', 'On my credit report'], ['contacted', 'They contacted me'], ['both', 'Both']].map(([k, l]) => <Chip key={k} label={l} selected={inputs.validation_source === k} onPress={() => set('validation_source', k)} />)}
                </Row>
                <T variant="small" style={{ fontWeight: '600' }}>What are you disputing?</T>
                <Row wrap>
                  {[['not_recognized', 'I don’t recognize the debt'], ['amount', 'The amount they claim']].map(([k, l]) => <Chip key={k} label={l} selected={inputs.validation_basis === k} onPress={() => set('validation_basis', k)} />)}
                </Row>
              </>
            ) : null}
            {type === 'goodwill_creditor' ? (
              <>
                <Field label="What happened, in your own words" hint="Explain what happened at the time, what has changed, and that the account is now current, if it is." multiline maxLength={600}
                  value={String(inputs.goodwill_story ?? '')} onChangeText={(v) => set('goodwill_story', v)} />
                <T variant="small" style={{ fontWeight: '600' }}>Since then I have…</T>
                <Row wrap>{SINCE.map((s) => <Chip key={s} label={s} selected={inputs.goodwill_since_then === s} onPress={() => set('goodwill_since_then', s)} />)}</Row>
              </>
            ) : null}
            {type === 'pay_for_delete' ? (
              <>
                <T variant="small" style={{ fontWeight: '600' }}>Pick one (required)</T>
                <Row wrap>
                  <Chip label="I’m not admitting the debt is mine" selected={inputs.p4d_option === 'not_admitting'} onPress={() => set('p4d_option', 'not_admitting')} />
                  <Chip label="I accept the debt is mine" selected={inputs.p4d_option === 'accepts_debt'} onPress={() => set('p4d_option', 'accepts_debt')} />
                </Row>
                <Field label="Amount you’re offering ($)" inputMode="decimal" value={inputs.offer_amount ? String(inputs.offer_amount) : ''} onChangeText={(v) => set('offer_amount', v.replace(/[^\d.]/g, ''))}
                  hint="Full balance gives you the strongest position. Settlement offers are common, but deletion is still the other side’s choice." />
              </>
            ) : null}
            {type === 'cease_and_desist' ? (
              <>
                <T variant="small" style={{ fontWeight: '600' }}>Pick one</T>
                <Row wrap>
                  <Chip label="Stop all contact" selected={inputs.cnd_mode === 'full_stop'} onPress={() => set('cnd_mode', 'full_stop')} />
                  <Chip label="Written contact only" selected={inputs.cnd_mode === 'written_only'} onPress={() => set('cnd_mode', 'written_only')} />
                </Row>
                <Checkbox label="I’m also sending a debt validation request" checked={!!inputs.cnd_paired_with_validation} onChange={(v) => set('cnd_paired_with_validation', v)} />
              </>
            ) : null}
            {L.inputs.recipient_address_editable ? (
              <Field label={`${L.recipient.name}’s mailing address`} hint="From your report, or from their letter. Street or P.O. box on the first line, then city, state, ZIP." multiline value={address} onChangeText={setAddress} />
            ) : null}
            {saveError ? <T variant="small" tone="red">{saveError}</T> : null}
            <Button testID="save-letter" label="Update the letter" variant="secondary" icon="refresh-cw" onPress={save} />
          </Card>
        </Section>
      ) : null}

      <Section title="Print and mail">
        <Stack gap={space.sm}>
          <Row>
            <View style={{ flex: 1 }}><Button testID="download-pdf" label="Download PDF" icon="download" onPress={() => exportAs('download')} /></View>
          </Row>
          <Row>
            <View style={{ flex: 1 }}><Button testID="print" label="Print" icon="printer" variant="secondary" onPress={() => exportAs('print')} /></View>
            <View style={{ flex: 1 }}><Button testID="share" label="Share" icon="share" variant="secondary" onPress={() => exportAs('share')} /></View>
          </Row>
          {actionError ? <Banner tone="red" icon="alert-circle">{actionError}</Banner> : null}
        </Stack>
      </Section>

      {!L.locked && data.is_current ? (
        <Card testID="mark-mailed-card">
          <T variant="heading">Mark as mailed</T>
          {!L.exported_at ? (
            <T variant="small" tone="secondary">Download, print, or share the letter first. Then, once it’s in the mail, mark it here — that’s what starts the deadline clock.</T>
          ) : (
            <>
              <DateChoice testID="mailed-date" label="When did you mail it?" value={mailedDate} onChange={setMailedDate} />
              <T variant="small" style={{ fontWeight: '600' }}>How did you send it?</T>
              <Row wrap>{METHODS.map((m) => <Chip key={m.key} label={m.label} selected={method === m.key} onPress={() => setMethod(m.key)} />)}</Row>
              <Field testID="tracking" label="USPS tracking number (optional)" value={tracking} onChangeText={setTracking} autoCapitalize="characters" />
            </>
          )}
          <Button testID="mark-mailed" label="I mailed it" icon="send" disabled={!L.exported_at} onPress={markMailed} />
          <Button label="I’ll mail it later" variant="quiet" onPress={() => router.navigate('/letters')} />
          <T variant="small" tone="secondary">Not mailed yet? It stays in “Ready to mail” and we’ll send a gentle reminder. No deadline runs until you mail it.</T>
        </Card>
      ) : null}

      <Section title="Mailing checklist">
        <Card><MailingChecklist sections={L.checklist} /></Card>
      </Section>
    </Screen>
  );
}
