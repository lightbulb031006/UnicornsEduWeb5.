import { Module } from '@nestjs/common';
import { ActionHistoryModule } from '../action-history/action-history.module';
import { NotificationModule } from '../notification/notification.module';
import { PrismaModule } from '../prisma/prisma.module';
import { LessonController } from './lesson.controller';
import { LessonManagementGuard } from './lesson-management.guard';
import { LessonService } from './lesson.service';
import { LessonTaskProgressReportController } from './lesson-task-progress-report.controller';
import { LessonTaskProgressReportService } from './lesson-task-progress-report.service';

@Module({
  imports: [PrismaModule, ActionHistoryModule, NotificationModule],
  controllers: [LessonController, LessonTaskProgressReportController],
  providers: [
    LessonService,
    LessonManagementGuard,
    LessonTaskProgressReportService,
  ],
  exports: [LessonService],
})
export class LessonModule {}
