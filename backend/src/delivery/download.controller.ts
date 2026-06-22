import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  Res,
  Req,
  UseGuards,
  NotFoundException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { Request } from 'express';
import { Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { AuthenticatedPartner } from '../auth/partner.decorator';
import { WebhookService } from './webhook.service';
import { verifyDownloadToken, generateDownloadToken } from '../common/crypto.util';
import { Partner } from '@prisma/client';

@Controller()
export class DownloadController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly webhookService: WebhookService,
  ) {}

  /**
   * GET /v1/download/:jobId?token=<signed_token>
   *
   * Serves the generated PDF report via a short-lived, signed download link.
   * The token encodes the jobId, partnerId, and expiration time, signed with HMAC.
   * No permanent public URLs are ever created.
   */
  @Get('download/:jobId')
  async downloadReport(
    @Param('jobId') jobId: string,
    @Query('token') token: string,
    @Res() res: Response,
  ) {
    if (!token) {
      throw new UnauthorizedException({
        error: 'AUTHENTICATION_ERROR',
        code: 'MISSING_DOWNLOAD_TOKEN',
        message: 'A signed download token is required. Obtain one via the job status endpoint.',
      });
    }

    // Verify the signed, expiring token
    const jwtSecret = this.config.get<string>('JWT_SECRET', 'secret');
    const decoded = verifyDownloadToken(token, jwtSecret);

    if (!decoded) {
      throw new UnauthorizedException({
        error: 'AUTHENTICATION_ERROR',
        code: 'INVALID_OR_EXPIRED_TOKEN',
        message: 'The download token is invalid or has expired. Request a new one.',
      });
    }

    if (decoded.jobId !== jobId) {
      throw new UnauthorizedException({
        error: 'AUTHENTICATION_ERROR',
        code: 'TOKEN_JOB_MISMATCH',
        message: 'The download token does not match the requested job',
      });
    }

    // Fetch the job
    const job = await this.prisma.job.findFirst({
      where: { id: jobId, partnerId: decoded.partnerId },
    });

    if (!job || !job.reportPath || !job.reportIv) {
      throw new NotFoundException({
        error: 'NOT_FOUND',
        code: 'REPORT_NOT_FOUND',
        message: 'The report for this job is not available',
      });
    }

    // Decrypt and serve the report
    const [iv, authTag] = job.reportIv.split(':');
    const reportBuffer = await this.storage.readFile(job.reportPath, iv, authTag);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="report-${jobId}.pdf"`);
    res.setHeader('Content-Length', reportBuffer.length);
    res.send(reportBuffer);
  }

  /**
   * GET /v1/jobs/:id/report-link — Generate a fresh download link for an authenticated partner.
   */
  @Get('jobs/:id/report-link')
  @UseGuards(ApiKeyGuard)
  async getReportLink(
    @Param('id') jobId: string,
    @AuthenticatedPartner() partner: Partner,
  ) {
    const job = await this.prisma.job.findFirst({
      where: { id: jobId, partnerId: partner.id },
    });

    if (!job) {
      throw new NotFoundException({
        error: 'NOT_FOUND',
        code: 'JOB_NOT_FOUND',
        message: 'Job not found',
      });
    }

    if (job.status !== 'completed' || !job.reportPath) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'REPORT_NOT_READY',
        message: 'The report is not yet available for this job',
      });
    }

    const ttl = this.config.get<number>('DOWNLOAD_LINK_TTL_MINUTES', 15);
    const jwtSecret = this.config.get<string>('JWT_SECRET', 'secret');
    const token = generateDownloadToken(jobId, partner.id, ttl, jwtSecret);
    const baseUrl = `http://localhost:${this.config.get('PORT', 3000)}`;

    return {
      downloadUrl: `${baseUrl}/v1/download/${jobId}?token=${token}`,
      expiresIn: `${ttl} minutes`,
    };
  }

  /**
   * POST /v1/jobs/:id/webhook/retry — Re-trigger webhook delivery for a completed job.
   */
  @Post('jobs/:id/webhook/retry')
  @UseGuards(ApiKeyGuard)
  async retriggerWebhook(
    @Param('id') jobId: string,
    @AuthenticatedPartner() partner: Partner,
  ) {
    try {
      const result = await this.webhookService.retriggerWebhook(jobId, partner.id);
      return { message: 'Webhook re-queued for delivery', ...result };
    } catch (error: any) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'WEBHOOK_RETRIGGER_FAILED',
        message: error.message,
      });
    }
  }

  // Webhook Relay for Developer Console visual live stream
  private static webhookCache = new Map<string, any[]>();

  /**
   * POST /v1/webhook-relay/:partnerId
   *
   * Act as a temporary webhook receiver for partners using the console playground.
   * Scopes in-memory log of delivery attempts.
   */
  @Post('webhook-relay/:partnerId')
  async receiveWebhookRelay(
    @Param('partnerId') partnerId: string,
    @Req() req: Request,
  ) {
    const partnerCache = DownloadController.webhookCache.get(partnerId) || [];
    partnerCache.unshift({
      id: Math.random().toString(36).substring(7),
      headers: req.headers,
      body: req.body,
      receivedAt: new Date().toISOString(),
    });
    if (partnerCache.length > 50) {
      partnerCache.pop();
    }
    DownloadController.webhookCache.set(partnerId, partnerCache);
    return { success: true };
  }

  /**
   * GET /v1/webhook-relay
   *
   * Poll for webhooks received by the sandbox relay for the authenticated partner.
   */
  @Get('webhook-relay')
  @UseGuards(ApiKeyGuard)
  async getWebhookRelay(@AuthenticatedPartner() partner: Partner) {
    return DownloadController.webhookCache.get(partner.id) || [];
  }

  /**
   * DELETE /v1/webhook-relay
   *
   * Clear the webhook relay cache for the authenticated partner.
   */
  @Delete('webhook-relay')
  @UseGuards(ApiKeyGuard)
  async clearWebhookRelay(@AuthenticatedPartner() partner: Partner) {
    DownloadController.webhookCache.set(partner.id, []);
    return { success: true };
  }
}
