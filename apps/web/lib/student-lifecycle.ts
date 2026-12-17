import type {
  StudentLearningStage,
  StudentLifecycle,
  StudentStatus,
} from "@/dtos/student.dto";

/** Hồ sơ cũ chưa có giai đoạn học → coi như Học chính thức (khớp backend). */
const DEFAULT_LEARNING_STAGE: StudentLearningStage = "official";

/** `status` + `learning_stage` đã lưu → trạng thái gộp hiển thị trên instance IT. */
export function toStudentLifecycle(
  status: StudentStatus | null | undefined,
  learningStage: StudentLearningStage | null | undefined,
): StudentLifecycle {
  if (status === "inactive") return "inactive";
  return learningStage ?? DEFAULT_LEARNING_STAGE;
}

/**
 * Trạng thái gộp người dùng chọn → cặp giá trị lưu xuống DB.
 * Chọn «Nghỉ học» giữ nguyên giai đoạn đã lưu, để đi học lại không mất thông tin giai đoạn.
 */
export function fromStudentLifecycle(
  lifecycle: StudentLifecycle,
  savedLearningStage: StudentLearningStage | null | undefined,
): { status: StudentStatus; learningStage: StudentLearningStage } {
  if (lifecycle === "inactive") {
    return { status: "inactive", learningStage: savedLearningStage ?? DEFAULT_LEARNING_STAGE };
  }
  return { status: "active", learningStage: lifecycle };
}
