// Legal documents, always available to view and download (a contract the user can't re-open is a
// compliance defect).
import { router, useLocalSearchParams } from 'expo-router';
import { api } from '@/lib/api';
import { openPdf } from '@/lib/files';
import { useApi } from '@/lib/hooks';
import { Banner, Button, Card, Chip, ErrorNote, Loading, Row, Screen, T } from '@/components/ui';
import { DocumentBody } from '@/components/signature';

interface LegalDoc {
  document: { type: string; version: string; status: string; title: string; summary: string[]; body: string };
  accepted: { at: string; version: string; current: boolean } | null;
}

const DOCS = [['contract', 'Contract'], ['disclosure', 'Your rights'], ['privacy_summary', 'Privacy'], ['esign_consent', 'E-SIGN consent']] as const;

export default function Legal() {
  const { type } = useLocalSearchParams<{ type: string }>();
  const { data, error, loading, reload } = useApi<LegalDoc>(`/legal/${type}`);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const d = data.document;
  return (
    <Screen testID="legal">
      <Row wrap>{DOCS.map(([k, l]) => <Chip key={k} label={l} selected={type === k} onPress={() => router.setParams({ type: k })} />)}</Row>
      {d.status === 'draft' ? <Banner tone="amber" icon="alert-triangle">Draft {d.version} for counsel review — not for use with real customers yet.</Banner> : null}
      {data.accepted ? <T variant="small" tone="secondary">You {type === 'contract' ? 'signed' : 'acknowledged'} version {data.accepted.version} on {data.accepted.at}.</T> : null}
      <Card tone="navy">
        <T variant="small" tone="secondary" style={{ fontWeight: '700' }}>PLAIN-ENGLISH SUMMARY — NOT A SUBSTITUTE FOR THE FULL TEXT</T>
        {d.summary.map((s) => <T key={s} variant="small">• {s}</T>)}
      </Card>
      <Card><DocumentBody body={d.body} /></Card>
      <Button label="Download PDF" variant="secondary" icon="download" onPress={async () => {
        const { url } = await api<{ url: string }>(`/legal/${type}/link`, { body: {} });
        await openPdf(url, 'download', `${type}.pdf`);
      }} />
    </Screen>
  );
}
