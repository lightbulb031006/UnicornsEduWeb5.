import { CreateStaffOpsSessionDto } from '../dtos/session.dto';
import type { SessionCreateService } from './session-create.service';
import {
  pickAttendanceReviewInput,
  pickSessionReviewInput,
} from './session-validation.service';

export type StaffSessionCreateInput = Parameters<
  SessionCreateService['createSessionForStaff']
>[3];

/** Body `CreateStaffOpsSessionDto` → input của `createSessionForStaff`. */
export function toStaffSessionCreateInput(
  dto: CreateStaffOpsSessionDto,
): StaffSessionCreateInput {
  return {
    teacherId: dto.teacherId,
    date: dto.date,
    startTime: dto.startTime,
    endTime: dto.endTime,
    notes: dto.notes,
    lessonContent: dto.lessonContent,
    homework: dto.homework,
    tutorial: dto.tutorial,
    recordingUrl: dto.recordingUrl,
    ...pickSessionReviewInput(dto),
    coefficient: dto.coefficient,
    attendance: dto.attendance?.map((a) => ({
      studentId: a.studentId,
      status: a.status,
      notes: a.notes,
      ...pickAttendanceReviewInput(a),
    })),
  };
}
