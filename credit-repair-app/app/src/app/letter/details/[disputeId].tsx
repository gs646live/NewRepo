// A letter that can't be printed yet because something specific is missing. Never a placeholder:
// the user fills in exactly what's needed, then the letter is generated.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useApi } from '@/lib/hooks';
import { Banner, Button, Card, Chip, ErrorNote, Field, Loading, Row, Screen, T } from '@/components/ui';
import type { MissingField } from '@/lib/types';

export default function LetterDetails() {
  const { disputeId } = useLocalSearchParams<{ disputeId: string }>();
  const { data, error, loading, reload } = useApi<{ letter_id: string | null; missing: MissingField[] }>(`/disputes/${disputeId}/letter`);
  const [values, setValues] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<string | null>(null);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  if (data.letter_id) {
    router.replace({ pathname: '/letter/[id]', params: { id: data.letter_id } });
    return <Loading />;
  }
  const set = (k: string, v: string) => setValues((x) => ({ ...x, [k]: v }));
  const fields = data.missing.map((m) => m.field);

  const save = async () => {
    setSaveError(null);
    const body: Record<string, unknown> = {};
    if (values.address) body.recipient_address = values.address;
    if (values.reason_text) body.reason_text = values.reason_text;
    if (values.goodwill_story) body.goodwill_story = values.goodwill_story;
    if (values.goodwill_since_then) body.goodwill_since_then = values.goodwill_since_then;
    if (values.p4d_option) body.p4d_option = values.p4d_option;
    if (values.offer_amount) body.offer_amount = values.offer_amount;
    if (values.cnd_mode) body.cnd_mode = values.cnd_mode;
    if (values.round2_whats_new) body.round2_whats_new = values.round2_whats_new;
    try {
      const r = await api<{ ok: boolean; letterId?: string; missing?: MissingField[] }>(`/disputes/${disputeId}/letter`, { method: 'PATCH', body });
      if (r.ok && r.letterId) router.replace({ pathname: '/letter/[id]', params: { id: r.letterId } });
      else {
        setSaveError(r.missing?.map((m) => m.prompt).join(' ') ?? 'Something is still missing.');
        reload();
      }
    } catch (e) {
      setSaveError(errorMessage(e));
    }
  };

  return (
    <Screen testID="letter-details" footer={<Button testID="finish-letter" label="Finish the letter" onPress={save} />}>
      <T variant="title">A few details first</T>
      <T tone="secondary">A letter can’t go out with a blank in it, so we need these before it can be printed.</T>
      {data.missing.map((m) => (
        <Banner key={m.field} tone="amber" icon="edit-3">{m.prompt}</Banner>
      ))}
      {fields.some((f) => f.endsWith('address_block')) ? (
        <Card>
          <Field testID="recipient-address" label="Mailing address" hint="Street or P.O. box on the first line, then city, state, ZIP on the next." multiline value={values.address ?? ''} onChangeText={(v) => set('address', v)} />
        </Card>
      ) : null}
      {fields.includes('dispute_reason_user_words') ? (
        <Card><Field label="What is wrong with this item, in your own words" multiline maxLength={600} value={values.reason_text ?? ''} onChangeText={(v) => set('reason_text', v)} /></Card>
      ) : null}
      {fields.includes('goodwill_story') ? (
        <Card><Field label="What happened, in your own words" multiline maxLength={600} value={values.goodwill_story ?? ''} onChangeText={(v) => set('goodwill_story', v)} /></Card>
      ) : null}
      {fields.includes('goodwill_since_then') ? (
        <Card><Field label="Since then I have…" placeholder="brought the account current" value={values.goodwill_since_then ?? ''} onChangeText={(v) => set('goodwill_since_then', v)} /></Card>
      ) : null}
      {fields.includes('p4d_option') ? (
        <Card>
          <T variant="small" style={{ fontWeight: '600' }}>Are you accepting that this debt is yours?</T>
          <Row wrap>
            <Chip label="No — I’m not admitting it" selected={values.p4d_option === 'not_admitting'} onPress={() => set('p4d_option', 'not_admitting')} />
            <Chip label="Yes — it’s mine" selected={values.p4d_option === 'accepts_debt'} onPress={() => set('p4d_option', 'accepts_debt')} />
          </Row>
        </Card>
      ) : null}
      {fields.includes('offer_amount') ? (
        <Card><Field label="Amount you’re offering ($)" inputMode="decimal" value={values.offer_amount ?? ''} onChangeText={(v) => set('offer_amount', v.replace(/[^\d.]/g, ''))} /></Card>
      ) : null}
      {fields.includes('cnd_mode') ? (
        <Card>
          <T variant="small" style={{ fontWeight: '600' }}>What do you want them to do?</T>
          <Row wrap>
            <Chip label="Stop all contact" selected={values.cnd_mode === 'full_stop'} onPress={() => set('cnd_mode', 'full_stop')} />
            <Chip label="Written contact only" selected={values.cnd_mode === 'written_only'} onPress={() => set('cnd_mode', 'written_only')} />
          </Row>
        </Card>
      ) : null}
      {fields.includes('round2_whats_new') ? (
        <Card><Field label="What’s still wrong, and what’s new since your first letter?" multiline maxLength={600} value={values.round2_whats_new ?? ''} onChangeText={(v) => set('round2_whats_new', v)} /></Card>
      ) : null}
      {data.missing.some((m) => m.action === 'profile') ? <Button label="Update your details" variant="secondary" onPress={() => router.push('/profile')} /> : null}
      {data.missing.some((m) => m.action === 'item_details') ? <Button label="Correct the item on your report screen" variant="secondary" onPress={() => router.push('/analysis')} /> : null}
      {saveError ? <Banner tone="red" icon="alert-circle">{saveError}</Banner> : null}
    </Screen>
  );
}
