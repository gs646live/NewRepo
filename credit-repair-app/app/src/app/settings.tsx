// Settings: details, reminders, report files, export, deletion. Export and deletion are self-serve —
// leaving never requires asking permission.
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, View } from 'react-native';
import { api, errorMessage } from '@/lib/api';
import { openPdf } from '@/lib/files';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Badge, Banner, Button, Card, Checkbox, Field, ListRow, Row, Screen, Section, Stack, T } from '@/components/ui';
import { space } from '@/theme/tokens';

interface ReportRow { id: string; bureau_name: string; report_date_label: string | null; parser_status: string; raw_file_deleted_at: string | null; is_latest: boolean }

async function registerPush(): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  const Notifications = await import('expo-notifications');
  const perm = await Notifications.requestPermissionsAsync();
  if (!perm.granted) return null;
  const projectId = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  if (!projectId) return null;
  return (await Notifications.getExpoPushTokenAsync({ projectId })).data;
}

export default function Settings() {
  const { me, refresh, signOut } = useSession();
  const reports = useApi<{ reports: ReportRow[] }>('/reports');
  const [msg, setMsg] = useState<string | null>(null);
  const [links, setLinks] = useState<Record<string, string> | null>(null);
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  const u = me?.user;

  const save = async (patch: Record<string, unknown>) => {
    setMsg(null);
    try {
      await api('/settings', { method: 'PUT', body: patch });
      if (patch.notify_push === true) {
        const token = await registerPush().catch(() => null);
        if (token) await api('/settings/push-token', { body: { token } });
      }
      await refresh();
    } catch (e) {
      setMsg(errorMessage(e));
    }
  };

  return (
    <Screen testID="settings">
      <Card style={{ paddingVertical: 0 }}>
        <ListRow icon="user" label="Your details" detail="Name, date of birth, mailing address" onPress={() => router.push('/profile')} />
        <ListRow icon="lock" label="Privacy, in plain English" onPress={() => router.push('/legal/privacy_summary')} />
      </Card>

      <Section title="Reminders">
        <Card>
          <T variant="small" tone="secondary">We remind you 7 days before a bureau’s deadline, on the due date, and 5 days after if you haven’t recorded what happened. Factual, never pushy.</T>
          <Checkbox label="Push notifications" checked={!!u?.notify_push} onChange={(v) => save({ notify_push: v })} />
          <Checkbox label="Email reminders" checked={!!u?.notify_email} onChange={(v) => save({ notify_email: v })} />
          <Checkbox label="Product news by email" description="Off unless you turn it on. Never sales calls." checked={!!u?.marketing_opt_in} onChange={(v) => save({ marketing_opt_in: v })} />
        </Card>
      </Section>

      <Section title="Your reports">
        <Card>
          {!reports.data?.reports.length ? <T variant="small" tone="secondary">No reports uploaded.</T> : null}
          {reports.data?.reports.map((r) => (
            <Stack key={r.id} gap={space.xs} style={{ paddingVertical: space.xs }}>
              <Row style={{ justifyContent: 'space-between' }} wrap>
                <T>{r.bureau_name}{r.report_date_label ? ` · ${r.report_date_label}` : ''}</T>
                {r.is_latest ? <Badge label="Latest" tone="green" /> : null}
              </Row>
              <Row wrap>
                {!r.raw_file_deleted_at ? (
                  <Button label="Delete the file, keep results" variant="quiet" full={false} onPress={async () => {
                    try { await api(`/reports/${r.id}/file`, { method: 'DELETE' }); reports.reload(); } catch (e) { setMsg(errorMessage(e)); }
                  }} />
                ) : <T variant="small" tone="secondary">File deleted — results kept.</T>}
                <Button label="Delete report" variant="quiet" full={false} onPress={async () => {
                  try { await api(`/reports/${r.id}`, { method: 'DELETE' }); reports.reload(); } catch (e) { setMsg(errorMessage(e)); }
                }} />
              </Row>
            </Stack>
          ))}
        </Card>
      </Section>

      <Section title="Export your data">
        <Card>
          <T variant="small">Download everything: all letters, your full dispute history (PDF and spreadsheet), your contract, and your rights disclosure.</T>
          {!links ? (
            <Button label="Prepare my export" variant="secondary" icon="download" onPress={async () => {
              try { setLinks(await api<Record<string, string>>('/account/export', { body: {} })); } catch (e) { setMsg(errorMessage(e)); }
            }} />
          ) : (
            <Stack gap={space.sm}>
              <Button label="All letters (PDF)" variant="secondary" onPress={() => openPdf(links.letters_pdf, 'download', 'letters.pdf')} />
              <Button label="Dispute history (PDF)" variant="secondary" onPress={() => openPdf(links.history_pdf, 'download', 'history.pdf')} />
              <Button label="Dispute history (spreadsheet)" variant="secondary" onPress={() => openPdf(links.history_csv, 'download', 'history.csv')} />
              <Button label="Contract (PDF)" variant="secondary" onPress={() => openPdf(links.contract_pdf, 'download', 'contract.pdf')} />
              <Button label="Rights disclosure (PDF)" variant="secondary" onPress={() => openPdf(links.disclosure_pdf, 'download', 'disclosure.pdf')} />
            </Stack>
          )}
        </Card>
      </Section>

      <Section title="Delete your account">
        <Card>
          <T variant="small">This cancels your plan, deletes your report files right away, and deletes what we read from them within 30 days. The law requires us to keep your contract, rights acknowledgement, cancellation record, letters, and charge records for 2 years — encrypted — then they’re deleted too.</T>
          {!deleting ? (
            <Button label="Delete my account" variant="danger" onPress={() => setDeleting(true)} />
          ) : (
            <Stack gap={space.sm}>
              <Field label="Type DELETE to confirm" value={confirm} onChangeText={setConfirm} autoCapitalize="characters" />
              <Row>
                <View style={{ flex: 1 }}>
                  <Button label="Delete permanently" variant="danger" disabled={confirm !== 'DELETE'} onPress={async () => {
                    try {
                      await api('/account/delete', { body: { confirm } });
                      await signOut();
                      router.replace('/');
                    } catch (e) { setMsg(errorMessage(e)); }
                  }} />
                </View>
                <View style={{ flex: 1 }}><Button label="Keep my account" variant="secondary" onPress={() => { setDeleting(false); setConfirm(''); }} /></View>
              </Row>
            </Stack>
          )}
        </Card>
      </Section>
      {msg ? <Banner tone="red" icon="alert-circle">{msg}</Banner> : null}
    </Screen>
  );
}
