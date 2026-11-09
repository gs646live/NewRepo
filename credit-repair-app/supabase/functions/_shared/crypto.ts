// Field-level encryption for PII (the 🔒 fields), file encryption for objects in Storage, hashing,
// and signed download tokens.
//
// Keys come from the FIELD_ENCRYPTION_KEYS secret: a comma-separated list of `id:base64key` pairs,
// each key 32 random bytes. The first key encrypts; every listed key can decrypt, which allows key
// rotation without rewriting data at once. Generate one with `npm run setup` (local) or:
//   openssl rand -base64 32
// Never log decrypted values.

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Byte arrays backed by a plain ArrayBuffer (what WebCrypto accepts). */
export type Bytes = Uint8Array<ArrayBuffer>;

interface KeyRing {
  currentId: string;
  aes: Map<string, CryptoKey>;
  hmac: CryptoKey;
}

let ringPromise: Promise<KeyRing> | null = null;

function b64ToBytes(b64: string): Bytes {
  const bin = atob(b64.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function loadRing(): Promise<KeyRing> {
  const raw = Deno.env.get('FIELD_ENCRYPTION_KEYS') ?? '';
  const pairs = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (!pairs.length) {
    throw new Error('FIELD_ENCRYPTION_KEYS is not set. Run `npm run setup` locally or `supabase secrets set` in production.');
  }
  const aes = new Map<string, CryptoKey>();
  let currentId = '';
  let firstKeyBytes: Bytes | null = null;
  for (const pair of pairs) {
    const idx = pair.indexOf(':');
    if (idx < 1) throw new Error('FIELD_ENCRYPTION_KEYS entries must look like id:base64key');
    const id = pair.slice(0, idx);
    const bytes = b64ToBytes(pair.slice(idx + 1));
    if (bytes.length !== 32) throw new Error(`Encryption key ${id} must be 32 bytes`);
    aes.set(id, await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']));
    if (!currentId) {
      currentId = id;
      firstKeyBytes = bytes;
    }
  }
  // A separate HMAC key derived from the current encryption key (HKDF), used for signed links.
  const hkdfBase = await crypto.subtle.importKey('raw', firstKeyBytes!, 'HKDF', false, ['deriveKey']);
  const hmac = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('credit-repair-app'), info: enc.encode('download-tokens-v1') },
    hkdfBase,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify'],
  );
  return { currentId, aes, hmac };
}

function ring(): Promise<KeyRing> {
  if (!ringPromise) ringPromise = loadRing().catch((e) => {
    ringPromise = null;
    throw e;
  });
  return ringPromise;
}

/** For tests: forget cached keys after changing FIELD_ENCRYPTION_KEYS. */
export function resetKeyCache() {
  ringPromise = null;
}

export async function encryptBytes(plain: Bytes): Promise<Bytes> {
  const r = await ring();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, r.aes.get(r.currentId)!, plain));
  const id = enc.encode(r.currentId);
  // Layout: "CRA1" | idLen (1 byte) | id | iv (12) | ciphertext+tag
  const out = new Uint8Array(4 + 1 + id.length + 12 + ct.length);
  out.set(enc.encode('CRA1'), 0);
  out[4] = id.length;
  out.set(id, 5);
  out.set(iv, 5 + id.length);
  out.set(ct, 5 + id.length + 12);
  return out;
}

export async function decryptBytes(blob: Bytes): Promise<Bytes> {
  if (dec.decode(blob.subarray(0, 4)) !== 'CRA1') throw new Error('Not an encrypted object');
  const idLen = blob[4];
  const id = dec.decode(blob.subarray(5, 5 + idLen));
  const key = (await ring()).aes.get(id);
  if (!key) throw new Error(`Unknown encryption key id ${id}`);
  const iv = blob.subarray(5 + idLen, 5 + idLen + 12);
  const ct = blob.subarray(5 + idLen + 12);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
}

/** Encrypts a PII value for a `_enc` column. null/undefined/'' stay null. */
export async function encryptField(value: string | null | undefined): Promise<string | null> {
  if (value === null || value === undefined || value === '') return null;
  const r = await ring();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, r.aes.get(r.currentId)!, enc.encode(value)));
  return `${r.currentId}.${bytesToB64url(iv)}.${bytesToB64url(ct)}`;
}

export async function decryptField(value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  const [id, ivB64, ctB64] = value.split('.');
  const key = (await ring()).aes.get(id);
  if (!key || !ivB64 || !ctB64) throw new Error('Unreadable encrypted field');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64ToBytes(ivB64) }, key, b64ToBytes(ctB64));
  return dec.decode(pt);
}

export async function encryptJson(value: unknown): Promise<string | null> {
  return value === null || value === undefined ? null : encryptField(JSON.stringify(value));
}

export async function decryptJson<T>(value: string | null | undefined): Promise<T | null> {
  const s = await decryptField(value);
  return s === null ? null : (JSON.parse(s) as T);
}

export async function sha256Hex(input: Bytes | string): Promise<string> {
  const bytes = typeof input === 'string' ? enc.encode(input) : input;
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface DownloadClaims {
  /** user id the link belongs to */
  sub: string;
  /** resource, e.g. "letter:<uuid>", "bundle:<uuid>,<uuid>", "legal:contract" */
  res: string;
  /** expiry, epoch seconds */
  exp: number;
}

/** Short-lived signed link for downloads opened outside the app (Safari, share sheet, print). */
export async function signDownloadToken(sub: string, res: string, ttlSeconds = 300): Promise<string> {
  const claims: DownloadClaims = { sub, res, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = bytesToB64url(enc.encode(JSON.stringify(claims)));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', (await ring()).hmac, enc.encode(body)));
  return `${body}.${bytesToB64url(sig)}`;
}

export async function verifyDownloadToken(token: string): Promise<DownloadClaims | null> {
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const ok = await crypto.subtle.verify('HMAC', (await ring()).hmac, b64ToBytes(sig), enc.encode(body));
  if (!ok) return null;
  try {
    const claims = JSON.parse(dec.decode(b64ToBytes(body))) as DownloadClaims;
    if (typeof claims.exp !== 'number' || claims.exp < Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch {
    return null;
  }
}

/** Constant-time string comparison for shared secrets (webhooks, jobs). */
export function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
