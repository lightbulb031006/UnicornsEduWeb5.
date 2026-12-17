import { SALE_CS_HEAD_ROLE } from 'src/common/sale-cs-head-access';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ProtectedVideoService } from 'src/protected-video/protected-video.service';
import {
  AttendanceStatus,
  PaymentStatus,
  StaffRole,
  StudentClassStatus,
  UserRole,
  WalletTransactionType,
  ClassTimelineItemKind,
} from '../../generated/enums';
import {
  ActionHistoryActor,
  ActionHistoryService,
} from '../action-history/action-history.service';
import { SessionCreateDto } from '../dtos/session.dto';
import { PrismaService } from '../prisma/prisma.service';
import {
  StaffOperationsAccessService,
  canEditClassSessionCoefficient,
  canWorkOnAllClassSessions,
  type StaffClassWorkAccess,
} from '../staff-ops/staff-operations-access.service';
import { SessionLedgerService } from './session-ledger.service';
import { SessionRosterService } from './session-roster.service';
import { SessionSnapshotService } from './session-snapshot.service';
import { SessionStudentBalanceService } from './session-student-balance.service';
import { SessionTrialCatchUpService } from './session-trial-catch-up.service';
import {
  AttendanceReviewData,
  AttendanceReviewInput,
  pickAttendanceReviewInput,
  pickSessionReviewInput,
  SessionReviewInput,
  SessionValidationService,
} from './session-validation.service';
import { SessionScheduleRulesService } from './session-schedule-rules.service';
import { computeTrainingManagerSessionSnapshot } from '../training-manager/training-manager.utils';
import { createMemoizedTaxDeductionResolver } from '../payroll/deduction-rates';
import {
  resolveAssistantManagerStaffIdForAttendance,
  resolveSaleCsHeadManagerId,
} from '../payroll/assistant-share.util';
import { syncLessonPlanHeadCommissions } from '../payroll/lesson-plan-head-commission.util';
import {
  resolveLiveSessionAllowanceSnapshots,
  resolveTeacherScaleAmountVnd,
} from './session-allowance.util';
import { appendClassTimelineItem } from '../class-timeline/append-timeline-item';
import { findSurveysBlockingSessionCreation } from '../class/survey-deadline-block';
import {
  presentCustomAllowanceAsPerSession,
  standardBlockCountFromSlots,
} from '../common/block-pricing.util';
import {
  isBlockPricingMode,
  isOneTimePricingMode,
  resolveAllowanceReconstructionBlockCount,
  resolveSnapshotBlockCountForPricingMode,
} from '../common/class-pricing-mode.util';
import {
  findOneTimeChargedStudentIds,
  lockOneTimeClassCharges,
} from '../common/one-time-charge.util';

/** Interactive tx: create runs many reads, balance/wallet writes, nested attendance create, optional audit snapshot. */
const SESSION_CREATE_TRANSACTION_MAX_WAIT_MS = 10_000;
const SESSION_CREATE_TRANSACTION_TIMEOUT_MS = 20_000;

export function shouldEnforceDeclaredSchedule(
  actor?: ActionHistoryActor,
): boolean {
  return actor?.roleType !== UserRole.admin;
}

@Injectable()
export class SessionCreateService {
  private readonly activeSessionCreations = new Set<string>();

  /** Đồng bộ video sau khi lưu link recording (Optional: spec dựng service bằng `new`). */
  @Optional()
  @Inject(ProtectedVideoService)
  private readonly protectedVideos?: ProtectedVideoService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly staffOperationsAccess: StaffOperationsAccessService,
    private readonly sessionRosterService: SessionRosterService,
    private readonly sessionValidationService: SessionValidationService,
    private readonly sessionStudentBalanceService: SessionStudentBalanceService,
    private readonly sessionLedgerService: SessionLedgerService,
    private readonly sessionSnapshotService: SessionSnapshotService,
    private readonly sessionScheduleRulesService: SessionScheduleRulesService,
    private readonly actionHistoryService: ActionHistoryService,
    private readonly sessionTrialCatchUpService: SessionTrialCatchUpService,
  ) {}

  async createSession(data: SessionCreateDto, actor?: ActionHistoryActor) {
    const lockKey = `${data.classId}:${data.date}:${data.startTime || ''}`;
    if (this.activeSessionCreations.has(lockKey)) {
      throw new BadRequestException(
        'Yêu cầu tạo buổi học đang được xử lý, vui lòng không click nhiều lần.',
      );
    }
    this.activeSessionCreations.add(lockKey);

    try {
      this.sessionValidationService.validateSessionCommentFields(
        {
          lessonContent: data.lessonContent,
          homework: data.homework,
          tutorial: data.tutorial,
        },
        { required: true },
      );
      const sessionReview =
        this.sessionValidationService.resolveSessionReviewFields(data);
      const classPricing = await this.prisma.class.findUnique({
        where: { id: data.classId },
        select: { pricingMode: true },
      });
      if (!classPricing) {
        throw new NotFoundException('Class not found');
      }
      const requireSessionTimes = isBlockPricingMode(classPricing.pricingMode);
      this.sessionValidationService.assertRequiredSessionTimes(
        data.startTime,
        data.endTime,
        { required: requireSessionTimes },
      );
      const hasSessionTimes = Boolean(
        (typeof data.startTime === 'string' && data.startTime.trim()) ||
        (typeof data.endTime === 'string' && data.endTime.trim()),
      );
      const sessionStartTime = hasSessionTimes
        ? this.sessionValidationService.parseSessionTime(
            data.startTime as string,
            'startTime',
          )
        : null;
      const sessionEndTime = hasSessionTimes
        ? this.sessionValidationService.parseSessionTime(
            data.endTime as string,
            'endTime',
          )
        : null;
      if (hasSessionTimes) {
        this.sessionValidationService.assertSessionEndAfterStart(
          sessionStartTime as Date,
          sessionEndTime as Date,
        );
      }

      const createdSession = await this.prisma.$transaction(
        async (tx) => {
          const sessionDate = this.sessionValidationService.parseSessionDate(
            data.date,
          );
          const getTaxRate = createMemoizedTaxDeductionResolver(
            tx,
            sessionDate,
          );

          const classTeacher = await tx.classTeacher.findUnique({
            where: {
              classId_teacherId: {
                classId: data.classId,
                teacherId: data.teacherId,
              },
            },
            select: {
              customAllowance: true,
              customAllowancePerSession: true,
              customScaleAmount: true,
              operatingDeductionRatePercent: true,
              class: {
                select: {
                  name: true,
                  noAttendance: true,
                  pricingMode: true,
                  allowancePerSessionPerStudent: true,
                  allowancePerBlockPerStudent: true,
                  scaleAmount: true,
                  trainingManagerStaffId: true,
                  trainingManagerRatePercent: true,
                },
              },
            },
          });

          if (!classTeacher) {
            throw new NotFoundException(
              'Class teacher not found for this class and teacher.',
            );
          }

          const isNoAttendanceClass = classTeacher.class.noAttendance;

          let resolvedAttendanceInput: NonNullable<
            SessionCreateDto['attendance']
          >;
          const attendanceReviewByStudentId = new Map<
            string,
            AttendanceReviewData
          >();

          if (isNoAttendanceClass) {
            // Auto-generate attendance: present for all active students
            const activeStudents = await tx.studentClass.findMany({
              where: {
                classId: data.classId,
                status: StudentClassStatus.active,
              },
              select: { studentId: true },
            });
            resolvedAttendanceInput = activeStudents.map((sc) => ({
              studentId: sc.studentId,
              status: AttendanceStatus.present,
              notes: null,
            }));
          } else {
            const attendanceInput = data.attendance ?? [];
            this.sessionValidationService.validateAttendanceItems(
              attendanceInput,
              { required: true },
            );
            for (const attendanceItem of attendanceInput) {
              attendanceReviewByStudentId.set(
                attendanceItem.studentId,
                this.sessionValidationService.resolveAttendanceReview(
                  attendanceItem,
                  sessionReview,
                ),
              );
            }
            resolvedAttendanceInput = attendanceInput;
          }

          const attendanceStudentIds = resolvedAttendanceInput.map(
            (attendanceItem) => attendanceItem.studentId,
          );
          const chargeableAttendanceStudentIds = resolvedAttendanceInput
            .filter((item) =>
              this.sessionValidationService.isTuitionChargeableStatus(
                item.status,
              ),
            )
            .map((attendanceItem) => attendanceItem.studentId);

          const studentCustomerCare = await tx.customerCareService.findMany({
            where: {
              studentId: {
                in: chargeableAttendanceStudentIds,
              },
            },
            select: {
              studentId: true,
              profitPercent: true,
              staffId: true,
            },
          });

          const studentClasses = await tx.studentClass.findMany({
            where: {
              studentId: {
                in: attendanceStudentIds,
              },
              classId: data.classId,
              status: StudentClassStatus.active,
            },
            select: {
              studentId: true,
              customStudentTuitionPerSession: true,
              customTuitionPerBlock: true,
              customTuitionPackageTotal: true,
              customTuitionPackageSession: true,
              class: {
                select: {
                  studentTuitionPerSession: true,
                  studentTuitionPerBlock: true,
                  tuitionPackageTotal: true,
                  tuitionPackageSession: true,
                },
              },
              student: {
                select: {
                  accountBalance: true,
                },
              },
            },
          });

          const customerCareByStudentId = new Map(
            studentCustomerCare.map((customerCare) => [
              customerCare.studentId,
              customerCare,
            ]),
          );

          const uniqueCareStaffIds = [
            ...new Set(
              studentCustomerCare
                .map((cc) => cc.staffId)
                .filter((id): id is string => !!id),
            ),
          ];
          const assistantManagerByStaffId = new Map<string, string | null>();
          if (uniqueCareStaffIds.length > 0) {
            const careStaff = await tx.staffInfo.findMany({
              where: { id: { in: uniqueCareStaffIds } },
              select: {
                id: true,
                customerCareManagedByStaffId: true,
                customerCareManagedBy: { select: { roles: true } },
              },
            });
            careStaff.forEach((s) =>
              assistantManagerByStaffId.set(
                s.id,
                resolveSaleCsHeadManagerId(s),
              ),
            );
          }

          const studentClassByStudentId = new Map(
            studentClasses.map((studentClass) => [
              studentClass.studentId,
              studentClass,
            ]),
          );
          const studentAccountBalanceByStudentId = new Map(
            studentClasses.map((studentClass) => [
              studentClass.studentId,
              studentClass.student.accountBalance,
            ]),
          );

          const scheduleMatch = shouldEnforceDeclaredSchedule(actor)
            ? await this.sessionScheduleRulesService.assertSessionMatchesDeclaredSchedule(
                tx,
                {
                  classId: data.classId,
                  teacherId: data.teacherId,
                  date: sessionDate,
                  startTime: data.startTime,
                },
              )
            : {};

          const uniqueAttendanceStudentIds = new Set(attendanceStudentIds);
          if (studentClasses.length !== uniqueAttendanceStudentIds.size) {
            throw new BadRequestException(
              'attendance chỉ được phép chứa học sinh thuộc lớp học hiện tại.',
            );
          }

          const coefficient =
            this.sessionValidationService.normalizeCoefficient(
              data.coefficient,
            ) ?? 1.0;
          let snapshotBlockCount = resolveSnapshotBlockCountForPricingMode({
            pricingMode: classTeacher.class.pricingMode,
            startTime: data.startTime,
            endTime: data.endTime,
          });
          const scheduleRows = await tx.classScheduleEntry.findMany({
            where: { classId: data.classId, effectiveTo: null },
            select: { from: true, to: true },
          });
          const standardBlockCount = standardBlockCountFromSlots(scheduleRows);
          if (
            isBlockPricingMode(classTeacher.class.pricingMode) &&
            snapshotBlockCount == null
          ) {
            snapshotBlockCount = standardBlockCount;
          }
          const reconstructionBlocks = resolveAllowanceReconstructionBlockCount(
            {
              snapshotBlockCount,
              startTime: data.startTime,
              endTime: data.endTime,
              standardBlockCount,
            },
          );
          const storedAsPerBlock =
            classTeacher.class.allowancePerBlockPerStudent != null;
          const liveAllowance = resolveLiveSessionAllowanceSnapshots({
            pricingMode: classTeacher.class.pricingMode,
            customAllowanceStored: classTeacher.customAllowance,
            classDefaultPerStudent:
              classTeacher.class.allowancePerSessionPerStudent,
            classDefaultPerBlock:
              classTeacher.class.allowancePerBlockPerStudent,
            scaleAmount: resolveTeacherScaleAmountVnd({
              customScaleAmount: classTeacher.customScaleAmount,
              classScaleAmount: classTeacher.class.scaleAmount,
            }),
            reconstructionBlocks,
            storedAsPerBlock,
            snapshotBlockCount,
            chargeableStudentCount: chargeableAttendanceStudentIds.length,
            presentCustomAsPerSession: presentCustomAllowanceAsPerSession(
              classTeacher.customAllowance,
              reconstructionBlocks,
              storedAsPerBlock,
              classTeacher.customAllowancePerSession,
            ),
          });
          const snapshotPerStudentAllowance =
            liveAllowance.snapshotPerStudentAllowance;
          const snapshotScaleAmount = liveAllowance.snapshotScaleAmount;
          const allowanceAmount =
            data.allowanceAmount !== undefined && data.allowanceAmount !== null
              ? Math.floor(Number(data.allowanceAmount))
              : liveAllowance.allowanceAmount;
          const includeTeacherOperatingDeduction =
            data.includeTeacherOperatingDeduction !== false;
          const currentTeacherOperatingDeductionRatePercent =
            includeTeacherOperatingDeduction
              ? Number(classTeacher.operatingDeductionRatePercent ?? 0)
              : 0;
          const teacherOperatingDeductionRatePercent =
            includeTeacherOperatingDeduction &&
            Number.isFinite(currentTeacherOperatingDeductionRatePercent)
              ? Math.round(currentTeacherOperatingDeductionRatePercent * 100) /
                100
              : 0;
          const teacherTaxDeductionRatePercent = await getTaxRate(
            data.teacherId,
            StaffRole.teacher,
          );

          const isOneTimeClass = isOneTimePricingMode(
            classTeacher.class.pricingMode,
          );
          if (isOneTimeClass) {
            await lockOneTimeClassCharges(tx, data.classId);
          }
          await this.sessionTrialCatchUpService.assertTrialAttendanceAllowed(
            tx,
            {
              classId: data.classId,
              isOneTimeClass,
              sessionDate,
              sessionStartTime: sessionStartTime ?? null,
              trialStudentIds: resolvedAttendanceInput
                .filter((item) => item.status === AttendanceStatus.trial)
                .map((item) => item.studentId),
            },
          );
          const oneTimeAlreadyChargedStudentIds = isOneTimeClass
            ? await findOneTimeChargedStudentIds(tx, {
                classId: data.classId,
                studentIds: [...uniqueAttendanceStudentIds],
              })
            : new Set<string>();

          const resolvedAttendance = resolvedAttendanceInput.map(
            (attendanceItem) => {
              const customerCare = customerCareByStudentId.get(
                attendanceItem.studentId,
              );
              const oneTimeAlreadyCharged = oneTimeAlreadyChargedStudentIds.has(
                attendanceItem.studentId,
              );

              return {
                studentId: attendanceItem.studentId,
                status: attendanceItem.status,
                notes: attendanceItem.notes ?? null,
                customerCareCoef: customerCare?.profitPercent,
                customerCareStaffId: customerCare?.staffId,
                tuitionFee: oneTimeAlreadyCharged
                  ? this.sessionValidationService.resolveOneTimeAlreadyChargedTuitionFee(
                      attendanceItem.status,
                    )
                  : this.sessionValidationService.resolveChargeableAttendanceTuitionFee(
                      attendanceItem.status,
                      attendanceItem.tuitionFee,
                      this.sessionValidationService.resolveDefaultStudentTuitionPerSession(
                        {
                          pricingMode: classTeacher.class.pricingMode,
                          customTuitionPerSession: studentClassByStudentId.get(
                            attendanceItem.studentId,
                          )?.customStudentTuitionPerSession,
                          customTuitionPerBlock: studentClassByStudentId.get(
                            attendanceItem.studentId,
                          )?.customTuitionPerBlock,
                          customTuitionPackageTotal:
                            studentClassByStudentId.get(
                              attendanceItem.studentId,
                            )?.customTuitionPackageTotal,
                          customTuitionPackageSession:
                            studentClassByStudentId.get(
                              attendanceItem.studentId,
                            )?.customTuitionPackageSession,
                          classTuitionPerSession: studentClassByStudentId.get(
                            attendanceItem.studentId,
                          )?.class?.studentTuitionPerSession,
                          classTuitionPerBlock: studentClassByStudentId.get(
                            attendanceItem.studentId,
                          )?.class?.studentTuitionPerBlock,
                          classTuitionPackageTotal: studentClassByStudentId.get(
                            attendanceItem.studentId,
                          )?.class?.tuitionPackageTotal,
                          classTuitionPackageSession:
                            studentClassByStudentId.get(
                              attendanceItem.studentId,
                            )?.class?.tuitionPackageSession,
                          blockCount: snapshotBlockCount,
                          oneTimeAlreadyCharged,
                        },
                      ),
                    ),
                accountBalance: studentAccountBalanceByStudentId.get(
                  attendanceItem.studentId,
                ),
              };
            },
          );

          const tuitionFee = resolvedAttendance.reduce(
            (sum, attendanceItem) => sum + (attendanceItem.tuitionFee ?? 0),
            0,
          );
          const trainingManagerSnapshot = computeTrainingManagerSessionSnapshot(
            {
              sessionTuitionTotal: tuitionFee,
              trainingManagerStaffId: classTeacher.class.trainingManagerStaffId,
              trainingManagerRatePercent:
                classTeacher.class.trainingManagerRatePercent,
            },
          );

          const attendanceWithCharge = resolvedAttendance.filter(
            (attendanceItem) => (attendanceItem.tuitionFee ?? 0) > 0,
          );

          await this.sessionStudentBalanceService.applyBalanceChanges(
            tx,
            attendanceWithCharge.map((attendanceItem) => ({
              studentId: attendanceItem.studentId,
              change: -(attendanceItem.tuitionFee ?? 0),
            })),
          );

          const studentTransactionAttendanceId = new Map<string, string>();

          if (attendanceWithCharge.length > 0) {
            const transactions =
              await tx.walletTransactionsHistory.createManyAndReturn({
                data: attendanceWithCharge.map((attendanceItem) => ({
                  studentId: attendanceItem.studentId,
                  amount: attendanceItem.tuitionFee ?? 0,
                  type: WalletTransactionType.extend,
                  note: this.sessionLedgerService.buildChargeNote({
                    className: classTeacher.class.name,
                    dateLabel: data.date,
                    balanceBefore: attendanceItem.accountBalance ?? 0,
                    amount: attendanceItem.tuitionFee ?? 0,
                  }),
                })),
              });

            transactions.forEach((transaction) => {
              studentTransactionAttendanceId.set(
                transaction.studentId,
                transaction.id,
              );
            });
          }

          const attendanceCreateData = await Promise.all(
            resolvedAttendance.map(async (attendanceItem) => {
              const assistantId = resolveAssistantManagerStaffIdForAttendance({
                customerCareStaffId: attendanceItem.customerCareStaffId,
                customerCareManagedByStaffId: attendanceItem.customerCareStaffId
                  ? (assistantManagerByStaffId.get(
                      attendanceItem.customerCareStaffId,
                    ) ?? null)
                  : null,
              });

              return {
                studentId: attendanceItem.studentId,
                status: attendanceItem.status,
                notes: attendanceItem.notes,
                ...attendanceReviewByStudentId.get(attendanceItem.studentId),
                customerCareCoef: attendanceItem.customerCareCoef,
                customerCareStaffId: attendanceItem.customerCareStaffId,
                customerCarePaymentStatus: attendanceItem.customerCareStaffId
                  ? PaymentStatus.pending
                  : null,
                customerCareTaxDeductionRatePercent:
                  attendanceItem.customerCareStaffId
                    ? await getTaxRate(
                        attendanceItem.customerCareStaffId,
                        StaffRole.customer_care,
                      )
                    : 0,
                tuitionFee: attendanceItem.tuitionFee,
                transactionId: studentTransactionAttendanceId.get(
                  attendanceItem.studentId,
                ),
                saleCsHeadStaffId: assistantId,
                saleCsHeadPaymentStatus: assistantId
                  ? PaymentStatus.pending
                  : null,
                saleCsHeadTaxDeductionRatePercent: assistantId
                  ? await getTaxRate(assistantId, SALE_CS_HEAD_ROLE)
                  : 0,
              };
            }),
          );

          const createdSession = await tx.session.create({
            data: {
              classId: data.classId,
              teacherId: data.teacherId,
              snapshotNoAttendance: isNoAttendanceClass,
              coefficient,
              allowanceAmount,
              snapshotPerStudentAllowance,
              snapshotScaleAmount,
              snapshotBlockCount,
              teacherOperatingDeductionRatePercent: Number.isFinite(
                teacherOperatingDeductionRatePercent,
              )
                ? Math.round(teacherOperatingDeductionRatePercent * 100) / 100
                : 0,
              teacherTaxDeductionRatePercent: Number.isFinite(
                teacherTaxDeductionRatePercent,
              )
                ? Math.round(teacherTaxDeductionRatePercent * 100) / 100
                : 0,
              tuitionFee,
              date: sessionDate,
              startTime: sessionStartTime,
              endTime: sessionEndTime,
              notes: data.notes ?? null,
              lessonContent: data.lessonContent ?? null,
              homework: data.homework ?? null,
              tutorial: data.tutorial ?? null,
              ...sessionReview,
              recordingUrl: data.recordingUrl ? data.recordingUrl.trim() : null,
              teacherPaymentStatus: data.teacherPaymentStatus ?? undefined,
              trainingManagerStaffId:
                trainingManagerSnapshot.trainingManagerStaffId,
              trainingManagerRatePercent:
                trainingManagerSnapshot.trainingManagerRatePercent,
              trainingManagerAllowanceAmount:
                trainingManagerSnapshot.trainingManagerAllowanceAmount,
              trainingManagerPaymentStatus:
                trainingManagerSnapshot.trainingManagerPaymentStatus,
              attendance: {
                createMany: {
                  data: attendanceCreateData,
                },
              },
            },
            include: {
              attendance: true,
            },
          });

          if (scheduleMatch.makeupEventId) {
            await this.sessionScheduleRulesService.linkMakeupEventToSession(
              tx,
              scheduleMatch.makeupEventId,
              createdSession.id,
            );
          }

          await syncLessonPlanHeadCommissions(
            tx,
            createdSession.attendance.map(
              (attendanceItem) => attendanceItem.id,
            ),
          );

          await this.sessionTrialCatchUpService.reconcile(
            tx,
            createdSession.attendance.map((attendanceItem) => ({
              studentId: attendanceItem.studentId,
              classId: data.classId,
            })),
          );

          if (actor) {
            const afterValue =
              await this.sessionSnapshotService.getSessionAuditSnapshot(
                tx,
                createdSession.id,
              );

            await this.actionHistoryService.recordCreate(tx, {
              actor,
              entityType: 'session',
              entityId: createdSession.id,
              description: 'Tạo buổi học',
              afterValue,
            });
          }

          await appendClassTimelineItem(tx, {
            classId: data.classId,
            kind: ClassTimelineItemKind.session,
            sessionId: createdSession.id,
          });

          return createdSession;
        },
        {
          maxWait: SESSION_CREATE_TRANSACTION_MAX_WAIT_MS,
          timeout: SESSION_CREATE_TRANSACTION_TIMEOUT_MS,
        },
      );

      // Chỉ khoá bật «Ghi hình buổi học» mới gửi worker; link vẫn lưu ở buổi.
      this.protectedVideos?.trackSessionRecording(
        createdSession.classId,
        createdSession.recordingUrl,
      );
      return createdSession;
    } finally {
      this.activeSessionCreations.delete(lockKey);
    }
  }

  /** Gia sư không được tạo buổi học khi lớp đang trong khung chặn khảo sát sắp hạn. */
  private async assertNoSurveyDeadlineBlock(classId: string, staffId: string) {
    const blockingSurveys = await findSurveysBlockingSessionCreation(
      this.prisma,
      { classId, staffId },
    );
    if (blockingSurveys.length === 0) {
      return;
    }

    const surveyLabels = blockingSurveys
      .map((survey) => {
        const [year, month, day] = survey.endDate
          .toISOString()
          .slice(0, 10)
          .split('-');
        return `«${survey.name}» (hạn ${day}/${month}/${year})`;
      })
      .join(', ');
    throw new ForbiddenException(
      `Lớp chưa nộp khảo sát ${surveyLabels}. Nộp khảo sát trước khi tạo buổi học.`,
    );
  }

  /**
   * Gia sư sẽ dạy buổi tạo từ staff-ops, dùng cùng luật với
   * `createSessionForStaff` — để flow «buổi bù từ cảnh báo chưa dạy» và kiểm
   * tra khớp lịch biết trước gia sư mà không phải tạo buổi.
   */
  async resolveStaffSessionTeacherIdForUser(
    userId: string,
    roleType: UserRole,
    classId: string,
    requestedTeacherId: string | undefined,
  ): Promise<{ teacherId: string; canWorkOnAllSessions: boolean }> {
    const access = await this.staffOperationsAccess.resolveClassWorkAccess(
      userId,
      roleType,
      classId,
    );
    const teacherId = await this.resolveStaffSessionTeacherId(
      access,
      classId,
      requestedTeacherId,
    );
    return {
      teacherId,
      canWorkOnAllSessions: canWorkOnAllClassSessions(access),
    };
  }

  /**
   * Ngày/giờ dự định tạo buổi có khớp lịch cố định hoặc lịch bù của gia sư
   * không (cùng luật với lúc tạo buổi). Không khớp → FE hỏi «có phải buổi bù».
   */
  async checkSessionScheduleMatchForStaff(
    userId: string,
    roleType: UserRole,
    classId: string,
    params: { date: string; startTime?: string; teacherId?: string },
  ): Promise<{ teacherId: string; matchesSchedule: boolean }> {
    const { teacherId } = await this.resolveStaffSessionTeacherIdForUser(
      userId,
      roleType,
      classId,
      params.teacherId,
    );
    const matchesSchedule =
      await this.sessionScheduleRulesService.matchesDeclaredSchedule(
        this.prisma,
        {
          classId,
          teacherId,
          date: this.sessionValidationService.parseSessionDate(params.date),
          startTime: params.startTime,
        },
      );
    return { teacherId, matchesSchedule };
  }

  /**
   * Gia sư của buổi tạo từ staff-ops (#275):
   * - Admin / Quản lý lớp: chọn bất kỳ gia sư nào của lớp; không chọn thì lấy
   *   chính mình nếu cũng là gia sư của lớp, hoặc gia sư duy nhất của lớp.
   * - Gia sư: luôn là chính mình; chọn gia sư khác → 403.
   */
  private async resolveStaffSessionTeacherId(
    access: StaffClassWorkAccess,
    classId: string,
    requestedTeacherId: string | undefined,
  ): Promise<string> {
    const requested = requestedTeacherId?.trim() || undefined;

    if (requested) {
      if (!canWorkOnAllClassSessions(access) && requested !== access.staffId) {
        throw new ForbiddenException(
          'Gia sư chỉ được tạo buổi học do chính mình dạy.',
        );
      }
      const assignment = await this.prisma.classTeacher.findUnique({
        where: { classId_teacherId: { classId, teacherId: requested } },
        select: { teacherId: true },
      });
      if (!assignment) {
        throw new BadRequestException('Gia sư được chọn không dạy lớp này.');
      }
      return requested;
    }

    if (access.isClassTeacher && access.staffId) {
      return access.staffId;
    }

    return this.staffOperationsAccess.resolveSingleTeacherForClass(classId);
  }

  async createSessionForStaff(
    userId: string,
    roleType: UserRole,
    classId: string,
    data: {
      date: string;
      startTime?: string;
      endTime?: string;
      notes?: string | null;
      lessonContent: string;
      homework: string;
      tutorial: string;
      recordingUrl?: string | null;
      coefficient?: number;
      /** #275: Admin / Quản lý lớp chọn gia sư (phải là gia sư của lớp). */
      teacherId?: string;
      attendance?: Array<
        AttendanceReviewInput & {
          studentId: string;
          status: (typeof AttendanceStatus)[keyof typeof AttendanceStatus];
          notes?: string | null;
        }
      >;
    } & SessionReviewInput,
    auditActor?: ActionHistoryActor,
  ) {
    // #275: Admin, gia sư của lớp hoặc Quản lý lớp (hợp quyền). Lớp khác → 403.
    const access = await this.staffOperationsAccess.resolveClassWorkAccess(
      userId,
      roleType,
      classId,
    );
    const teacherId = await this.resolveStaffSessionTeacherId(
      access,
      classId,
      data.teacherId,
    );

    // Hệ số / Dạy thử: chỉ Admin hoặc gia sư tạo buổi của chính mình.
    const requestedCoefficient =
      this.sessionValidationService.normalizeCoefficient(data.coefficient);
    if (
      requestedCoefficient !== undefined &&
      requestedCoefficient !== 1 &&
      !canEditClassSessionCoefficient(access, teacherId)
    ) {
      throw new ForbiddenException(
        'Quản lý lớp không được đặt hệ số hay đánh dấu dạy thử cho buổi của gia sư khác.',
      );
    }

    if (!access.isAdmin) {
      await this.assertNoSurveyDeadlineBlock(classId, teacherId);
    }

    if (data.attendance && data.attendance.length > 0) {
      await this.sessionRosterService.assertAttendanceStudentsBelongToClass(
        classId,
        data.attendance.map((attendanceItem) => attendanceItem.studentId),
      );
    }

    return this.createSession(
      {
        classId,
        teacherId,
        date: data.date,
        // Dạy thử (coefficient = 0): Admin hoặc gia sư trên buổi của mình (#275).
        coefficient: data.coefficient,
        startTime: data.startTime,
        endTime: data.endTime,
        notes: data.notes ?? null,
        lessonContent: data.lessonContent,
        homework: data.homework,
        tutorial: data.tutorial,
        ...pickSessionReviewInput(data),
        recordingUrl: data.recordingUrl ?? null,
        attendance: (data.attendance ?? []).map((attendanceItem) => ({
          studentId: attendanceItem.studentId,
          status: attendanceItem.status,
          notes: attendanceItem.notes ?? null,
          ...pickAttendanceReviewInput(attendanceItem),
        })),
      },
      auditActor,
    );
  }
}
