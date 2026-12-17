import { Module } from '@nestjs/common';
import { MoodleStudentSyncModule } from 'src/moodle-student-sync/moodle-student-sync.module';
import { UniojStudentSyncModule } from 'src/unioj-student-sync/unioj-student-sync.module';
import { StudentAccessSyncService } from './student-access-sync.service';

@Module({
  imports: [UniojStudentSyncModule, MoodleStudentSyncModule],
  providers: [StudentAccessSyncService],
  exports: [
    StudentAccessSyncService,
    UniojStudentSyncModule,
    MoodleStudentSyncModule,
  ],
})
export class StudentAccessSyncModule {}
