// Bottom tab bar, 5 tabs: Home · Letters · Tracker · Progress · More. Icons always with text labels.
import Feather from '@expo/vector-icons/Feather';
import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import { LoadFailed, Loading } from '@/components/ui';
import { STEP_ROUTES, useSession } from '@/lib/session';
import { usePalette } from '@/theme/tokens';

export default function TabsLayout() {
  const { ready, session, me, meError, refresh } = useSession();
  const p = usePalette();
  if (session && !me && meError) return <LoadFailed message={meError} onRetry={() => refresh().catch(() => {})} />;
  if (!ready || (session && !me)) return <Loading />;
  if (!session || !me) return <Redirect href="/" />;
  if (me.onboarding.next_step !== 'done') return <Redirect href={STEP_ROUTES[me.onboarding.next_step] as never} />;
  const icon = (name: keyof typeof Feather.glyphMap) => (props: { color: unknown }) => <Feather name={name} size={22} color={(props.color as string) ?? p.navy} />;
  const ready2mail = me.counts?.letters_ready ?? 0;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: p.navy,
        tabBarInactiveTintColor: p.inkSecondary,
        tabBarStyle: { backgroundColor: p.surface, borderTopColor: p.border, minHeight: 62, paddingTop: 4 },
        tabBarLabelStyle: { fontSize: 13, fontWeight: '600' },
        headerStyle: { backgroundColor: p.background },
        headerShadowVisible: false,
        headerTitleStyle: { color: p.ink, fontWeight: '600', fontSize: 20 },
        sceneStyle: { backgroundColor: p.background },
      }}>
      <Tabs.Screen name="home" options={{ title: 'Home', tabBarIcon: icon('home') }} />
      <Tabs.Screen
        name="letters"
        options={{
          title: 'Letters',
          tabBarIcon: icon('file-text'),
          tabBarBadge: ready2mail || undefined,
          tabBarBadgeStyle: { backgroundColor: p.navy, color: p.onNavy, fontSize: 12 },
        }}
      />
      <Tabs.Screen name="tracker" options={{ title: 'Tracker', tabBarIcon: icon('clock') }} />
      <Tabs.Screen name="progress" options={{ title: 'Progress', tabBarIcon: icon('bar-chart-2') }} />
      <Tabs.Screen name="more" options={{ title: 'More', tabBarIcon: icon('menu') }} />
    </Tabs>
  );
}
