// Screen 1.6 — Written contract: services, $24.99/month, billing in arrears, the 3-business-day
// cancellation right (in bold near the signature), one-tap in-app cancellation. Typed legal name +
// "Agree and sign". A copy is emailed and kept in Billing.
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { openPdf } from '@/lib/files';
import { STEP_ROUTES, useSession } from '@/lib/session';
import { Banner, Button, Card, Field, Loading, Screen, T } from '@/components/ui';
import { DocumentBody } from '@/components/signature';

interface ContractDoc {
  document: { version: string; status: string; summary: string[]; body: string };
  cancel_deadline_if_signed_now: { label: string; date: string } | null;
}

export default function Contract() {
  const { me, refresh } = useSession();
  const [doc, setDoc] = useState<ContractDoc | null>(null);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<ContractDoc>('/legal/contract').then(setDoc).catch((e) => setError(errorMessage(e)));
  }, []);
  if (!doc) return error ? <Screen><Banner tone="red">{error}</Banner></Screen> : <Loading />;
  const legalName = me?.profile.full_name ?? '';

  return (
    <Screen
      footer={
        <>
          {error ? <Banner tone="red" icon="alert-circle">{error}</Banner> : null}
          <Button
            testID="agree-sign"
            label="Agree and sign"
            disabled={name.trim().length < 3}
            onPress={async () => {
              setError(null);
              try {
                await api('/onboarding/contract', { body: { version: doc.document.version, typed_name: name } });
                const next = await refresh();
                router.replace((STEP_ROUTES[next?.onboarding.next_step ?? 'cancellation_notice'] ?? '/onboarding/cancellation-notice') as never);
              } catch (e) {
                setError(errorMessage(e));
              }
            }}
          />
        </>
      }>
      <T variant="title">Your contract</T>
      {doc.document.status === 'draft' ? <Banner tone="amber" icon="alert-triangle">Draft {doc.document.version} for counsel review — not for use with real customers yet.</Banner> : null}
      <Card tone="navy">
        <T variant="small" tone="secondary" style={{ fontWeight: '700' }}>PLAIN-ENGLISH SUMMARY — THE FULL CONTRACT IS BELOW</T>
        {doc.document.summary.map((s) => <T key={s}>• {s}</T>)}
      </Card>
      <Card>
        <DocumentBody body={doc.document.body} />
      </Card>
      <Button label="Download a copy (PDF)" variant="secondary" icon="download" onPress={async () => {
        const { url } = await api<{ url: string }>('/legal/contract/link', { body: {} });
        await openPdf(url, 'download', 'contract.pdf');
      }} />
      {doc.cancel_deadline_if_signed_now ? (
        <Card tone="green">
          <T variant="subheading">If you sign now</T>
          <T>You can cancel for any reason and owe nothing until {doc.cancel_deadline_if_signed_now.label}.</T>
        </Card>
      ) : null}
      <Card>
        <T variant="subheading">Sign</T>
        <Field
          testID="typed-name"
          label="Type your full legal name"
          hint={legalName ? `As it appears in your details: ${legalName}` : undefined}
          value={name}
          onChangeText={setName}
          autoCapitalize="words"
          autoComplete="name"
        />
        <T variant="small" tone="secondary">Typing your name and tapping “Agree and sign” is your electronic signature on this contract.</T>
      </Card>
    </Screen>
  );
}
