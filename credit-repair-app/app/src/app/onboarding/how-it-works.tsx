// Screen 1.2 — How it works: three panels and honest timing.
import { router } from 'expo-router';
import { Button, Card, Row, Screen, Stack, T } from '@/components/ui';
import { Illustration, StepText } from '@/components/signature';
import { space } from '@/theme/tokens';

const PANELS = [
  { kind: 'folder' as const, title: '1. Upload your report', body: 'Get your free reports at annualcreditreport.com and upload the PDFs. We explain what’s on them in plain English.' },
  { kind: 'envelope' as const, title: '2. Pick items & get letters', body: 'Choose what to challenge. We draft each letter in your name, ready to print, sign, and mail.' },
  { kind: 'calendar' as const, title: '3. Track deadlines & results', body: 'Every letter gets a timeline: when you mailed it, when a reply is due, and what happened.' },
];

export default function HowItWorks() {
  return (
    <Screen footer={<Button testID="hiw-continue" label="Continue" onPress={() => router.push('/onboarding/eligibility')} />}>
      <StepText step={2} />
      <T variant="title">How it works</T>
      <Stack gap={space.md}>
        {PANELS.map((p) => (
          <Card key={p.title}>
            <Row style={{ alignItems: 'flex-start', gap: space.md }}>
              <Illustration kind={p.kind} size={56} />
              <Stack gap={4} style={{ flex: 1 }}>
                <T variant="subheading">{p.title}</T>
                <T variant="small" tone="secondary">{p.body}</T>
              </Stack>
            </Row>
          </Card>
        ))}
      </Stack>
      <Card tone="navy">
        <T variant="subheading">Honest timing</T>
        <T>Bureaus generally have about 30 days to investigate a dispute after they receive it. Some items take more than one round.</T>
      </Card>
    </Screen>
  );
}
