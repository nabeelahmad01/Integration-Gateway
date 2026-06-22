import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService, WEBHOOK_DELIVERY_QUEUE } from '../processing/queue.service';
import { signPayload, generateDownloadToken } from '../common/crypto.util';

const MAX_RETRIES = 5;

/**
 * Webhook delivery worker.
 *
 * Delivers job results to partners via their registered callback URL.
 *
 * Retry strategy (exponential backoff):
 *   Attempt 1: Immediate
 *   Attempt 2: After 30 seconds
 *   Attempt 3: After 2 minutes
 *   Attempt 4: After 10 minutes
 *   Attempt 5: After 1 hour
 *   After 5 failures: marked as dead_letter, delivery stops
 *
 * Webhook payload is signed with HMAC-SHA256 using the partner's secret key.
 * The partner verifies the X-Webhook-Signature header to confirm authenticity.
 *
 * Delivery guarantee: at-least-once.
 * The partner should use the jobId to deduplicate — if they receive the same
 * jobId twice, they should skip processing the second time.
 */
@Processor(WEBHOOK_DELIVERY_QUEUE)
@Injectable()
export class WebhookService extends WorkerHost {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queueService: QueueService,
    private readonly config: ConfigService,
  ) {
    super();
  }

  async process(bullJob: Job<{ jobId: string; attempt: number }>): Promise<void> {
    const { jobId, attempt } = bullJob.data;
    this.logger.log(`Webhook delivery for job ${jobId}, attempt ${attempt}`);

    // Fetch the job and its partner
    const job = await this.prisma.job.findUniqueOrThrow({
      where: { id: jobId },
      include: { partner: true },
    });

    // Only deliver webhooks for completed or failed jobs
    if (!['completed', 'failed'].includes(job.status)) {
      this.logger.warn(`Job ${jobId} status is '${job.status}', skipping webhook`);
      return;
    }

    // Determine the callback URL (job-specific override or partner default)
    const metadata = job.metadata as Record<string, unknown>;
    const callbackUrl = (metadata.callbackUrl as string) || job.partner.callbackUrl;

    // Generate an expiring download token for the report (15 min TTL)
    const ttl = this.config.get<number>('DOWNLOAD_LINK_TTL_MINUTES', 15);
    const jwtSecret = this.config.get<string>('JWT_SECRET', 'secret');
    let downloadUrl: string | null = null;

    if (job.status === 'completed' && job.reportPath) {
      const token = generateDownloadToken(jobId, job.partnerId, ttl, jwtSecret);
      const baseUrl = `http://localhost:${this.config.get('PORT', 3000)}`;
      downloadUrl = `${baseUrl}/v1/download/${jobId}?token=${token}`;
    }

    // Build the webhook payload
    const webhookPayload = {
      event: job.status === 'completed' ? 'job.completed' : 'job.failed',
      jobId: job.id,
      status: job.status,
      metadata: job.metadata,
      ...(job.status === 'completed' && { downloadUrl }),
      ...(job.status === 'failed' && { error: job.errorMessage }),
      timestamp: new Date().toISOString(),
    };

    // Sign the payload with the partner's secret key
    const payloadString = JSON.stringify(webhookPayload);
    const signature = signPayload(payloadString, job.partner.secretKey);

    // Create a delivery record
    const delivery = await this.prisma.webhookDelivery.create({
      data: {
        jobId,
        attempt,
        status: 'pending',
      },
    });

    try {
      // Deliver the webhook with a 10-second timeout
      const response = await axios.post(callbackUrl, webhookPayload, {
        headers: {
          'Content-Type': 'application/json',
          'X-Webhook-Signature': signature,
          'X-Webhook-Event': webhookPayload.event,
          'X-Job-Id': jobId,
        },
        timeout: 10000,
        validateStatus: (status) => status >= 200 && status < 300,
      });

      // Success — update delivery record
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: 'success',
          statusCode: response.status,
        },
      });

      this.logger.log(`Webhook delivered for job ${jobId} on attempt ${attempt}`);
    } catch (error: any) {
      const statusCode = error.response?.status || null;
      const errorMessage = error.message || 'Unknown error';

      this.logger.warn(
        `Webhook delivery failed for job ${jobId} (attempt ${attempt}): ${errorMessage}`,
      );

      // Update delivery record as failed
      await this.prisma.webhookDelivery.update({
        where: { id: delivery.id },
        data: {
          status: attempt >= MAX_RETRIES ? 'dead_letter' : 'failed',
          statusCode,
          errorMessage,
        },
      });

      // Retry if we haven't exhausted attempts
      if (attempt < MAX_RETRIES) {
        this.logger.log(`Scheduling retry ${attempt + 1} for job ${jobId}`);
        await this.queueService.enqueueWebhook(jobId, attempt + 1);
      } else {
        this.logger.error(
          `Webhook delivery for job ${jobId} exhausted all ${MAX_RETRIES} retries. Marked as dead_letter.`,
        );
      }
    }
  }

  /**
   * Re-triggers webhook delivery for a completed job.
   * Called when a partner requests re-delivery via the Developer Console.
   */
  async retriggerWebhook(jobId: string, partnerId: string): Promise<{ deliveryId: string }> {
    const job = await this.prisma.job.findFirst({
      where: { id: jobId, partnerId },
    });

    if (!job) {
      throw new Error('Job not found');
    }

    if (job.status !== 'completed' && job.status !== 'failed') {
      throw new Error('Can only re-trigger webhooks for completed or failed jobs');
    }

    await this.queueService.enqueueWebhook(jobId, 1);

    return { deliveryId: `retrigger-${Date.now()}` };
  }
}
