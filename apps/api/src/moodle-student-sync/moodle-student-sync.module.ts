import { HttpModule } from '@nestjs/axios';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from 'src/prisma/prisma.module';
import { MoodleStudentSyncClient } from './moodle-student-sync.client';
import { MoodleStudentSyncController } from './moodle-student-sync.controller';
import { MoodleStudentSyncJob } from './moodle-student-sync.job';
import { MoodleStudentSyncService } from './moodle-student-sync.service';

@Module({
  imports: [HttpModule, ConfigModule, PrismaModule],
  controllers: [MoodleStudentSyncController],
  providers: [
    MoodleStudentSyncClient,
    MoodleStudentSyncService,
    MoodleStudentSyncJob,
  ],
  exports: [MoodleStudentSyncService],
})
export class MoodleStudentSyncModule {}
