import * as crypto from 'crypto';

/**
 * Encrypts a buffer using AES-256-GCM.
 * The key is expected to be a 64-character hex string (256-bit key).
 * Returns the encrypted buffer, hex-encoded IV, and hex-encoded auth tag.
 */
export function encryptBuffer(
  fileBuffer: Buffer,
  encryptionKey: string,
): { encrypted: Buffer; iv: string; authTag: string } {
  const iv = crypto.randomBytes(12); // Standard GCM IV size is 12 bytes
  const key = Buffer.from(encryptionKey, 'hex');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const encrypted = Buffer.concat([cipher.update(fileBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag().toString('hex');

  return {
    encrypted,
    iv: iv.toString('hex'),
    authTag,
  };
}

/**
 * Decrypts an AES-256-GCM encrypted buffer.
 * The key is expected to be a 64-character hex string (256-bit key).
 * iv and authTag must be hex-encoded strings.
 */
export function decryptBuffer(
  encryptedBuffer: Buffer,
  encryptionKey: string,
  iv: string,
  authTag: string,
): Buffer {
  const key = Buffer.from(encryptionKey, 'hex');
  const ivBuffer = Buffer.from(iv, 'hex');
  const authTagBuffer = Buffer.from(authTag, 'hex');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, ivBuffer);
  decipher.setAuthTag(authTagBuffer);

  return Buffer.concat([decipher.update(encryptedBuffer), decipher.final()]);
}

/**
 * Generates an HMAC-SHA256 signature for a payload using a secret key.
 */
export function signPayload(payload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Verifies an HMAC-SHA256 signature using timing-safe comparison.
 */
export function verifySignature(payload: string, signature: string, secret: string): boolean {
  const expectedSignature = signPayload(payload, secret);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expectedSignature, 'hex'),
    );
  } catch {
    return false;
  }
}

/**
 * Generates a base64url-encoded, signed download token containing the job details and expiration.
 */
export function generateDownloadToken(
  jobId: string,
  partnerId: string,
  ttlMinutes: number,
  secret: string,
): string {
  const expiresAt = Date.now() + ttlMinutes * 60 * 1000;
  const payloadObj = { jobId, partnerId, expiresAt };
  const payloadBase64 = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(payloadBase64).digest('hex');
  return `${payloadBase64}.${signature}`;
}

/**
 * Verifies a download token, returning the decoded payload if valid and unexpired.
 */
export function verifyDownloadToken(
  token: string,
  secret: string,
): { jobId: string; partnerId: string; expiresAt: number } | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadBase64, signature] = parts;
  const expectedSignature = crypto.createHmac('sha256', secret).update(payloadBase64).digest('hex');

  let isValid = false;
  try {
    isValid = crypto.timingSafeEqual(
      Buffer.from(signature, 'hex'),
      Buffer.from(expectedSignature, 'hex'),
    );
  } catch {
    return null;
  }

  if (!isValid) return null;

  try {
    const payloadJson = Buffer.from(payloadBase64, 'base64url').toString('utf8');
    const payload = JSON.parse(payloadJson);
    if (!payload || typeof payload !== 'object') return null;
    if (
      typeof payload.jobId !== 'string' ||
      typeof payload.partnerId !== 'string' ||
      typeof payload.expiresAt !== 'number'
    ) {
      return null;
    }
    if (payload.expiresAt < Date.now()) {
      return null; // Token is expired
    }
    return payload;
  } catch {
    return null;
  }
}

/**
 * Generates a secure, cryptographically random API key prefixed with 'igw_'.
 */
export function generateApiKey(): string {
  return `igw_${crypto.randomBytes(32).toString('hex')}`;
}

/**
 * Generates a secure, cryptographically random secret key.
 */
export function generateSecretKey(): string {
  return crypto.randomBytes(32).toString('hex');
}
