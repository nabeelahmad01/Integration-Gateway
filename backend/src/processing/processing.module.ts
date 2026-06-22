import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { QueueService, JOB_PROCESSING_QUEUE, WEBHOOK_DELIVERY_QUEUE } from './queue.service';
import { WorkerService } from './worker.service';
import { PdfService } from './pdf.service';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    StorageModule,
    BullModule.registerQueue(
      { name: JOB_PROCESSING_QUEUE },
      { name: WEBHOOK_DELIVERY_QUEUE },
    ),
  ],
  providers: [QueueService, WorkerService, PdfService],
  exports: [QueueService, PdfService],
})
export class ProcessingModule {}
