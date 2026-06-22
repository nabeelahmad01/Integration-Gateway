import {
  encryptBuffer,
  decryptBuffer,
  signPayload,
  verifySignature,
  generateDownloadToken,
  verifyDownloadToken,
  generateApiKey,
  generateSecretKey,
} from '../common/crypto.util';

describe('Crypto Utilities', () => {
  const testKey = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2';

  describe('AES-256-GCM Encryption', () => {
    it('should encrypt and decrypt a buffer correctly', () => {
      const original = Buffer.from('Hello, Integration Gateway!');
      const { encrypted, iv, authTag } = encryptBuffer(original, testKey);

      expect(encrypted).not.toEqual(original);
      expect(iv).toBeDefined();
      expect(authTag).toBeDefined();

      const decrypted = decryptBuffer(encrypted, testKey, iv, authTag);
      expect(decrypted.toString()).toBe('Hello, Integration Gateway!');
    });

    it('should produce different ciphertexts for the same plaintext (random IV)', () => {
      const data = Buffer.from('Same data, different encryption');
      const result1 = encryptBuffer(data, testKey);
      const result2 = encryptBuffer(data, testKey);

      expect(result1.iv).not.toBe(result2.iv);
      expect(result1.encrypted).not.toEqual(result2.encrypted);
    });

    it('should fail decryption with wrong key', () => {
      const data = Buffer.from('Secret data');
      const { encrypted, iv, authTag } = encryptBuffer(data, testKey);
      const wrongKey = 'b1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2';

      expect(() => decryptBuffer(encrypted, wrongKey, iv, authTag)).toThrow();
    });
  });

  describe('HMAC Signing', () => {
    it('should sign and verify a payload', () => {
      const payload = JSON.stringify({ jobId: '123', status: 'completed' });
      const secret = 'my-webhook-secret';

      const signature = signPayload(payload, secret);
      expect(verifySignature(payload, signature, secret)).toBe(true);
    });

    it('should reject tampered payloads', () => {
      const payload = JSON.stringify({ jobId: '123', status: 'completed' });
      const secret = 'my-webhook-secret';

      const signature = signPayload(payload, secret);
      const tampered = JSON.stringify({ jobId: '123', status: 'failed' });

      expect(verifySignature(tampered, signature, secret)).toBe(false);
    });

    it('should reject wrong secret', () => {
      const payload = 'test payload';
      const signature = signPayload(payload, 'correct-secret');

      expect(verifySignature(payload, signature, 'wrong-secret')).toBe(false);
    });
  });

  describe('Download Tokens', () => {
    const secret = 'download-secret-key';

    it('should generate and verify a valid token', () => {
      const token = generateDownloadToken('job-123', 'partner-456', 15, secret);
      const decoded = verifyDownloadToken(token, secret);

      expect(decoded).not.toBeNull();
      expect(decoded!.jobId).toBe('job-123');
      expect(decoded!.partnerId).toBe('partner-456');
      expect(decoded!.expiresAt).toBeGreaterThan(Date.now());
    });

    it('should reject expired tokens', () => {
      // Generate a token with -1 minute TTL (already expired)
      const token = generateDownloadToken('job-123', 'partner-456', -1, secret);
      const decoded = verifyDownloadToken(token, secret);

      expect(decoded).toBeNull();
    });

    it('should reject tokens with wrong secret', () => {
      const token = generateDownloadToken('job-123', 'partner-456', 15, secret);
      const decoded = verifyDownloadToken(token, 'wrong-secret');

      expect(decoded).toBeNull();
    });

    it('should reject malformed tokens', () => {
      expect(verifyDownloadToken('not-a-valid-token', secret)).toBeNull();
      expect(verifyDownloadToken('', secret)).toBeNull();
      expect(verifyDownloadToken('a.b.c', secret)).toBeNull();
    });
  });

  describe('Key Generation', () => {
    it('should generate unique API keys with prefix', () => {
      const key1 = generateApiKey();
      const key2 = generateApiKey();

      expect(key1).toMatch(/^igw_[a-f0-9]{64}$/);
      expect(key2).toMatch(/^igw_[a-f0-9]{64}$/);
      expect(key1).not.toBe(key2);
    });

    it('should generate unique secret keys', () => {
      const secret1 = generateSecretKey();
      const secret2 = generateSecretKey();

      expect(secret1).toMatch(/^[a-f0-9]{64}$/);
      expect(secret1).not.toBe(secret2);
    });
  });
});
