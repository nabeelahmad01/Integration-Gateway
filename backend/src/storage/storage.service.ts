import { Injectable, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { existsSync, mkdirSync, writeFileSync, readFileSync, unlinkSync } from 'fs';
import { join } from 'path';
import { encryptBuffer, decryptBuffer } from '../common/crypto.util';

/**
 * Handles secure file storage with AES-256-GCM encryption at rest.
 * All files are encrypted before being written to disk, ensuring that
 * even if storage is compromised, data remains protected.
 */
@Injectable()
export class StorageService implements OnModuleInit {
  private uploadsDir: string;
  private reportsDir: string;
  private encryptionKey: string;

  constructor(private readonly config: ConfigService) {
    this.uploadsDir = join(process.cwd(), 'uploads');
    this.reportsDir = join(process.cwd(), 'reports');
    this.encryptionKey = this.config.get<string>('ENCRYPTION_KEY', '');
  }

  onModuleInit() {
    // Ensure storage directories exist
    if (!existsSync(this.uploadsDir)) mkdirSync(this.uploadsDir, { recursive: true });
    if (!existsSync(this.reportsDir)) mkdirSync(this.reportsDir, { recursive: true });
  }

  /**
   * Encrypts and stores a file on disk.
   * Returns the encrypted file path, IV, and auth tag needed for decryption.
   */
  async storeFile(
    fileBuffer: Buffer,
    filename: string,
    subdir: 'uploads' | 'reports' = 'uploads',
  ): Promise<{ encryptedPath: string; iv: string; authTag: string }> {
    const baseDir = subdir === 'uploads' ? this.uploadsDir : this.reportsDir;
    const encryptedPath = join(baseDir, `${Date.now()}-${filename}.enc`);

    const { encrypted, iv, authTag } = encryptBuffer(fileBuffer, this.encryptionKey);
    writeFileSync(encryptedPath, encrypted);

    return { encryptedPath, iv, authTag };
  }

  /**
   * Reads and decrypts a file from disk.
   */
  async readFile(encryptedPath: string, iv: string, authTag: string): Promise<Buffer> {
    const encrypted = readFileSync(encryptedPath);
    return decryptBuffer(encrypted, this.encryptionKey, iv, authTag);
  }

  /**
   * Deletes an encrypted file from disk.
   */
  async deleteFile(encryptedPath: string): Promise<void> {
    if (existsSync(encryptedPath)) {
      unlinkSync(encryptedPath);
    }
  }
}
