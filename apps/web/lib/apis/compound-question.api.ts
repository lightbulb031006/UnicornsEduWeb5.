import type {
  CompoundQuestionDto,
  CompoundQuestionPayload,
  LessonLayoutItemDto,
} from "@/dtos/course-content.dto";
import { contentApiPaths } from "@/lib/content-api-paths";
import { api } from "../client";

/** Câu lớn của một tiết (thực hành hoặc ôn nhẹ của tiết lý thuyết) — hồ sơ JP. */
export async function getLessonCompounds(
  lessonId: string,
): Promise<CompoundQuestionDto[]> {
  const response = await api.get<CompoundQuestionDto[]>(
    contentApiPaths.lessonCompounds(lessonId),
  );
  return Array.isArray(response.data) ? response.data : [];
}

export async function createLessonCompound(
  lessonId: string,
  data: Required<Pick<CompoundQuestionPayload, "prompt">> &
    CompoundQuestionPayload,
): Promise<CompoundQuestionDto> {
  const response = await api.post<CompoundQuestionDto>(
    contentApiPaths.lessonCompounds(lessonId),
    data,
  );
  return response.data;
}

export async function updateLessonCompound(
  lessonId: string,
  compoundId: string,
  data: CompoundQuestionPayload,
): Promise<CompoundQuestionDto> {
  const response = await api.patch<CompoundQuestionDto>(
    contentApiPaths.lessonCompound(lessonId, compoundId),
    data,
  );
  return response.data;
}

/** Gỡ câu lớn = gỡ cả các ý khỏi tiết (câu vẫn ở ngân hàng). */
export async function removeLessonCompound(
  lessonId: string,
  compoundId: string,
): Promise<void> {
  await api.delete(contentApiPaths.lessonCompound(lessonId, compoundId));
}

/** Đặt lại toàn bộ bố cục tiết (thứ tự câu / câu lớn / ý). */
export async function setLessonLayout(
  lessonId: string,
  items: LessonLayoutItemDto[],
): Promise<void> {
  await api.put(contentApiPaths.lessonLayout(lessonId), { items });
}
