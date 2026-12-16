import {
  randomBytes,
  createHash,
  createHmac,
  createCipheriv,
  createDecipheriv,
  timingSafeEqual,
} from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Centralized cryptographic & input-hardening primitives.
 */

export function randomId(bytes = 16): string {
  return randomBytes(bytes).toString('base64url');
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString('base64url');
}

export function generateOrderCode(): string {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const suffix = randomBytes(4).toString('hex').toUpperCase();
  return `SSM-${date}-${suffix}`;
}

export function generatePaymentCode(prefix = 'PAY'): string {
  const suffix = randomBytes(5).toString('hex').toUpperCase();
  return `${prefix}-${suffix}`;
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Constant-time string comparison to avoid timing side-channels on HMAC/token checks.
 * Digests both inputs to fixed 32-byte SHA-256 buffers so comparison timing is independent
 * of input lengths, while also requiring exact raw byte length equality.
 */
export function timingSafeEqualStr(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  const ah = createHash('sha256').update(ab).digest();
  const bh = createHash('sha256').update(bb).digest();
  const digestsMatch = timingSafeEqual(ah, bh);
  return digestsMatch && ab.length === bb.length;
}

export function hmacSha256Hex(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
}

export function hmacSha512UpperHex(secret: string, payload: string): string {
  return createHmac('sha512', secret).update(payload, 'utf8').digest('hex').toUpperCase();
}

export function fingerprint(obj: Record<string, unknown>): string {
  const sortedKeys = Object.keys(obj).sort();
  const canonical = sortedKeys.map((k) => `${k}=${JSON.stringify(obj[k])}`).join('&');
  return sha256Hex(canonical);
}

// --- AES-256-GCM Delivery At-Rest Encryption --------------------------------

export interface EncryptedEnvelope {
  __enc: 'aes-256-gcm:v1';
  iv: string;
  tag: string;
  ct: string;
}

function getEncryptionKeyBuffer(): Buffer {
  const raw = env.DELIVERY_ENCRYPTION_KEY?.trim() || 'ssoma-dev-fallback-key-override-in-prod';
  if (/^[0-9a-fA-F]{64}$/.test(raw) && !/^0+$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }
  return createHash('sha256').update(raw, 'utf8').digest();
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).__enc === 'aes-256-gcm:v1' &&
    typeof (value as Record<string, unknown>).iv === 'string' &&
    typeof (value as Record<string, unknown>).tag === 'string' &&
    typeof (value as Record<string, unknown>).ct === 'string'
  );
}

export function encryptSensitivePayload(payload: unknown): EncryptedEnvelope {
  if (isEncryptedEnvelope(payload)) return payload;
  const key = getEncryptionKeyBuffer();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    __enc: 'aes-256-gcm:v1',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ct: encrypted.toString('base64'),
  };
}

export function decryptSensitivePayload<T = unknown>(stored: unknown): T | null {
  if (stored === null || stored === undefined) return null;
  if (!isEncryptedEnvelope(stored)) {
    return stored as T;
  }
  const key = getEncryptionKeyBuffer();
  const decipher = createDecipheriv(
    'aes-256-gcm',
    key,
    Buffer.from(stored.iv, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(stored.ct, 'base64')),
    decipher.final(),
  ]);
  return JSON.parse(decrypted.toString('utf8')) as T;
}

// --- Bot <-> Backend Signed Request Protocol --------------------------------

export function computeBotSignature(
  secret: string,
  timestampSec: string,
  method: string,
  path: string,
  rawBody: string,
): string {
  const bodyHash = sha256Hex(rawBody);
  const canonical = `${timestampSec}.${method.toUpperCase()}.${path}.${bodyHash}`;
  return hmacSha256Hex(secret, canonical);
}

export function verifyBotSignature(params: {
  secret: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  method: string;
  path: string;
  rawBody: string;
  maxSkewSeconds?: number;
}): boolean {
  const {
    secret,
    timestampHeader,
    signatureHeader,
    method,
    path,
    rawBody,
    maxSkewSeconds = 60,
  } = params;
  const cleanSecret = secret.trim();
  const cleanTs = timestampHeader?.trim();
  const cleanSig = signatureHeader?.trim().toLowerCase();
  if (!cleanSecret || cleanSecret.length < 16 || !cleanTs || !cleanSig) return false;
  if (!/^\d+$/.test(cleanTs)) return false;
  const ts = Number(cleanTs);
  if (!Number.isSafeInteger(ts)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - ts) > maxSkewSeconds) return false;
  const expected = computeBotSignature(cleanSecret, cleanTs, method, path, rawBody);
  return timingSafeEqualStr(expected, cleanSig);
}

// --- Recursive NoSQL Operator Sanitizer -------------------------------------

export function sanitizeMongoInput<T>(input: T): T {
  if (Array.isArray(input)) {
    return input.map((item) => sanitizeMongoInput(item)) as unknown as T;
  }
  if (input !== null && typeof input === 'object' && !(input instanceof Date) && !Buffer.isBuffer(input)) {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
      if (key.startsWith('$') || key.includes('.')) {
        continue;
      }
      clean[key] = sanitizeMongoInput(val);
    }
    return clean as T;
  }
  return input;
}
