import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { PartnersModule } from './partners/partners.module';
import { JobsModule } from './jobs/jobs.module';
import { ProcessingModule } from './processing/processing.module';
import { DeliveryModule } from './delivery/delivery.module';
import { StorageModule } from './storage/storage.module';
import { CleanupService } from './common/cleanup.service';
import { AppController } from './app.controller';

@Module({
  imports: [
    // Load environment variables from .env
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),

    // BullMQ queue backed by Redis
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: parseInt(process.env.REDIS_PORT || '6379', 10),
      },
    }),

    // Scheduled tasks (e.g., idempotency record cleanup)
    ScheduleModule.forRoot(),

    // Application modules
    PrismaModule,
    AuthModule,
    PartnersModule,
    JobsModule,
    ProcessingModule,
    DeliveryModule,
    StorageModule,
  ],
  controllers: [AppController],
  providers: [CleanupService],
})
export class AppModule {}
