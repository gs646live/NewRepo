// Screen 9 — Support: a real human, reachable in-app. The human channel is visually primary.
import { router } from 'expo-router';
import { useApi } from '@/lib/hooks';
import { Badge, Banner, Button, Card, ErrorNote, ListRow, Loading, Row, Screen, Section, Stack, T } from '@/components/ui';
import { Illustration } from '@/components/signature';
import { space } from '@/theme/tokens';

interface SupportHome {
  hours: { label: string; responseTarget: string; holidays: string };
  threads: Array<{ id: string; subject: string; topic: string; status: string; last_message_label: string; unread: number }>;
  articles: Array<{ slug: string; title: string; summary: string; urgent: boolean }>;
  urgent_topics: Array<{ topic: string; label: string; article: string }>;
}

export default function SupportHomeScreen() {
  const { data, error, loading, reload } = useApi<SupportHome>('/support');
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  return (
    <Screen testID="support">
      <Card tone="navy">
        <Row style={{ gap: space.md }}>
          <Illustration kind="chat" size={64} />
          <Stack gap={2} style={{ flex: 1 }}>
            <T variant="heading">Talk to a person</T>
            <T variant="small">{data.hours.responseTarget}</T>
            <T variant="small" tone="secondary">{data.hours.label}. {data.hours.holidays}</T>
          </Stack>
        </Row>
        <Button testID="new-message" label="Message support" icon="message-circle" onPress={() => router.push('/support/new')} />
      </Card>

      {data.urgent_topics.map((u) => (
        <Banner key={u.topic} tone="amber" icon="alert-triangle" title={u.label}>
          <Stack gap={space.sm}>
            <T variant="small">{u.topic === 'court_notice' ? 'Respond to the court by the deadline on your papers and talk to an attorney. We don’t draft court documents.' : 'Identity theft has its own process — report it at IdentityTheft.gov first, not with a regular dispute letter.'}</T>
            <Row wrap>
              <Button label="Read this first" variant="secondary" full={false} onPress={() => router.push({ pathname: '/help/[slug]', params: { slug: u.article } })} />
              <Button label="Message a person" variant="secondary" full={false} onPress={() => router.push({ pathname: '/support/new', params: { topic: u.topic } })} />
            </Row>
          </Stack>
        </Banner>
      ))}

      {data.threads.length ? (
        <Section title="Your conversations">
          <Card style={{ paddingVertical: 0 }}>
            {data.threads.map((t) => (
              <ListRow key={t.id} icon="message-square" label={t.subject} detail={`${t.status === 'answered' ? 'Answered' : t.status === 'closed' ? 'Closed' : 'Waiting for a reply'} · ${t.last_message_label}${t.unread ? ` · ${t.unread} new` : ''}`}
                onPress={() => router.push({ pathname: '/support/[id]', params: { id: t.id } })} />
            ))}
          </Card>
        </Section>
      ) : null}

      <Section title="Help articles">
        <Card style={{ paddingVertical: 0 }}>
          {data.articles.map((a) => (
            <ListRow key={a.slug} icon="book-open" label={a.title} detail={a.summary} onPress={() => router.push({ pathname: '/help/[slug]', params: { slug: a.slug } })} />
          ))}
        </Card>
        <Row><Badge label="Every article ends with a way to reach a person" tone="muted" icon="user" /></Row>
      </Section>
    </Screen>
  );
}
