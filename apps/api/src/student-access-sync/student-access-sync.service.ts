import { Injectable } from '@nestjs/common';
import type { Prisma } from 'generated/client';
import { MoodleStudentSyncService } from 'src/moodle-student-sync/moodle-student-sync.service';
import type { PartnerAccessReason } from 'src/partner-sync/partner-sync.util';
import { UniojStudentSyncService } from 'src/unioj-student-sync/unioj-student-sync.service';

/** Client tối thiểu để ghi lệnh cho mọi hệ thống đối tác trong transaction của caller. */
export type StudentAccessSyncTx = Pick<
  Prisma.TransactionClient,
  'uniojStudentSyncEvent' | 'moodleStudentSyncEvent' | 'studentInfo'
>;

/**
 * Điểm ghi lệnh quyền duy nhất cho các nghiệp vụ học sinh (đổi trạng thái / giai đoạn, xếp /
 * bỏ lớp, lớp kết thúc, lớp đổi khoá, xoá hồ sơ…). Ghi cho UNIOJ và Moodle trong **cùng**
 * transaction của caller; mỗi đích tự kiểm tra công tắc và tự bỏ qua học sinh chưa có tài
 * khoản bên đó. Hai outbox tách nhau nên lỗi một bên không chặn bên kia (ADR 2026-12-13).
 */
@Injectable()
export class StudentAccessSyncService {
  constructor(
    private readonly unioj: UniojStudentSyncService,
    private readonly moodle: MoodleStudentSyncService,
  ) {}

  /** Ít nhất một đích đang ghi lệnh — caller dùng để bỏ truy vấn danh sách học sinh. */
  get anyEnabled(): boolean {
    return this.unioj.enabled || this.moodle.enabled;
  }

  async enqueueAccessSync(
    tx: StudentAccessSyncTx,
    studentIds: Iterable<string>,
    reason: PartnerAccessReason = 'access_changed',
    occurredAt: Date = new Date(),
  ): Promise<void> {
    const ids = [...new Set(studentIds)].filter(Boolean);
    if (ids.length === 0) return;
    await this.unioj.enqueueAccessSync(tx, ids, reason, occurredAt);
    await this.moodle.enqueueAccessSync(tx, ids, reason, occurredAt);
  }

  async enqueueAccessRevokeForDeleted(
    tx: StudentAccessSyncTx,
    student: {
      id: string;
      uniojUsername: string | null;
      uniojExternalId?: string | null;
      moodleUsername: string | null;
    },
    occurredAt: Date = new Date(),
  ): Promise<void> {
    await this.unioj.enqueueAccessRevokeForDeleted(tx, student, occurredAt);
    await this.moodle.enqueueAccessRevokeForDeleted(tx, student, occurredAt);
  }
}
