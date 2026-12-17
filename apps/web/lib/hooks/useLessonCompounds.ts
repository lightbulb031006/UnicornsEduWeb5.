"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import * as compoundApi from "@/lib/apis/compound-question.api";
import { compoundQuestionKeys } from "@/lib/query-keys";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import type {
  CompoundQuestionPayload,
  LessonLayoutItemDto,
} from "@/dtos/course-content.dto";

/**
 * Câu lớn của một tiết + thao tác soạn (tạo / sửa / gỡ / đặt bố cục). Mọi thay
 * đổi gọi `onChanged` để làm mới danh sách câu của tiết (thực hành hoặc ôn nhẹ).
 */
export function useLessonCompounds(
  lessonId: string,
  enabled: boolean,
  onChanged: () => Promise<unknown> | void,
) {
  const queryClient = useQueryClient();
  const key = compoundQuestionKeys.list(lessonId);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: key }),
      onChanged(),
    ]);
  };

  const { data: compounds = [] } = useQuery({
    queryKey: key,
    queryFn: () => compoundApi.getLessonCompounds(lessonId),
    enabled: enabled && Boolean(lessonId),
  });

  const create = useMutation({
    mutationFn: (
      data: Required<Pick<CompoundQuestionPayload, "prompt">> &
        CompoundQuestionPayload,
    ) => compoundApi.createLessonCompound(lessonId, data),
    onSuccess: async () => {
      toast.success("Đã tạo câu lớn.");
      await refresh();
    },
    onError: (error) =>
      toast.error(getMutationErrorMessage(error, "Không thể tạo câu lớn.")),
  });

  const update = useMutation({
    mutationFn: ({ id, data }: { id: string; data: CompoundQuestionPayload }) =>
      compoundApi.updateLessonCompound(lessonId, id, data),
    onSuccess: async () => {
      toast.success("Đã lưu câu lớn.");
      await refresh();
    },
    onError: (error) =>
      toast.error(getMutationErrorMessage(error, "Không thể lưu câu lớn.")),
  });

  const remove = useMutation({
    mutationFn: (id: string) => compoundApi.removeLessonCompound(lessonId, id),
    onSuccess: async () => {
      toast.success("Đã gỡ câu lớn cùng các ý.");
      await refresh();
    },
    onError: (error) =>
      toast.error(getMutationErrorMessage(error, "Không thể gỡ câu lớn.")),
  });

  const setLayout = useMutation({
    mutationFn: (items: LessonLayoutItemDto[]) =>
      compoundApi.setLessonLayout(lessonId, items),
    onSettled: refresh,
    onError: (error) =>
      toast.error(getMutationErrorMessage(error, "Không thể đổi bố cục.")),
  });

  return { compounds, create, update, remove, setLayout };
}
