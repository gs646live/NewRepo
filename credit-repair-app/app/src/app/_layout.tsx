import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '@/lib/session';
import { usePalette } from '@/theme/tokens';

export default function RootLayout() {
  const scheme = useColorScheme();
  const p = usePalette();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const theme = { ...base, colors: { ...base.colors, background: p.background, card: p.background, text: p.ink, primary: p.navy, border: p.border } };
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <ThemeProvider value={theme}>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
          <Stack
            screenOptions={{
              headerStyle: { backgroundColor: p.background },
              headerTintColor: p.navy,
              headerTitleStyle: { color: p.ink, fontWeight: '600' },
              headerShadowVisible: false,
              contentStyle: { backgroundColor: p.background },
              headerBackTitle: 'Back',
            }}>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="onboarding" options={{ headerShown: false }} />
            <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'Home' }} />
            <Stack.Screen name="sign-in" options={{ title: 'Sign in' }} />
            <Stack.Screen name="upload" options={{ title: 'Upload a report' }} />
            <Stack.Screen name="analysis" options={{ title: 'Your report' }} />
            <Stack.Screen name="picker" options={{ title: 'Pick items to dispute' }} />
            <Stack.Screen name="letter/[id]" options={{ title: 'Letter' }} />
            <Stack.Screen name="letter/details/[disputeId]" options={{ title: 'Finish this letter' }} />
            <Stack.Screen name="dispute/[id]" options={{ title: 'Dispute' }} />
            <Stack.Screen name="billing" options={{ title: 'Billing' }} />
            <Stack.Screen name="cancel" options={{ title: 'Cancel subscription' }} />
            <Stack.Screen name="support/index" options={{ title: 'Support' }} />
            <Stack.Screen name="support/new" options={{ title: 'Message support' }} />
            <Stack.Screen name="support/[id]" options={{ title: 'Conversation' }} />
            <Stack.Screen name="help/[slug]" options={{ title: 'Help' }} />
            <Stack.Screen name="settings" options={{ title: 'Settings' }} />
            <Stack.Screen name="profile" options={{ title: 'Your details' }} />
            <Stack.Screen name="legal/[type]" options={{ title: 'Legal document' }} />
          </Stack>
        </ThemeProvider>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
