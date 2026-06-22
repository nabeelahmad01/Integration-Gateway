import {
  Injectable,
  BadRequestException,
  NotFoundException,
  ConflictException,
  HttpStatus,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { Partner } from '@prisma/client';

// Allowed file types — only images and PDFs
const ALLOWED_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'application/pdf',
];

const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB per file
const MAX_TOTAL_SIZE = 100 * 1024 * 1024; // 100 MB total
const MAX_FILES = 10;

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /**
   * Creates a new job from a partner submission.
   * Handles validation, idempotency, file storage, and queue dispatch.
   */
  async createJob(
    partner: Partner,
    metadataRaw: string,
    files: Express.Multer.File[],
    idempotencyKey: string,
  ) {
    // --- Validate idempotency key ---
    if (!idempotencyKey) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'MISSING_IDEMPOTENCY_KEY',
        message: 'X-Idempotency-Key header is required to prevent duplicate submissions',
      });
    }

    // --- Check for existing idempotency record ---
    const existingRecord = await this.prisma.idempotencyRecord.findUnique({
      where: {
        partnerId_idempotencyKey: {
          partnerId: partner.id,
          idempotencyKey,
        },
      },
    });

    if (existingRecord) {
      // Return the cached response from the original request
      return {
        statusCode: existingRecord.responseStatus,
        body: JSON.parse(existingRecord.responseBody),
        isIdempotent: true,
      };
    }

    // --- Parse and validate metadata ---
    let metadata: Record<string, unknown>;
    try {
      metadata = JSON.parse(metadataRaw);
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        throw new Error();
      }
    } catch {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'INVALID_METADATA_JSON',
        message: 'The metadata field must be a valid JSON object',
      });
    }

    if (!metadata.title || typeof metadata.title !== 'string') {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'MISSING_REQUIRED_FIELD',
        message: 'metadata.title is required and must be a string',
        details: [{ field: 'metadata.title', rule: 'required' }],
      });
    }

    // --- Validate files ---
    if (!files || files.length === 0) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'NO_FILES_UPLOADED',
        message: 'At least one file attachment is required',
      });
    }

    if (files.length > MAX_FILES) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'TOO_MANY_FILES',
        message: `Maximum ${MAX_FILES} files allowed per submission`,
      });
    }

    let totalSize = 0;
    for (const file of files) {
      // Validate mime type
      if (!ALLOWED_MIME_TYPES.includes(file.mimetype)) {
        throw new BadRequestException({
          error: 'VALIDATION_ERROR',
          code: 'INVALID_FILE_TYPE',
          message: `File '${file.originalname}' has unsupported type '${file.mimetype}'. Accepted: ${ALLOWED_MIME_TYPES.join(', ')}`,
          details: [
            { field: `files`, file: file.originalname, rule: 'fileType', value: file.mimetype },
          ],
        });
      }

      // Validate individual file size
      if (file.size > MAX_FILE_SIZE) {
        throw new BadRequestException({
          error: 'VALIDATION_ERROR',
          code: 'FILE_TOO_LARGE',
          message: `File '${file.originalname}' exceeds the maximum size of ${MAX_FILE_SIZE / 1024 / 1024}MB`,
          details: [
            { field: `files`, file: file.originalname, rule: 'maxSize', value: file.size, limit: MAX_FILE_SIZE },
          ],
        });
      }

      totalSize += file.size;
    }

    // Validate total size
    if (totalSize > MAX_TOTAL_SIZE) {
      throw new BadRequestException({
        error: 'VALIDATION_ERROR',
        code: 'TOTAL_SIZE_EXCEEDED',
        message: `Total upload size ${(totalSize / 1024 / 1024).toFixed(1)}MB exceeds the maximum of ${MAX_TOTAL_SIZE / 1024 / 1024}MB`,
      });
    }

    // --- Store files with encryption ---
    const storedFiles = await Promise.all(
      files.map(async (file) => {
        const result = await this.storage.storeFile(file.buffer, file.originalname);
        return {
          originalName: file.originalname,
          mimeType: file.mimetype,
          sizeBytes: file.size,
          encryptedPath: result.encryptedPath,
          iv: `${result.iv}:${result.authTag}`, // Store IV and auth tag together
        };
      }),
    );

    // --- Create job and attachments in a transaction ---
    const job = await this.prisma.$transaction(async (tx) => {
      // Check for duplicate job (race condition protection via unique constraint)
      try {
        const createdJob = await tx.job.create({
          data: {
            partnerId: partner.id,
            idempotencyKey,
            metadata: metadata as any,
            status: 'pending',
            attachments: {
              create: storedFiles,
            },
          },
          include: {
            attachments: {
              select: {
                id: true,
                originalName: true,
                mimeType: true,
                sizeBytes: true,
              },
            },
          },
        });

        // Cache the response for idempotency
        const responseBody = {
          jobId: createdJob.id,
          status: createdJob.status,
          metadata: createdJob.metadata,
          attachments: createdJob.attachments,
          createdAt: createdJob.createdAt,
          statusUrl: `/v1/jobs/${createdJob.id}`,
        };

        await tx.idempotencyRecord.create({
          data: {
            partnerId: partner.id,
            idempotencyKey,
            responseStatus: HttpStatus.ACCEPTED,
            responseBody: JSON.stringify(responseBody),
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
          },
        });

        return createdJob;
      } catch (error: any) {
        // Handle unique constraint violation (concurrent duplicate)
        if (error.code === 'P2002') {
          throw new ConflictException({
            error: 'CONFLICT',
            code: 'DUPLICATE_SUBMISSION',
            message: 'A job with this idempotency key already exists',
          });
        }
        throw error;
      }
    });

    const responseBody = {
      jobId: job.id,
      status: job.status,
      metadata: job.metadata,
      attachments: job.attachments,
      createdAt: job.createdAt,
      statusUrl: `/v1/jobs/${job.id}`,
    };

    return {
      statusCode: HttpStatus.ACCEPTED,
      body: responseBody,
      isIdempotent: false,
    };
  }

  /**
   * Retrieves a job by ID, scoped to the authenticated partner.
   */
  async getJob(jobId: string, partnerId: string) {
    const job = await this.prisma.job.findFirst({
      where: { id: jobId, partnerId },
      include: {
        attachments: {
          select: {
            id: true,
            originalName: true,
            mimeType: true,
            sizeBytes: true,
          },
        },
        webhooks: {
          select: {
            id: true,
            attempt: true,
            status: true,
            statusCode: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!job) {
      throw new NotFoundException({
        error: 'NOT_FOUND',
        code: 'JOB_NOT_FOUND',
        message: `Job '${jobId}' not found or does not belong to your partner account`,
      });
    }

    return {
      jobId: job.id,
      status: job.status,
      metadata: job.metadata,
      attachments: job.attachments,
      report: {
        available: job.status === 'completed' && !!job.reportPath,
      },
      errorMessage: job.errorMessage,
      webhookDeliveries: job.webhooks,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  /**
   * Lists jobs for a partner with pagination and optional status filter.
   */
  async listJobs(
    partnerId: string,
    page: number = 1,
    limit: number = 20,
    status?: string,
  ) {
    const skip = (page - 1) * limit;
    const where: any = { partnerId };
    if (status) where.status = status;

    const [jobs, total] = await Promise.all([
      this.prisma.job.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          attachments: {
            select: { id: true, originalName: true, sizeBytes: true },
          },
          _count: { select: { webhooks: true } },
        },
      }),
      this.prisma.job.count({ where }),
    ]);

    return {
      jobs: jobs.map((job) => ({
        jobId: job.id,
        status: job.status,
        metadata: job.metadata,
        attachmentCount: job.attachments.length,
        attachments: job.attachments,
        webhookAttempts: job._count.webhooks,
        hasReport: !!job.reportPath,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
      })),
      total,
      page,
      totalPages: Math.ceil(total / limit),
    };
  }
}
