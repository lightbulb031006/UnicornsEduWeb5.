import { Module } from '@nestjs/common';
import { ActionHistoryModule } from 'src/action-history/action-history.module';
import { GoogleCalendarModule } from 'src/google-calendar/google-calendar.module';
import { CalendarModule } from 'src/calendar/calendar.module';
import { NotificationModule } from 'src/notification/notification.module';
import { PrismaModule } from 'src/prisma/prisma.module';
import { SessionModule } from 'src/session/session.module';
import { StudentAccessSyncModule } from 'src/student-access-sync/student-access-sync.module';
import { StaffOperationsModule } from 'src/staff-ops/staff-operations.module';
import { ClassController } from './class.controller';
import { ClassCoverController } from './class-cover.controller';
import { ClassCoverService } from './class-cover.service';
import { CourseAccessService } from './course-access.service';
import { CourseController } from './course.controller';
import { CourseService } from './course.service';
import { ClassSurveyService } from './class-survey.service';
import { ClassService } from './class.service';
import { StaffOpsClassController } from './staff-ops-class.controller';
import { StaffOpsMakeupSessionController } from './staff-ops-makeup-session.controller';
import { StaffOpsMakeupSessionService } from './staff-ops-makeup-session.service';
import { SurveysController } from './surveys.controller';
import { SurveyWarningsController } from './survey-warnings.controller';
import { SurveyDeadlineExtensionController } from './survey-deadline-extension.controller';
import { SurveyDeadlineExtensionService } from './survey-deadline-extension.service';
import { SurveyRoundService } from './survey-round.service';
import { SurveyService } from './survey.service';

@Module({
  imports: [
    PrismaModule,
    StaffOperationsModule,
    ActionHistoryModule,
    GoogleCalendarModule,
    CalendarModule,
    NotificationModule,
    SessionModule,
    StudentAccessSyncModule,
  ],
  controllers: [
    ClassController,
    ClassCoverController,
    CourseController,
    StaffOpsClassController,
    StaffOpsMakeupSessionController,
    SurveysController,
    SurveyWarningsController,
    SurveyDeadlineExtensionController,
  ],
  providers: [
    ClassService,
    ClassCoverService,
    CourseService,
    CourseAccessService,
    ClassSurveyService,
    SurveyRoundService,
    SurveyService,
    SurveyDeadlineExtensionService,
    StaffOpsMakeupSessionService,
  ],
  exports: [
    ClassService,
    CourseService,
    CourseAccessService,
    ClassSurveyService,
    SurveyRoundService,
    SurveyService,
  ],
})
export class ClassModule {}
