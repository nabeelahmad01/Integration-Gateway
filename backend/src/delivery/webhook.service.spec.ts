import { Test, TestingModule } from '@nestjs/testing';
import { WebhookService } from './webhook.service';
import { PrismaService } from '../prisma/prisma.service';
import { QueueService } from '../processing/queue.service';
import { ConfigService } from '@nestjs/config';
import axios from 'axios';
import { signPayload, verifySignature } from '../common/crypto.util';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

describe('WebhookService', () => {
  let service: WebhookService;
  let prisma: PrismaService;
  let queueService: QueueService;

  const mockPrismaService = {
    job: {
      findUniqueOrThrow: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    webhookDelivery: {
      create: jest.fn(),
      update: jest.fn(),
    },
  };

  const mockQueueService = {
    enqueueWebhook: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string, defaultValue?: any) => {
      if (key === 'DOWNLOAD_LINK_TTL_MINUTES') return 15;
      if (key === 'JWT_SECRET') return 'test-jwt-secret';
      if (key === 'PORT') return 3000;
      return defaultValue;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WebhookService,
        { provide: PrismaService, useValue: mockPrismaService },
        { provide: QueueService, useValue: mockQueueService },
        { provide: ConfigService, useValue: mockConfigService },
      ],
    }).compile();

    service = module.get<WebhookService>(WebhookService);
    prisma = module.get<PrismaService>(PrismaService);
    queueService = module.get<QueueService>(QueueService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('process (Webhook Delivery)', () => {
    const mockJobRecord = {
      id: 'job-123',
      status: 'completed',
      metadata: { title: 'Test Job', callbackUrl: 'http://partner.com/webhook' },
      reportPath: '/path/to/report.pdf',
      reportIv: 'iv-string:tag-string',
      partnerId: 'partner-456',
      partner: {
        id: 'partner-456',
        name: 'Partner Corp',
        callbackUrl: 'http://partner.default/callback',
        secretKey: 'partner-secret-key-12345',
      },
    };

    const mockDeliveryRecord = {
      id: 'delivery-789',
      jobId: 'job-123',
      attempt: 1,
      status: 'pending',
    };

    beforeEach(() => {
      mockPrismaService.job.findUniqueOrThrow.mockResolvedValue(mockJobRecord);
      mockPrismaService.webhookDelivery.create.mockResolvedValue(mockDeliveryRecord);
    });

    it('should successfully deliver a signed webhook and update the status to success', async () => {
      mockedAxios.post.mockResolvedValue({ status: 200 });

      const bullJob: any = {
        data: { jobId: 'job-123', attempt: 1 },
      };

      await service.process(bullJob);

      // Verify DB lookup
      expect(prisma.job.findUniqueOrThrow).toHaveBeenCalledWith({
        where: { id: 'job-123' },
        include: { partner: true },
      });

      // Verify webhook signing
      expect(mockedAxios.post).toHaveBeenCalledWith(
        'http://partner.com/webhook',
        expect.objectContaining({
          event: 'job.completed',
          jobId: 'job-123',
          status: 'completed',
        }),
        expect.objectContaining({
          headers: expect.objectContaining({
            'X-Webhook-Signature': expect.any(String),
            'X-Webhook-Event': 'job.completed',
            'X-Job-Id': 'job-123',
          }),
        }),
      );

      // Verify signature validity
      const postArgs = mockedAxios.post.mock.calls[0];
      const payloadString = JSON.stringify(postArgs[1]);
      const signature = postArgs[2]?.headers?.['X-Webhook-Signature'];
      expect(verifySignature(payloadString, signature, mockJobRecord.partner.secretKey)).toBe(true);

      // Verify delivery records updated
      expect(prisma.webhookDelivery.create).toHaveBeenCalledWith({
        data: { jobId: 'job-123', attempt: 1, status: 'pending' },
      });
      expect(prisma.webhookDelivery.update).toHaveBeenCalledWith({
        where: { id: 'delivery-789' },
        data: { status: 'success', statusCode: 200 },
      });

      // Verify no retry enqueued
      expect(queueService.enqueueWebhook).not.toHaveBeenCalled();
    });

    it('should handle transient failures, mark delivery as failed, and enqueue next attempt with exponential backoff', async () => {
      mockedAxios.post.mockRejectedValue({
        message: 'Gateway Timeout',
        response: { status: 504 },
      });

      const bullJob: any = {
        data: { jobId: 'job-123', attempt: 2 },
      };

      await service.process(bullJob);

      // Verify delivery marked as failed
      expect(prisma.webhookDelivery.update).toHaveBeenCalledWith({
        where: { id: 'delivery-789' },
        data: {
          status: 'failed',
          statusCode: 504,
          errorMessage: 'Gateway Timeout',
        },
      });

      // Verify next attempt (attempt 3) is queued
      expect(queueService.enqueueWebhook).toHaveBeenCalledWith('job-123', 3);
    });

    it('should mark delivery as dead_letter and stop retrying after MAX_RETRIES (5) attempts', async () => {
      mockedAxios.post.mockRejectedValue({
        message: 'Connection Refused',
      });

      const bullJob: any = {
        data: { jobId: 'job-123', attempt: 5 },
      };

      await service.process(bullJob);

      // Verify delivery marked as dead_letter
      expect(prisma.webhookDelivery.update).toHaveBeenCalledWith({
        where: { id: 'delivery-789' },
        data: {
          status: 'dead_letter',
          statusCode: null,
          errorMessage: 'Connection Refused',
        },
      });

      // Verify NO next attempt is queued
      expect(queueService.enqueueWebhook).not.toHaveBeenCalled();
    });
  });
});
