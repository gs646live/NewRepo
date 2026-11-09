// Screen 2 — Upload. Goal: a usable report in the app in under 3 minutes.
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { api, ApiError, errorMessage } from '@/lib/api';
import { appendFile, openLink, pickPdf, pickPhotos, type PickedFile } from '@/lib/files';
import { FREE_REPORTS_URL } from '@/lib/config';
import { useSession } from '@/lib/session';
import { Banner, Button, Card, Chip, Row, Screen, Stack, T } from '@/components/ui';
import { StepText } from '@/components/signature';
import { prettyDate } from '@/lib/hooks';
import { space, usePalette } from '@/theme/tokens';

const SLOTS = [
  { key: 'equifax', label: 'Equifax' },
  { key: 'experian', label: 'Experian' },
  { key: 'transunion', label: 'TransUnion' },
  { key: 'unknown', label: 'I don’t know which this is' },
];

interface UploadResult {
  report: { id: string; bureau: string; report_date: string | null; status: string };
  summary: { accounts: number; negatives: number };
  bureau_check: { needed: boolean; message: string } | null;
}

type Failure = { code: string; title: string; message: string; reportId?: string; action?: string };

export default function Upload() {
  const p = usePalette();
  const params = useLocalSearchParams<{ bureau?: string }>();
  const { me, refresh } = useSession();
  const [slot, setSlot] = useState(params.bureau ?? 'experian');
  const [guide, setGuide] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'uploading' | 'analyzing'>('idle');
  const [result, setResult] = useState<UploadResult | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const firstTime = !me?.counts?.parsed_reports;

  const send = async (files: PickedFile[]) => {
    if (!files.length) return;
    setFailure(null);
    setResult(null);
    const tooBig = files.find((f) => (f.size ?? 0) > 25 * 1024 * 1024);
    if (tooBig) {
      setFailure({ code: 'too_large', title: 'That file is too large', message: 'Each file can be up to 25 MB. If it’s a scan, try photos instead.' });
      return;
    }
    const form = new FormData();
    form.append('bureau_slot', slot);
    for (const f of files) appendFile(form, 'file', f);
    setPhase('uploading');
    const timer = setTimeout(() => setPhase('analyzing'), 700);
    try {
      const r = await api<UploadResult>('/reports', { form });
      setResult(r);
      refresh().catch(() => {});
    } catch (e) {
      const err = e as ApiError;
      const d = (err.details ?? {}) as { report_id?: string; title?: string; action?: string };
      setFailure({ code: err.code, title: d.title ?? (err.code === 'duplicate_report' ? 'Already uploaded' : 'We couldn’t use that file'), message: errorMessage(e), reportId: d.report_id, action: d.action });
    } finally {
      clearTimeout(timer);
      setPhase('idle');
    }
  };

  const fixBureau = async (bureau: string) => {
    if (!result) return;
    try {
      await api(`/reports/${result.report.id}`, { method: 'PATCH', body: { bureau } });
      setResult({ ...result, report: { ...result.report, bureau }, bureau_check: null });
    } catch (e) {
      setFailure({ code: 'error', title: 'That didn’t work', message: errorMessage(e) });
    }
  };

  const busy = phase !== 'idle';
  return (
    <Screen testID="upload">
      {firstTime ? <StepText step={9} /> : null}
      <T variant="title">Upload your credit report</T>
      <Card>
        <T variant="subheading">Which bureau is this report from?</T>
        <Row wrap>
          {SLOTS.map((s) => <Chip key={s.key} testID={`slot-${s.key}`} label={s.label} selected={slot === s.key} onPress={() => setSlot(s.key)} />)}
        </Row>
        <T variant="small" tone="secondary">We check the report itself, so if you pick the wrong one we’ll tell you.</T>
      </Card>

      <Stack gap={space.sm}>
        <Button testID="upload-pdf" label="Upload a PDF report" icon="file" disabled={busy} onPress={async () => { const f = await pickPdf(); if (f) await send([f]); }} />
        <Button
          testID="upload-photos"
          label={Platform.OS === 'web' ? 'Upload photos of a paper report' : 'Take photos of a paper report'}
          icon="camera"
          variant="secondary"
          disabled={busy}
          onPress={async () => send(await pickPhotos(Platform.OS === 'web' ? 'library' : 'camera'))}
        />
        <Row style={{ alignItems: 'flex-start' }}>
          <T variant="small" tone="secondary" style={{ flex: 1 }}>
            🔒 Your report is encrypted, never sold, and you can delete it anytime in Settings.
          </T>
        </Row>
        <Button label="Privacy, in plain English" variant="quiet" onPress={() => router.push('/legal/privacy_summary')} />
      </Stack>

      {busy ? (
        <Card tone="navy" testID="analyzing">
          <Row>
            <ActivityIndicator color={p.navy} />
            <T variant="subheading">{phase === 'uploading' ? 'Uploading…' : 'Analyzing…'}</T>
          </Row>
          <T variant="small">This usually takes under a minute.</T>
        </Card>
      ) : null}

      {result ? (
        <Card tone="green" testID="upload-success">
          <T variant="heading">Report added</T>
          <T>
            {result.report.bureau === 'unknown_detected' ? 'We read your report.' : `Your ${cap(result.report.bureau)} report`}
            {result.report.report_date ? ` dated ${prettyDate(result.report.report_date)}` : ''}: {result.summary.accounts} accounts, {result.summary.negatives} {result.summary.negatives === 1 ? 'item' : 'items'} that may be hurting your credit.
          </T>
          {result.bureau_check ? (
            <Stack gap={space.sm}>
              <T variant="small">{result.bureau_check.message}</T>
              <Row wrap>
                {['equifax', 'experian', 'transunion'].map((b) => <Chip key={b} label={cap(b)} selected={result.report.bureau === b} onPress={() => fixBureau(b)} />)}
              </Row>
            </Stack>
          ) : null}
          {result.report.status === 'needs_review' ? <T variant="small">Some details were hard to read — we’ll mark them “Check this” so you can confirm them.</T> : null}
          <Button testID="see-results" label="See what we found" onPress={() => router.replace('/analysis')} />
          <Button label="Upload another bureau’s report" variant="secondary" onPress={() => setResult(null)} />
          <T variant="small" tone="secondary">You can continue with fewer than 3 bureaus and add the others anytime. An item may appear on one report and not another.</T>
        </Card>
      ) : null}

      {failure ? (
        <Banner testID="upload-error" tone={failure.code === 'duplicate_report' ? 'navy' : 'amber'} icon="alert-circle" title={failure.title}>
          <Stack gap={space.sm}>
            <T variant="small">{failure.message}</T>
            {failure.code === 'unreadable_scan' ? (
              <View style={{ gap: 4 }}>
                <T variant="small" style={{ fontWeight: '600' }}>For photos that work:</T>
                <T variant="small">✓ Page flat on a table, in good light, whole page in the frame, text sharp.</T>
                <T variant="small">✗ Angled, blurry, shadowed, or cut-off pages.</T>
              </View>
            ) : null}
            {failure.action === 'support' || failure.code === 'zero_accounts' || failure.code === 'ocr_unavailable' ? (
              <Button label="Message support (we’ll attach this file)" variant="secondary" onPress={() => router.push({ pathname: '/support/new', params: { topic: 'parsing', report_id: failure.reportId ?? '' } })} />
            ) : null}
          </Stack>
        </Banner>
      ) : null}

      <Card>
        <Button testID="free-report-guide" label={guide ? 'Hide: where do I get my free report?' : 'Where do I get my free report?'} variant="quiet" icon={guide ? 'chevron-up' : 'chevron-down'} onPress={() => setGuide((g) => !g)} />
        {guide ? (
          <Stack gap={space.sm}>
            <T>Your reports are free. Download the PDF from each bureau, then upload it here.</T>
            <T>1. Go to annualcreditreport.com — the official free site — and choose “Request your free credit reports.”</T>
            <T>2. Enter your details and answer the identity questions.</T>
            <T>3. Open one bureau’s report and use Download, or Print → Save as PDF.</T>
            <T>4. Come back and upload it in that bureau’s slot. Repeat for the other two.</T>
            <Button label="Open annualcreditreport.com" variant="secondary" icon="external-link" onPress={() => openLink(FREE_REPORTS_URL)} />
          </Stack>
        ) : null}
      </Card>
      <T variant="small" tone="secondary">Supported: PDF reports (text or scanned) and JPG/PNG photos. Up to 25 MB and 30 pages per file.</T>
    </Screen>
  );
}

function cap(s: string) {
  return s === 'transunion' ? 'TransUnion' : s.charAt(0).toUpperCase() + s.slice(1);
}
