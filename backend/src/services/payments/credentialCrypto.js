import crypto from 'crypto';
import { getJwtSecret } from '../../utils/jwtSecret.js';

// AES-256-GCM envelope encryption for provider credentials stored on
// merchant_payment_accounts.credentials. Key comes from
// PAYMENTS_CREDENTIALS_KEY (64-hex or any string, sha256'd) and falls back
// to a key derived from the JWT secret so credentials are never plaintext
// even when the dedicated env var is not set.

function encryptionKey() {
  const raw = String(process.env.PAYMENTS_CREDENTIALS_KEY || '').trim();
  const material = raw || `jibusales-pay:${getJwtSecret()}`;
  return crypto.createHash('sha256').update(material).digest();
}

export function encryptCredentials(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const plaintext = Buffer.from(JSON.stringify(value ?? {}), 'utf8');
  const data = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    enc: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    data: data.toString('base64'),
  };
}

export function decryptCredentials(stored) {
  if (!stored || typeof stored !== 'object') return {};
  if (!stored.enc || !stored.iv || !stored.tag || !stored.data) return {};
  try {
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      encryptionKey(),
      Buffer.from(stored.iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(stored.data, 'base64')),
      decipher.final(),
    ]);
    return JSON.parse(plaintext.toString('utf8')) || {};
  } catch {
    return {};
  }
}
