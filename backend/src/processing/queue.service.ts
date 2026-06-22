import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';

export const JOB_PROCESSING_QUEUE = 'job-processing';
export const WEBHOOK_DELIVERY_QUEUE = 'webhook-delivery';

@Injectable()
export class QueueService {
  constructor(
    @InjectQueue(JOB_PROCESSING_QUEUE) private readonly processingQueue: Queue,
    @InjectQueue(WEBHOOK_DELIVERY_QUEUE) private readonly webhookQueue: Queue,
  ) {}

  /**
   * Adds a job to the processing queue for async execution.
   */
  async enqueueJob(jobId: string): Promise<void> {
    await this.processingQueue.add(
      'process-job',
      { jobId },
      {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 5000,
        },
        removeOnComplete: 100, // keep last 100 completed for debugging
        removeOnFail: 200,
      },
    );
  }

  /**
   * Adds a webhook delivery task to the queue with exponential backoff.
   * Retry schedule: immediate, 30s, 2min, 10min, 1hr — then dead letter.
   */
  async enqueueWebhook(jobId: string, attempt: number = 1): Promise<void> {
    const delays = [0, 30_000, 120_000, 600_000, 3_600_000]; // delays per attempt
    const delay = attempt <= delays.length ? delays[attempt - 1] : undefined;

    if (attempt > 5) {
      // Don't enqueue — let the worker mark it as dead_letter
      return;
    }

    await this.webhookQueue.add(
      'deliver-webhook',
      { jobId, attempt },
      {
        delay: delay || 0,
        attempts: 1, // we manage retries ourselves for precise control
        removeOnComplete: 100,
        removeOnFail: 200,
      },
    );
  }
}
