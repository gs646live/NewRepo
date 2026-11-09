import Constants from 'expo-constants';
import { Platform } from 'react-native';

/** Working name — the final public name is Decision 1 in the build package. Change it here only. */
export const APP_NAME = process.env.EXPO_PUBLIC_APP_NAME || 'Credit Repair App';

// The local Supabase stack's anon key is the same public demo key for every developer machine.
// Production builds set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY (see README).
const LOCAL_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';

function resolveSupabaseUrl(): string {
  const configured = process.env.EXPO_PUBLIC_SUPABASE_URL;
  if (Platform.OS === 'web') {
    // A path ("/supabase") means "same origin as this page" — used behind a dev proxy.
    if (configured?.startsWith('/') && typeof window !== 'undefined') return `${window.location.origin}${configured}`;
    return configured || 'http://127.0.0.1:54321';
  }
  if (configured && !configured.startsWith('/')) return configured;
  // In Expo Go on a phone, reach the Supabase stack on the computer running `expo start`.
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host || '127.0.0.1'}:54321`;
}

export const SUPABASE_URL = resolveSupabaseUrl().replace(/\/$/, '');
export const SUPABASE_ANON_KEY = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || LOCAL_ANON_KEY;
export const API_URL = `${SUPABASE_URL}/functions/v1/api`;
export const FREE_REPORTS_URL = 'https://www.annualcreditreport.com';
export const IDENTITY_THEFT_URL = 'https://www.identitytheft.gov';
export const APPLE_SUBSCRIPTIONS_URL = 'https://apps.apple.com/account/subscriptions';
