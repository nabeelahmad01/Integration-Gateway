import { Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { Partner } from '@prisma/client';

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Validates an API key against stored hashes.
   * Returns the partner if valid, throws UnauthorizedException otherwise.
   */
  async validateApiKey(apiKey: string): Promise<Partner> {
    if (!apiKey) {
      throw new UnauthorizedException({
        error: 'AUTHENTICATION_ERROR',
        code: 'MISSING_API_KEY',
        message: 'X-API-Key header is required',
      });
    }

    // Find all partners and check the hash — bcrypt hashes include salt,
    // so we can't do a direct DB lookup. In production at scale, we'd use
    // a hash prefix index or a faster hashing algorithm for API keys.
    const partners = await this.prisma.partner.findMany();

    for (const partner of partners) {
      const isValid = await bcrypt.compare(apiKey, partner.apiKeyHash);
      if (isValid) {
        return partner;
      }
    }

    throw new UnauthorizedException({
      error: 'AUTHENTICATION_ERROR',
      code: 'INVALID_API_KEY',
      message: 'The provided API key is invalid',
    });
  }

  /**
   * Hashes an API key for secure storage using bcrypt.
   */
  async hashApiKey(apiKey: string): Promise<string> {
    return bcrypt.hash(apiKey, 12);
  }
}
