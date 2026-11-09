// Home: analysis summary + next actions. Upload is reachable from here.
import { router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { useApi } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { Banner, Button, Card, ErrorNote, Icon, Row, Screen, Stack, T } from '@/components/ui';
import { Illustration } from '@/components/signature';
import { space } from '@/theme/tokens';

interface Analysis {
  bureaus: Array<{ bureau: string; name: string; report_date: string | null; negative_count: number; report_id: string | null }>;
  summary: { negative_items: number; reports: number; text: string | null };
  needs_attention: Array<{ report_id: string; bureau: string; error: string | null }>;
}

export default function Home() {
  const { me, refresh } = useSession();
  const { data, error, reload } = useApi<Analysis>('/analysis');
  useFocusEffect(useCallback(() => { refresh().catch(() => {}); }, [refresh]));
  const name = me?.profile.first_name;
  const cancelled = me?.entitlements && !me.entitlements.can_create;

  return (
    <Screen testID="home">
      <T variant="title">{name ? `Hi, ${name}` : 'Welcome'}</T>
      {error ? <ErrorNote error={error} onRetry={reload} /> : null}
      {cancelled ? (
        <Banner tone="muted" icon="info" title="Your plan is cancelled">
          You can still view and export your letters, reports, and dispute history. To draft new letters, restart your plan in More → Billing.
        </Banner>
      ) : null}

      {data && data.summary.reports === 0 ? (
        <Card>
          <Illustration kind="folder" size={96} />
          <T variant="heading">Start with your free credit report</T>
          <T tone="secondary">Download your reports from annualcreditreport.com — they’re free — then upload the PDF. It usually takes under a minute to analyze.</T>
          <Button testID="upload-first" label="Upload a report" icon="upload" onPress={() => router.push('/upload')} />
          <Button label="Where do I get my free report?" variant="secondary" onPress={() => router.push('/help/free-credit-reports')} />
        </Card>
      ) : null}

      {data && data.summary.reports > 0 ? (
        <Card testID="summary-strip">
          <T variant="heading">{data.summary.text}</T>
          <T variant="small" tone="secondary">No score estimates, no predictions — just what’s on your reports.</T>
          <Button testID="pick-items" label="Pick items to dispute" icon="check-square" onPress={() => router.push('/picker')} />
          <Button label="See everything we found" variant="secondary" onPress={() => router.push('/analysis')} />
        </Card>
      ) : null}

      {data && data.summary.reports > 0 ? (
        <Stack gap={space.sm}>
          <T variant="subheading">Your reports</T>
          {data.bureaus.map((b) => (
            <Card key={b.bureau} onPress={() => router.push({ pathname: '/upload', params: { bureau: b.bureau } })} accessibilityLabel={`${b.name} report`}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Stack gap={2} style={{ flex: 1 }}>
                  <T variant="subheading">{b.name}</T>
                  <T variant="small" tone="secondary">{b.report_date ? `Report dated ${b.report_date} · ${b.negative_count} flagged` : 'Not uploaded yet — tap to add it'}</T>
                </Stack>
                <Icon name={b.report_date ? 'refresh-cw' : 'plus-circle'} />
              </Row>
            </Card>
          ))}
          <T variant="small" tone="secondary">An item may appear on one report and not another. You can add the other bureaus anytime.</T>
        </Stack>
      ) : null}

      {me?.next_actions?.length ? (
        <Stack gap={space.sm}>
          <T variant="subheading">Next steps</T>
          {me.next_actions.map((a) => (
            <Card key={a.kind} tone="navy" onPress={() => router.push(a.route as never)} accessibilityLabel={a.title}>
              <T variant="subheading">{a.title}</T>
              <T variant="small">{a.body}</T>
            </Card>
          ))}
        </Stack>
      ) : null}
    </Screen>
  );
}
