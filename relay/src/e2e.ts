import crypto from 'node:crypto';

const E2E_AAD = Buffer.from('cmux-relay-v1', 'utf8');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export interface E2eEnvelope {
  e2e: 1;
  iv: string;
  ct: string;
}

export function generateE2eKey(): string {
  return crypto.randomBytes(KEY_BYTES).toString('base64url');
}

export function parseE2eKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
    const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
    const buf = Buffer.from(normalized + pad, 'base64');
    if (buf.length !== KEY_BYTES) return null;
    return buf;
  } catch {
    return null;
  }
}

export function encryptE2eMessage(key: Buffer, plaintext: string): string {
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(E2E_AAD);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Concatenate ciphertext + 16-byte tag so WebCrypto AES-GCM decrypts directly
  const combined = Buffer.concat([encrypted, tag]);
  const env: E2eEnvelope = {
    e2e: 1,
    iv: iv.toString('base64url'),
    ct: combined.toString('base64url'),
  };
  return JSON.stringify(env);
}

export function isE2eEnvelope(value: unknown): value is E2eEnvelope {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return rec.e2e === 1 && typeof rec.iv === 'string' && typeof rec.ct === 'string';
}

export function decryptE2eEnvelope(key: Buffer, envelope: E2eEnvelope): string {
  const iv = Buffer.from(envelope.iv, 'base64url');
  const combined = Buffer.from(envelope.ct, 'base64url');
  if (iv.length !== IV_BYTES || combined.length < TAG_BYTES) {
    throw new Error('Malformed E2E payload');
  }
  const ciphertext = combined.subarray(0, combined.length - TAG_BYTES);
  const tag = combined.subarray(combined.length - TAG_BYTES);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(E2E_AAD);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plain.toString('utf8');
}
