// Private Storage buckets. Every object is encrypted here before upload, on top of Supabase's own
// encryption at rest, and the database keeps only the (encrypted) object key and a SHA-256 hash.

import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.119.0';
import { type Bytes, decryptBytes, decryptField, encryptBytes, encryptField } from './crypto.ts';

let client: SupabaseClient | null = null;

export function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    const first = Object.values(keys)[0];
    if (typeof first === 'string') return first;
  } catch { /* fall through */ }
  throw new Error('No Supabase service key available to the Edge Function');
}

export function supabaseAdmin(): SupabaseClient {
  if (!client) {
    client = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

export type Bucket = 'reports' | 'letters' | 'documents';

/** Encrypts and stores bytes. Returns the encrypted object reference for a `_ref_enc` column. */
export async function putObject(bucket: Bucket, path: string, bytes: Bytes): Promise<string> {
  const blob = await encryptBytes(bytes);
  const { error } = await supabaseAdmin().storage.from(bucket).upload(path, blob, {
    contentType: 'application/octet-stream',
    upsert: true,
  });
  if (error) throw new Error(`Storage upload failed: ${error.message}`);
  return (await encryptField(`${bucket}/${path}`))!;
}

export async function getObject(ref: string): Promise<Bytes> {
  const { bucket, path } = await resolveRef(ref);
  const { data, error } = await supabaseAdmin().storage.from(bucket).download(path);
  if (error || !data) throw new Error(`Storage download failed: ${error?.message ?? 'no data'}`);
  return await decryptBytes(new Uint8Array(await data.arrayBuffer()));
}

export async function removeObject(ref: string | null | undefined): Promise<void> {
  if (!ref) return;
  const { bucket, path } = await resolveRef(ref);
  await supabaseAdmin().storage.from(bucket).remove([path]);
}

async function resolveRef(ref: string): Promise<{ bucket: Bucket; path: string }> {
  const plain = await decryptField(ref);
  if (!plain) throw new Error('Empty storage reference');
  const idx = plain.indexOf('/');
  return { bucket: plain.slice(0, idx) as Bucket, path: plain.slice(idx + 1) };
}
