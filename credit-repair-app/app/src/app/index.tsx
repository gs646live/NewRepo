import { Redirect } from 'expo-router';
import { LoadFailed, Loading } from '@/components/ui';
import { STEP_ROUTES, useSession } from '@/lib/session';

/** Sends people to the right place: sign-up flow, the next legal step they haven't finished, or Home. */
export default function Gate() {
  const { ready, session, me, meError, refresh } = useSession();
  if (session && !me && meError) return <LoadFailed message={meError} onRetry={() => refresh().catch(() => {})} />;
  if (!ready || (session && !me)) return <Loading />;
  if (!session || !me) return <Redirect href="/onboarding/welcome" />;
  return <Redirect href={(STEP_ROUTES[me.onboarding.next_step] ?? '/home') as never} />;
}
