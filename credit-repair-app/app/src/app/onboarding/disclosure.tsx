// Screen 1.5 — CROA Disclosure "Consumer Credit File Rights Under State and Federal Law".
// Its own screen, separate from the contract. The user must scroll to the end, then tap
// "I have read my rights". E-SIGN consent is a separate, unchecked checkbox. No progress pressure.
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { type NativeScrollEvent, type NativeSyntheticEvent, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, errorMessage } from '@/lib/api';
import { STEP_ROUTES, useSession } from '@/lib/session';
import { Banner, Button, Card, Checkbox, Loading, Stack, T } from '@/components/ui';
import { DocumentBody } from '@/components/signature';
import { MAX_WIDTH, space, usePalette } from '@/theme/tokens';

interface Doc {
  document: { version: string; status: string; title: string; summary: string[]; body: string };
}

export default function Disclosure() {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const { refresh } = useSession();
  const [doc, setDoc] = useState<Doc | null>(null);
  const [esign, setEsign] = useState<Doc | null>(null);
  const [consent, setConsent] = useState(false);
  const [showConsent, setShowConsent] = useState(false);
  const [readToEnd, setReadToEnd] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const size = useRef({ content: 0, layout: 0 });

  useEffect(() => {
    api<Doc>('/legal/disclosure').then(setDoc).catch((e) => setError(errorMessage(e)));
    api<Doc>('/legal/esign_consent').then(setEsign).catch(() => {});
  }, []);

  const check = () => {
    if (size.current.content > 0 && size.current.content <= size.current.layout + 40) setReadToEnd(true);
  };
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
    if (contentOffset.y + layoutMeasurement.height >= contentSize.height - 40) setReadToEnd(true);
  };

  if (!doc) return error ? <View style={{ padding: space.lg }}><Banner tone="red">{error}</Banner></View> : <Loading />;

  return (
    <View style={{ flex: 1, backgroundColor: p.background }}>
      <ScrollView
        testID="disclosure-scroll"
        onScroll={onScroll}
        scrollEventThrottle={64}
        onLayout={(e) => { size.current.layout = e.nativeEvent.layout.height; check(); }}
        onContentSizeChange={(_, h) => { size.current.content = h; check(); }}>
        <View style={{ padding: space.lg, gap: space.md, maxWidth: MAX_WIDTH, width: '100%', alignSelf: 'center' }}>
          <T variant="title">Your rights</T>
          {doc.document.status === 'draft' ? <Banner tone="amber" icon="alert-triangle">Draft {doc.document.version} for counsel review — not for use with real customers yet.</Banner> : null}
          <Card tone="navy">
            <T variant="subheading">Before you read: documents on screen</T>
            <T variant="small">You’ll read your rights and your contract here and sign by typing your name. You can download every document, and ask support for a paper copy anytime, for free.</T>
            <Checkbox testID="esign-consent" label="I agree to receive and sign documents electronically." checked={consent} onChange={setConsent} />
            <Button label={showConsent ? 'Hide the full consent' : 'Read the full consent'} variant="quiet" onPress={() => setShowConsent((v) => !v)} />
            {showConsent && esign ? <DocumentBody body={esign.document.body} /> : null}
          </Card>
          <Card>
            <T variant="small" tone="secondary" style={{ fontWeight: '700' }}>PLAIN-ENGLISH SUMMARY — NOT A SUBSTITUTE FOR THE FULL TEXT BELOW</T>
            {doc.document.summary.map((s) => <T key={s} variant="small">• {s}</T>)}
          </Card>
          <Card>
            <DocumentBody body={doc.document.body} />
          </Card>
          <T variant="small" tone="secondary">Version {doc.document.version}. You’ll get a copy by email, and it’s always in More → Legal documents.</T>
        </View>
      </ScrollView>
      <View style={{ backgroundColor: p.surface, borderTopColor: p.border, borderTopWidth: 1, padding: space.lg, paddingBottom: insets.bottom + space.md }}>
        <Stack gap={space.sm} style={{ maxWidth: MAX_WIDTH, width: '100%', alignSelf: 'center' }}>
          {!readToEnd ? <T variant="small" tone="secondary" center>Scroll to the end to continue.</T> : !consent ? <T variant="small" tone="secondary" center>Check the box about electronic documents to continue.</T> : null}
          {error ? <Banner tone="red">{error}</Banner> : null}
          <Button
            testID="read-rights"
            label="I have read my rights"
            disabled={!readToEnd || !consent}
            onPress={async () => {
              setError(null);
              try {
                if (esign) await api('/onboarding/esign', { body: { version: esign.document.version, agree: true } });
                await api('/onboarding/disclosure', { body: { version: doc.document.version, read_to_end: true } });
                const me = await refresh();
                router.replace((STEP_ROUTES[me?.onboarding.next_step ?? 'contract'] ?? '/onboarding/contract') as never);
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          />
        </Stack>
      </View>
    </View>
  );
}
