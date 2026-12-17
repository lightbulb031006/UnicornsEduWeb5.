import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { UserRole } from 'generated/enums';
import type { ActionHistoryActor } from 'src/action-history/action-history.service';
import { CalendarService } from 'src/calendar/calendar.service';
import type { MakeupScheduleEventDto } from 'src/dtos/class-schedule.dto';
import type { CreateStaffOpsMakeupSessionDto } from 'src/dtos/session.dto';
import { PrismaService } from 'src/prisma/prisma.service';
import { MissedTeachingExplanationService } from 'src/session/missed-teaching-explanation.service';
import { SessionScheduleRulesService } from 'src/session/session-schedule-rules.service';
import { SessionService } from 'src/session/session.service';
import { toStaffSessionCreateInput } from 'src/session/staff-ops-session.mapper';

export interface StaffOpsMakeupSessionResult {
  session: Awaited<ReturnType<SessionService['createSessionForStaff']>>;
  makeupEvent: MakeupScheduleEventDto;
}

/**
 * Gia sư tạo buổi lệch lịch cố định / lịch bù và xác nhận đó là buổi bù cho
 * một cảnh báo chưa dạy: một request làm cả 3 bước mà trước đây phải thao tác
 * riêng ở card «Cảnh báo chưa dạy» (giải trình → xếp bù) rồi mới tạo buổi.
 *
 * Nằm ở ClassModule vì CalendarModule đã import SessionModule (đặt ở
 * SessionModule sẽ thành vòng phụ thuộc).
 */
@Injectable()
export class StaffOpsMakeupSessionService {
  private readonly logger = new Logger(StaffOpsMakeupSessionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly sessionService: SessionService,
    private readonly sessionScheduleRulesService: SessionScheduleRulesService,
    private readonly missedTeachingExplanationService: MissedTeachingExplanationService,
    private readonly calendarService: CalendarService,
  ) {}

  async createMakeupSessionForStaff(
    user: { id: string; roleType: UserRole },
    classId: string,
    dto: CreateStaffOpsMakeupSessionDto,
    actor: ActionHistoryActor,
  ): Promise<StaffOpsMakeupSessionResult> {
    // Cùng luật chọn gia sư với tạo buổi thường: gia sư chỉ chính mình,
    // Admin / Quản lý lớp chọn gia sư của lớp; lớp khác → 403.
    const { teacherId, canWorkOnAllSessions } =
      await this.sessionService.resolveStaffSessionTeacherIdForUser(
        user.id,
        user.roleType,
        classId,
        dto.teacherId,
      );

    if (!dto.startTime?.trim() || !dto.endTime?.trim()) {
      throw new BadRequestException(
        'Buổi bù cần đủ giờ bắt đầu và giờ kết thúc.',
      );
    }

    const alerts =
      await this.sessionScheduleRulesService.getMissedTeachingAlertsByClass(
        classId,
        31,
        teacherId,
      );
    const alert = alerts.find(
      (item) =>
        item.teacherId === teacherId &&
        item.scheduleEntryId === dto.makeupBaselineScheduleEntryId &&
        item.originalDate === dto.makeupOriginalDate,
    );
    if (!alert) {
      throw new BadRequestException(
        'Buổi gốc không còn trong danh sách cảnh báo chưa dạy (có thể đã được dạy hoặc đã xếp bù). Vui lòng tải lại trang.',
      );
    }

    let createdExplanationId: string | null = null;
    if (alert.status === 'pending_explanation') {
      const reason = dto.makeupExplanationReason?.trim();
      if (!reason) {
        throw new BadRequestException('Vui lòng nhập lý do giải trình.');
      }
      const explanation =
        await this.missedTeachingExplanationService.createExplanationForClass(
          classId,
          {
            scheduleEntryId: alert.scheduleEntryId,
            originalDate: alert.originalDate,
            teacherId,
            reason,
          },
          actor,
          canWorkOnAllSessions ? undefined : { restrictTeacherId: teacherId },
        );
      createdExplanationId = explanation.id;
    }

    let makeupEvent: MakeupScheduleEventDto;
    try {
      const created =
        await this.calendarService.createMakeupScheduleEventForClass(
          classId,
          {
            teacherId,
            date: dto.date,
            startTime: dto.startTime,
            endTime: dto.endTime,
            baselineScheduleEntryId: alert.scheduleEntryId,
            originalDate: alert.originalDate,
          },
          actor,
          // Buổi bù ở đây chỉ để đánh dấu buổi gốc đã được bù bằng buổi học
          // này — lưu DB, không tạo event Google Calendar / Meet.
          { syncCalendar: false },
        );
      makeupEvent = created.data;
    } catch (error) {
      await this.rollbackMakeupArtifacts({
        makeupEventId: null,
        createdExplanationId,
        actor,
      });
      throw error;
    }

    try {
      // Buổi bù vừa tạo trùng ngày/giờ buổi → assertSessionMatchesDeclaredSchedule
      // match được và createSession tự link `linkedSessionId`.
      const session = await this.sessionService.createSessionForStaff(
        user.id,
        user.roleType,
        classId,
        { ...toStaffSessionCreateInput(dto), teacherId },
        actor,
      );
      return { session, makeupEvent };
    } catch (error) {
      await this.rollbackMakeupArtifacts({
        makeupEventId: makeupEvent.id,
        createdExplanationId,
        actor,
      });
      throw error;
    }
  }

  /**
   * Bù trừ khi bước sau thất bại (vd. thiếu khảo sát, điểm danh sai): ba bước
   * không chung một transaction vì tạo buổi bù còn đồng bộ Google Calendar.
   *
   * - `makeupEventId`: buổi bù vừa tạo trong request này (null nếu chưa tạo).
   * - `createdExplanationId`: giải trình vừa tạo trong request này (null nếu
   *   buổi gốc đã có giải trình từ trước — KHÔNG được xoá giải trình cũ).
   *
   * Không được throw: lỗi gốc mới là thứ cần trả về cho người dùng.
   */
  private async rollbackMakeupArtifacts(params: {
    makeupEventId: string | null;
    createdExplanationId: string | null;
    actor: ActionHistoryActor;
  }): Promise<void> {
    const { makeupEventId, createdExplanationId, actor } = params;

    // Xoá buổi bù trước: buổi bù có baseline bắt buộc phải có giải trình, nên
    // nếu không xoá được buổi bù thì giữ luôn giải trình. Buổi bù tạo ở đây
    // không có event Google nên `deleteMakeupScheduleEvent` chỉ xoá DB.
    if (makeupEventId) {
      try {
        await this.calendarService.deleteMakeupScheduleEvent(
          makeupEventId,
          actor,
        );
      } catch (error) {
        this.logger.error(
          `[Makeup Session] Rollback: không xoá được buổi bù ${makeupEventId}, giữ giải trình ${createdExplanationId ?? '-'}: ${String(error)}`,
        );
        return;
      }
    }

    if (createdExplanationId) {
      try {
        await this.prisma.missedTeachingExplanation.delete({
          where: { id: createdExplanationId },
        });
      } catch (error) {
        this.logger.error(
          `[Makeup Session] Rollback: không xoá được giải trình ${createdExplanationId}: ${String(error)}`,
        );
      }
    }
  }
}
