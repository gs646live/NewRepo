import type { Session } from '@supabase/supabase-js';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api } from './api';
import { supabase } from './supabase';
import type { Me } from './types';

interface Eligibility {
  is_adult: boolean | null;
  own_report: boolean | null;
  us_resident: boolean | null;
  state: string | null;
}

interface SessionValue {
  ready: boolean;
  session: Session | null;
  me: Me | null;
  /** Set when the account couldn't be loaded after a few tries (network or server trouble). */
  meError: string | null;
  refresh: () => Promise<Me | null>;
  signOut: () => Promise<void>;
  /** Eligibility answers collected before the account exists (Screen 1.3 → 1.4). */
  eligibility: Eligibility;
  setEligibility: (e: Eligibility) => void;
}

const Ctx = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [meError, setMeError] = useState<string | null>(null);
  const [eligibility, setEligibility] = useState<Eligibility>({ is_adult: null, own_report: null, us_resident: null, state: null });

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (!data.session) setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      if (!s) {
        setMe(null);
        setReady(true);
      }
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const refresh = useCallback(async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) {
      setMe(null);
      return null;
    }
    try {
      const m = await api<Me>('/me');
      setMe(m);
      return m;
    } catch (e) {
      const err = e as { status?: number };
      if (err.status === 401 || err.status === 403) await supabase.auth.signOut();
      throw e;
    }
  }, []);

  const token = session?.access_token;
  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    (async () => {
      // Retry a few times: a brief network or server hiccup shouldn't strand someone on a spinner.
      for (let attempt = 0; attempt < 4 && !cancelled; attempt++) {
        try {
          await refresh();
          setMeError(null);
          break;
        } catch (e) {
          const status = (e as { status?: number }).status;
          if (status === 401 || status === 403) break;
          if (attempt === 3) setMeError(e instanceof Error ? e.message : 'We couldn’t load your account.');
          else await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        }
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [token, refresh]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setMe(null);
  }, []);

  const value = useMemo(() => ({ ready, session, me, meError, refresh, signOut, eligibility, setEligibility }), [ready, session, me, meError, refresh, signOut, eligibility]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSession must be used inside SessionProvider');
  return v;
}

export const STEP_ROUTES: Record<string, string> = {
  eligibility: '/onboarding/eligibility',
  account: '/onboarding/account',
  disclosure: '/onboarding/disclosure',
  contract: '/onboarding/contract',
  cancellation_notice: '/onboarding/cancellation-notice',
  plan: '/onboarding/plan',
  done: '/home',
};
