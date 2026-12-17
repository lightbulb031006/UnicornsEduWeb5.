import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { MoodleStudentSyncService } from './moodle-student-sync.service';

@Injectable()
export class MoodleStudentSyncJob {
  private readonly logger = new Logger(MoodleStudentSyncJob.name);
  private running = false;

  constructor(private readonly sync: MoodleStudentSyncService) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async handleCron(): Promise<void> {
    // Lượt trước chưa xong (Moodle chậm) thì bỏ lượt này, tránh chồng request.
    if (this.running) return;
    this.running = true;
    try {
      const { sent, failed } = await this.sync.syncTick();
      if (sent || failed) {
        this.logger.log(`Moodle student sync: sent ${sent}, failed ${failed}`);
      }
    } catch (error) {
      this.logger.error('Moodle student sync tick failed', error as Error);
    } finally {
      this.running = false;
    }
  }
}
