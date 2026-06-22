import {
  Controller,
  Post,
  Get,
  Param,
  Query,
  Headers,
  Res,
  UseGuards,
  UseInterceptors,
  UploadedFiles,
  HttpStatus,
  ParseIntPipe,
  DefaultValuePipe,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import { JobsService } from './jobs.service';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { AuthenticatedPartner } from '../auth/partner.decorator';
import { Partner } from '@prisma/client';
import { QueueService } from '../processing/queue.service';

@Controller('jobs')
@UseGuards(ApiKeyGuard)
export class JobsController {
  constructor(
    private readonly jobsService: JobsService,
    private readonly queueService: QueueService,
  ) {}

  /**
   * POST /v1/jobs — Submit a new job.
   *
   * Accepts multipart/form-data with:
   *   - metadata (JSON string): { title, description?, callbackUrl? }
   *   - files (binary): one or more images/PDFs, max 25MB each
   *
   * Headers:
   *   - X-API-Key: partner authentication
   *   - X-Idempotency-Key: unique key to prevent duplicate submissions
   *
   * Returns 202 Accepted with the job ID and status polling URL.
   */
  @Post()
  @UseInterceptors(FilesInterceptor('files', 10, { limits: { fileSize: 25 * 1024 * 1024 } }))
  async createJob(
    @AuthenticatedPartner() partner: Partner,
    @Headers('x-idempotency-key') idempotencyKey: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Headers('x-metadata') metadataHeader: string,
    @Res() res: Response,
  ) {
    // Metadata can come from the x-metadata header (for multipart convenience)
    // or from the request body — we check both
    const metadata = metadataHeader || (res.req as any).body?.metadata;

    const result = await this.jobsService.createJob(
      partner,
      metadata,
      files,
      idempotencyKey,
    );

    // If this was an idempotent replay, return the original cached response
    if (result.isIdempotent) {
      return res.status(result.statusCode).json(result.body);
    }

    // Enqueue the job for async processing
    await this.queueService.enqueueJob(result.body.jobId);

    return res.status(HttpStatus.ACCEPTED).json(result.body);
  }

  /**
   * GET /v1/jobs/:id — Poll a job's status.
   */
  @Get(':id')
  async getJob(
    @Param('id') jobId: string,
    @AuthenticatedPartner() partner: Partner,
  ) {
    return this.jobsService.getJob(jobId, partner.id);
  }

  /**
   * GET /v1/jobs — List all jobs for the authenticated partner.
   * Supports pagination via ?page=1&limit=20 and status filtering via ?status=completed.
   */
  @Get()
  async listJobs(
    @AuthenticatedPartner() partner: Partner,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('limit', new DefaultValuePipe(20), ParseIntPipe) limit: number,
    @Query('status') status?: string,
  ) {
    return this.jobsService.listJobs(partner.id, page, limit, status);
  }
}
