import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PdfService } from './pdf.service';
import { QueueService, JOB_PROCESSING_QUEUE } from './queue.service';

/**
 * Worker that processes jobs asynchronously off the request thread.
 *
 * Processing flow:
 * 1. Mark job as "processing"
 * 2. Simulate processing work (2-10 second delay, with occasional failure)
 * 3. Generate a PDF report
 * 4. Mark job as "completed"
 * 5. Enqueue webhook delivery
 *
 * Tradeoff: We use BullMQ with Redis as a persistent queue. This gives us:
 * - Reliable job delivery even if the process crashes mid-processing
 * - Automatic retry with configurable backoff on transient failures
 * - Visibility into queue state (pending, active, completed, failed)
 * - Horizontal scaling: multiple workers can process jobs in parallel
 *
 * Alternative considered: In-process setInterval/setTimeout — simpler but
 * not crash-resilient, no persistence, and doesn't scale across processes.
 */
@Processor(JOB_PROCESSING_QUEUE)
@Injectable()
export class WorkerService extends WorkerHost {
  private readonly logger = new Logger(WorkerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly pdfService: PdfService,
    private readonly queueService: QueueService,
  ) {
    super();
  }

  async process(job: Job<{ jobId: string }>): Promise<void> {
    const { jobId } = job.data;
    this.logger.log(`Processing job ${jobId}`);

    try {
      // Mark as processing
      await this.prisma.job.update({
        where: { id: jobId },
        data: { status: 'processing' },
      });

      // Simulate processing with a 2-10 second delay
      const delay = Math.floor(Math.random() * 8000) + 2000;
      await new Promise((resolve) => setTimeout(resolve, delay));

      // Simulate occasional failure (~10% of the time)
      if (Math.random() < 0.1) {
        throw new Error('Simulated processing failure — transient error');
      }

      // Fetch job details for PDF generation
      const jobRecord = await this.prisma.job.findUniqueOrThrow({
        where: { id: jobId },
        include: {
          attachments: {
            select: { 
              originalName: true, 
              mimeType: true, 
              sizeBytes: true,
              encryptedPath: true,
              iv: true,
            },
          },
        },
      });

      // Generate PDF report
      const report = await this.pdfService.generateReport(
        jobId,
        jobRecord.metadata as Record<string, unknown>,
        jobRecord.attachments,
      );

      // Mark as completed and store report reference
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: 'completed',
          reportPath: report.encryptedPath,
          reportIv: `${report.iv}:${report.authTag}`,
        },
      });

      this.logger.log(`Job ${jobId} completed successfully`);

      // Enqueue webhook delivery
      await this.queueService.enqueueWebhook(jobId, 1);
    } catch (error: any) {
      this.logger.error(`Job ${jobId} failed: ${error.message}`);

      // Mark as failed
      await this.prisma.job.update({
        where: { id: jobId },
        data: {
          status: 'failed',
          errorMessage: error.message,
        },
      });

      // Re-throw so BullMQ can handle retries
      throw error;
    }
  }
}
