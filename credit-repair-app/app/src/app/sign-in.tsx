import { router } from 'expo-router';
import { useState } from 'react';
import { supabase } from '@/lib/supabase';
import { Banner, Button, Field, Screen, T } from '@/components/ui';
import { STEP_ROUTES, useSession } from '@/lib/session';

export default function SignIn() {
  const { refresh } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  return (
    <Screen
      footer={
        <Button
          testID="sign-in"
          label="Sign in"
          disabled={!email || !password}
          onPress={async () => {
            setError(null);
            const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
            if (e) return setError('That email and password don’t match an account.');
            const me = await refresh();
            router.replace((STEP_ROUTES[me?.onboarding.next_step ?? 'done'] ?? '/home') as never);
          }}
        />
      }>
      <T variant="title">Welcome back</T>
      <Field testID="email" label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field testID="password" label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
      {error ? <Banner tone="red" icon="alert-circle">{error}</Banner> : null}
    </Screen>
  );
}
