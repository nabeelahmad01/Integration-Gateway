import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { WebhookService } from './webhook.service';
import { DownloadController } from './download.controller';
import { StorageModule } from '../storage/storage.module';
import { ProcessingModule } from '../processing/processing.module';
import { AuthModule } from '../auth/auth.module';
import { WEBHOOK_DELIVERY_QUEUE } from '../processing/queue.service';

@Module({
  imports: [
    StorageModule,
    ProcessingModule,
    AuthModule,
    BullModule.registerQueue({ name: WEBHOOK_DELIVERY_QUEUE }),
  ],
  controllers: [DownloadController],
  providers: [WebhookService],
  exports: [WebhookService],
})
export class DeliveryModule {}
