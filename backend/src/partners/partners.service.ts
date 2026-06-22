import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from '../auth/auth.service';
import { generateApiKey, generateSecretKey } from '../common/crypto.util';

@Injectable()
export class PartnersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authService: AuthService,
  ) {}

  /**
   * Registers a new partner with a generated API key and webhook secret.
   * The plaintext API key is returned only once — we store a bcrypt hash.
   */
  async register(name: string, callbackUrl: string) {
    const apiKey = generateApiKey();
    const secretKey = generateSecretKey();
    const apiKeyHash = await this.authService.hashApiKey(apiKey);

    const partner = await this.prisma.partner.create({
      data: {
        name,
        apiKeyHash,
        callbackUrl,
        secretKey,
      },
    });

    // Return the plaintext API key — this is the only time it's available
    return {
      id: partner.id,
      name: partner.name,
      apiKey, // plaintext, shown once
      callbackUrl: partner.callbackUrl,
      webhookSecret: secretKey, // used by partner to verify webhook signatures
      createdAt: partner.createdAt,
    };
  }

  /**
   * Returns partner info (without sensitive fields).
   */
  async getPartnerInfo(partnerId: string) {
    const partner = await this.prisma.partner.findUniqueOrThrow({
      where: { id: partnerId },
    });

    return {
      id: partner.id,
      name: partner.name,
      callbackUrl: partner.callbackUrl,
      createdAt: partner.createdAt,
      updatedAt: partner.updatedAt,
    };
  }

  /**
   * Updates a partner's callback URL.
   */
  async updateCallbackUrl(partnerId: string, callbackUrl: string) {
    return this.prisma.partner.update({
      where: { id: partnerId },
      data: { callbackUrl },
    });
  }
}
