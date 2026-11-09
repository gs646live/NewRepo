import { router, useLocalSearchParams } from 'expo-router';
import { openLink } from '@/lib/files';
import { useApi } from '@/lib/hooks';
import { Banner, Button, Card, ErrorNote, Loading, Screen, T } from '@/components/ui';
import { DocumentBody } from '@/components/signature';

interface Article { article: { slug: string; title: string; summary: string; body: string; urgent?: boolean; links?: Array<{ label: string; url: string }> } }

export default function HelpArticle() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { data, error, loading, reload } = useApi<Article>(`/help/${slug}`);
  if (loading) return <Loading />;
  if (error || !data) return <Screen><ErrorNote error={error} onRetry={reload} /></Screen>;
  const a = data.article;
  return (
    <Screen testID="help-article">
      <T variant="title">{a.title}</T>
      {a.urgent ? <Banner tone="amber" icon="alert-triangle">{a.summary}</Banner> : <T tone="secondary">{a.summary}</T>}
      <Card><DocumentBody body={a.body} /></Card>
      {a.links?.map((l) => <Button key={l.url} label={l.label} variant="secondary" icon="external-link" onPress={() => openLink(l.url)} />)}
      <Card tone="navy">
        <T variant="subheading">Still stuck? Message a person.</T>
        <Button label="Message support" icon="message-circle" onPress={() => router.push({ pathname: '/support/new', params: { topic: a.slug === 'identity-theft' ? 'identity_theft' : a.slug === 'court-notice' ? 'court_notice' : 'general' } })} />
      </Card>
    </Screen>
  );
}
