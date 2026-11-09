import { Platform } from 'react-native';
import { API_URL, SUPABASE_ANON_KEY, SUPABASE_URL } from './config';
import { supabase } from './supabase';

export class ApiError extends Error {
  constructor(message: string, public code: string, public status: number, public details?: unknown) {
    super(message);
  }
}

const DEVICE = `${Platform.OS} app`;

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown; form?: FormData } = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const headers: Record<string, string> = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token ?? SUPABASE_ANON_KEY}`,
    'x-device': DEVICE,
  };
  let body: BodyInit | undefined;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new ApiError('We couldn’t reach the server. Check your connection and try again.', 'network', 0);
  }
  const text = await res.text();
  let json: { error?: { message?: string; code?: string; details?: unknown } } | null = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!res.ok) {
    throw new ApiError(
      json?.error?.message ?? 'Something went wrong on our side. Please try again — if it keeps happening, message support.',
      json?.error?.code ?? 'error',
      res.status,
      json?.error?.details,
    );
  }
  return json as T;
}

/** Download links come back with the server's own host; point them at the address this app uses. */
export function fileUrl(url: string): string {
  const i = url.indexOf('/functions/v1/');
  return i >= 0 ? `${SUPABASE_URL}${url.slice(i)}` : url;
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : 'Something went wrong. Please try again.';
}
