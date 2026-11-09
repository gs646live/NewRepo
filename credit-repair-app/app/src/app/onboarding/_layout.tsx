import { Stack } from 'expo-router';
import { usePalette } from '@/theme/tokens';

export default function OnboardingLayout() {
  const p = usePalette();
  return (
    <Stack
      screenOptions={{
        title: '',
        headerStyle: { backgroundColor: p.background },
        headerTintColor: p.navy,
        headerShadowVisible: false,
        headerBackTitle: 'Back',
        contentStyle: { backgroundColor: p.background },
      }}>
      <Stack.Screen name="welcome" options={{ headerShown: false }} />
    </Stack>
  );
}
