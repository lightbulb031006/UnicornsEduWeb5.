"use client";

import {
  QUESTION_SKILL_LABELS,
  QUESTION_TYPE_LABELS,
  questionTypeLabel,
} from "@/dtos/question.dto";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import { useState } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useDebounce } from "use-debounce";
import * as questionApi from "@/lib/apis/question.api";
import { questionKeys } from "@/lib/query-keys";
import { invalidateQuestionScopedQueries } from "@/lib/query-invalidation";
import { useCourseModules } from "@/lib/hooks/useCourseModules";
import { useCourseDifficultyLevels } from "@/lib/hooks/useCourseDifficultyLevels";
import MathContent from "@/components/ui/MathContent";
import UpgradedSelect from "@/components/ui/UpgradedSelect";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableHeader,
  TableBody,
  TableRow,
  TableHead,
  TableCell,
} from "@/components/ui/table";
import type { Question, QuestionFilter } from "@/dtos/question.dto";
import { QuestionSkillDto, QuestionTypeDto } from "@/dtos/question.dto";
import QuestionFormDialog from "@/components/admin/question/QuestionFormDialog";
import { Skeleton } from "@/components/ui/skeleton";
import AiImportModal from "@/components/admin/question-bank/AiImportModal";
import SharedMaterialFormDialog from "@/components/admin/question-bank/SharedMaterialFormDialog";
import QuestionSetCard from "@/components/admin/question-bank/QuestionSetCard";
import type { SharedMaterial } from "@/dtos/shared-material.dto";
import { useSharedMaterials } from "@/lib/hooks/useSharedMaterials";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { resolveQuestionBankEmptyModuleCopy } from "@/lib/question-bank-empty-module";
import { numberBlanks } from "@/lib/fill-blank";
import { InfiniteScrollSentinel } from "@/components/ui/InfiniteScrollSentinel";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const PAGE_SIZE = 20;
/** Bộ câu hỏi đã tải hết một lần (`useSharedMaterials`): chỉ hiện dần theo lượt. */
const SET_BATCH = 12;

type BankView = "sets" | "questions";

export function QuestionBankTab({
  courseId,
  canMutateQuestions,
  canViewContentTab,
  onOpenContentTab,
}: {
  courseId: string;
  canMutateQuestions: boolean;
  canViewContentTab: boolean;
  onOpenContentTab: () => void;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [debouncedSearch] = useDebounce(search.trim(), 300);
  const [typeFilter, setTypeFilter] = useState<string>("");
  const [chapterFilter, setChapterFilter] = useState<string>("");
  const [difficultyFilter, setDifficultyFilter] = useState<string>("");
  const [skillFilter, setSkillFilter] = useState<string>("");
  const { data: appConfig } = useAppConfig();
  const showSkills = appConfig?.questionSkills ?? false;
  const showMaterials = appConfig?.sharedMaterials ?? false;
  // Form Bộ câu hỏi: null = đóng, "new" = tạo bộ.
  const [setForm, setSetForm] = useState<SharedMaterial | "new" | null>(null);
  const { data: materials = [] } = useSharedMaterials(courseId, showMaterials);
  const [view, setView] = useState<BankView>("sets");
  // Số bộ đang hiện, gắn với khoá bộ lọc của bộ: lọc đổi thì tự về lượt đầu.
  const [setWindow, setSetWindow] = useState({ key: "", count: SET_BATCH });
  const [showForm, setShowForm] = useState(false);
  const [showAiImport, setShowAiImport] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<Question | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Question | null>(null);

  const { data: modules = [], isLoading: isChaptersLoading } =
    useCourseModules(courseId);
  const { data: difficultyLevels = [] } = useCourseDifficultyLevels(courseId);
  const hasChapters = modules.length > 0;

  const filter: QuestionFilter = {
    courseId,
    search: debouncedSearch || undefined,
    type: (typeFilter as QuestionTypeDto) || undefined,
    moduleId: chapterFilter || undefined,
    difficultyLevelId: difficultyFilter || undefined,
    skill: showSkills
      ? (skillFilter as QuestionSkillDto) || undefined
      : undefined,
    // JP: bộ hiện dạng thẻ riêng, danh sách dưới chỉ còn câu lẻ.
    standalone: showMaterials ? "true" : undefined,
  };

  // Lấy dư 1 câu mỗi trang để biết còn trang sau mà không cần API đếm.
  const {
    data: questionPages,
    isLoading,
    hasNextPage,
    isFetchingNextPage,
    fetchNextPage,
  } = useInfiniteQuery({
    queryKey: questionKeys.list({
      ...filter,
      mode: "infinite",
      take: PAGE_SIZE,
    } as Record<string, unknown>),
    queryFn: ({ pageParam }) =>
      questionApi.getQuestions(filter, pageParam, PAGE_SIZE + 1),
    initialPageParam: 0,
    getNextPageParam: (lastPage, _all, lastSkip) =>
      lastPage.length > PAGE_SIZE ? lastSkip + PAGE_SIZE : undefined,
    enabled: Boolean(courseId) && hasChapters,
  });
  const questions = (questionPages?.pages ?? []).flatMap((p) =>
    p.slice(0, PAGE_SIZE),
  );

  const invalidate = async (scopeCourseId?: string) => {
    await invalidateQuestionScopedQueries(
      queryClient,
      scopeCourseId || courseId,
    );
  };

  const deleteMutation = useMutation({
    mutationFn: questionApi.deleteQuestion,
    onSuccess: async () => {
      const scopedId = deleteTarget?.courseId || courseId;
      toast.success("Đã xoá câu hỏi.");
      setDeleteTarget(null);
      await invalidate(scopedId);
    },
    onError: (err: {
      response?: { data?: { message?: string; usedBy?: string[] } };
    }) => {
      const data = err?.response?.data;
      if (data?.usedBy?.length) {
        toast.error(
          `Câu hỏi đang được dùng ở ${data.usedBy.length} chuyên đề. Không thể xoá.`,
        );
      } else {
        toast.error(data?.message || "Không thể xoá câu hỏi.");
      }
    },
  });

  const openCreate = () => {
    setEditingQuestion(null);
    setShowForm(true);
  };

  const openEdit = (q: Question) => {
    setEditingQuestion(q);
    setShowForm(true);
  };

  const chapterOptions = [
    { value: "", label: "Tất cả chuyên đề" },
    ...modules.map((ch) => ({ value: ch.id, label: ch.title })),
  ];
  const difficultyOptions = [
    { value: "", label: "Tất cả độ khó" },
    ...difficultyLevels.map((d) => ({ value: d.id, label: d.name })),
  ];
  const typeOptions = [
    { value: "", label: "Tất cả loại" },
    ...Object.entries(QUESTION_TYPE_LABELS).map(([value, label]) => ({
      value,
      label,
    })),
  ];
  const skillOptions = [
    { value: "", label: "Tất cả kỹ năng" },
    ...Object.entries(QUESTION_SKILL_LABELS).map(([value, label]) => ({
      value,
      label,
    })),
  ];
  const moduleTitleById = new Map(modules.map((m) => [m.id, m.title]));
  const searchText = debouncedSearch.toLowerCase();
  const visibleSets = showMaterials
    ? materials.filter(
        (m) =>
          (!chapterFilter || m.moduleId === chapterFilter) &&
          (!searchText ||
            m.title.toLowerCase().includes(searchText) ||
            m.content.toLowerCase().includes(searchText)),
      )
    : [];

  const setFilterKey = `${chapterFilter}|${searchText}`;
  const visibleSetCount =
    setWindow.key === setFilterKey ? setWindow.count : SET_BATCH;
  const shownSets = visibleSets.slice(0, visibleSetCount);
  const showMoreSets = () =>
    setSetWindow({ key: setFilterKey, count: visibleSetCount + SET_BATCH });

  const questionList = isLoading ? (
    <div
      className="space-y-2"
      role="status"
      aria-label="Đang tải danh sách câu hỏi"
    >
      <Skeleton className="h-20 w-full md:h-10" />
      <Skeleton className="h-20 w-full md:h-10" />
      <Skeleton className="h-20 w-full md:h-10" />
      <Skeleton className="h-20 w-full md:h-10" />
      <Skeleton className="h-20 w-full md:h-10" />
    </div>
  ) : questions.length === 0 ? (
    <p className="rounded-lg border border-dashed border-border-default p-6 text-center text-sm text-text-muted">
      {showMaterials ? "Chưa có câu lẻ nào." : "Chưa có câu hỏi nào."}
    </p>
  ) : (
    <>
      <ul className="flex flex-col gap-3 md:hidden">
        {questions.map((q) => (
          <li
            key={q.id}
            role="button"
            tabIndex={0}
            className="group relative cursor-pointer rounded-lg border border-border-default bg-bg-primary p-3 transition-colors hover:bg-bg-secondary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            onClick={() => openEdit(q)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                openEdit(q);
              }
            }}
            aria-label="Sửa câu hỏi"
          >
            {canMutateQuestions ? (
              <button
                type="button"
                className="absolute right-2 top-2 rounded-lg p-2 text-text-muted transition-colors hover:bg-error/10 hover:text-error focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                aria-label="Xoá câu hỏi"
                title="Xoá"
                onClick={(e) => {
                  e.stopPropagation();
                  setDeleteTarget(q);
                }}
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
            ) : null}
            <MathContent
              content={numberBlanks(q.content)}
              className="line-clamp-4 pr-10 text-sm text-text-primary"
            />
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-text-secondary">
              <Badge variant={q.type === "single_choice" ? "info" : "success"}>
                {questionTypeLabel(q.type)}
              </Badge>
              <QuestionSkillBadges skills={q.skills} />
            </div>
          </li>
        ))}
      </ul>

      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Nội dung</TableHead>
              <TableHead className="w-40">Loại</TableHead>
              <TableHead className="w-12">
                <span className="sr-only">Xoá</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {questions.map((q) => (
              <TableRow
                key={q.id}
                role="button"
                tabIndex={0}
                className="group cursor-pointer"
                onClick={() => openEdit(q)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    openEdit(q);
                  }
                }}
                aria-label="Sửa câu hỏi"
              >
                <TableCell className="max-w-xs">
                  <MathContent
                    content={numberBlanks(q.content)}
                    className="line-clamp-2 text-sm"
                  />
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1">
                    <Badge
                      variant={q.type === "single_choice" ? "info" : "success"}
                    >
                      {questionTypeLabel(q.type)}
                    </Badge>
                    <QuestionSkillBadges skills={q.skills} />
                  </div>
                </TableCell>
                <TableCell
                  className="text-right"
                  onClick={(e) => e.stopPropagation()}
                >
                  {canMutateQuestions ? (
                    <button
                      type="button"
                      className="rounded-lg p-2 text-text-muted opacity-0 transition-[opacity,background-color,color] group-hover:opacity-100 group-focus-within:opacity-100 hover:bg-error/10 hover:text-error focus:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                      aria-label="Xoá câu hỏi"
                      title="Xoá"
                      onClick={() => setDeleteTarget(q)}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </button>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <InfiniteScrollSentinel
        hasMore={Boolean(hasNextPage)}
        loading={isFetchingNextPage}
        itemCount={questions.length}
        onReachEnd={() => {
          if (!isFetchingNextPage) void fetchNextPage();
        }}
        loadingLabel="Đang tải thêm câu hỏi…"
      />
    </>
  );

  if (isChaptersLoading) {
    return (
      <div
        className="space-y-2 rounded-xl border border-border-default bg-bg-surface p-3 sm:rounded-lg sm:p-5"
        role="status"
        aria-label="Đang tải ngân hàng câu hỏi"
      >
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-20 w-full md:h-10" />
        <Skeleton className="h-20 w-full md:h-10" />
        <Skeleton className="h-20 w-full md:h-10" />
      </div>
    );
  }

  if (!hasChapters) {
    const copy = resolveQuestionBankEmptyModuleCopy(canViewContentTab);
    return (
      <section className="rounded-xl border border-dashed border-border-default bg-bg-surface p-4 sm:rounded-lg sm:p-6">
        <h2 className="text-base font-semibold text-text-primary">
          {copy.title}
        </h2>
        <p className="mt-1 text-sm text-text-secondary">{copy.body}</p>
        {copy.actionLabel ? (
          <button
            type="button"
            onClick={onOpenContentTab}
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-text-inverse hover:bg-primary/90 sm:min-h-10"
          >
            {copy.actionLabel}
          </button>
        ) : null}
      </section>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 rounded-xl border border-border-default bg-bg-surface p-3 shadow-sm sm:rounded-lg sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="text-lg font-bold text-text-primary sm:text-xl">
          Ngân hàng câu hỏi
        </h2>
        {canMutateQuestions ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setShowAiImport(true)}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-border-default bg-bg-surface px-4 py-2 text-sm font-medium text-text-primary hover:bg-bg-secondary/40 sm:min-h-10 sm:flex-none sm:w-auto"
            >
              Nhập từ AI
            </button>
            {showMaterials ? (
              <button
                type="button"
                onClick={() => setSetForm("new")}
                className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md border border-primary/40 bg-bg-surface px-4 py-2 text-sm font-medium text-primary hover:bg-primary/5 sm:min-h-10 sm:flex-none sm:w-auto"
              >
                + Thêm bộ câu hỏi
              </button>
            ) : null}
            <button
              type="button"
              onClick={openCreate}
              className="inline-flex min-h-11 flex-1 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-text-inverse hover:bg-primary/90 sm:min-h-10 sm:flex-none"
            >
              + Thêm câu hỏi
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-start">
        <input
          type="text"
          aria-label="Tìm kiếm nội dung"
          placeholder="Tìm kiếm nội dung..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="min-h-11 w-full rounded-md border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus md:w-64 md:shrink-0"
        />
        <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <UpgradedSelect
            value={chapterFilter}
            onValueChange={setChapterFilter}
            searchable
            options={chapterOptions}
            placeholder="Chuyên đề"
            ariaLabel="Lọc theo chuyên đề"
            noResultsLabel="Không tìm thấy chuyên đề phù hợp."
          />
          <UpgradedSelect
            value={difficultyFilter}
            onValueChange={setDifficultyFilter}
            options={difficultyOptions}
            placeholder="Độ khó"
            ariaLabel="Lọc theo độ khó"
          />
          <UpgradedSelect
            value={typeFilter}
            onValueChange={setTypeFilter}
            options={typeOptions}
            placeholder="Loại câu hỏi"
            ariaLabel="Lọc theo loại"
          />
          {showSkills ? (
            <UpgradedSelect
              value={skillFilter}
              onValueChange={setSkillFilter}
              options={skillOptions}
              placeholder="Kỹ năng"
              ariaLabel="Lọc theo kỹ năng"
            />
          ) : null}
        </div>
      </div>

      {showMaterials ? (
        <Tabs
          value={view}
          onValueChange={(v) => setView(v as BankView)}
          className="gap-3"
        >
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="sets" className="sm:flex-none">
              Bộ câu hỏi ({visibleSets.length})
            </TabsTrigger>
            <TabsTrigger value="questions" className="sm:flex-none">
              Câu hỏi lẻ
            </TabsTrigger>
          </TabsList>
          <TabsContent value="sets">
            {visibleSets.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border-default p-6 text-center text-sm text-text-muted">
                Chưa có bộ câu hỏi nào.
              </p>
            ) : (
              <>
                <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {shownSets.map((set) => (
                    <QuestionSetCard
                      key={set.id}
                      courseId={courseId}
                      set={set}
                      moduleTitle={moduleTitleById.get(set.moduleId)}
                      onOpen={() => setSetForm(set)}
                    />
                  ))}
                </ul>
                <InfiniteScrollSentinel
                  hasMore={shownSets.length < visibleSets.length}
                  itemCount={shownSets.length}
                  onReachEnd={showMoreSets}
                />
              </>
            )}
          </TabsContent>
          <TabsContent value="questions">{questionList}</TabsContent>
        </Tabs>
      ) : (
        questionList
      )}

      {deleteTarget ? (
        <ConfirmDialog
          open
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          title="Xác nhận xoá"
          description="Bạn có chắc muốn xoá câu hỏi này? Hành động này không thể hoàn tác."
          confirmLabel="Xoá"
          cancelLabel="Huỷ"
          variant="destructive"
          confirmPending={deleteMutation.isPending}
          onConfirm={() => {
            deleteMutation.mutate(deleteTarget.id);
          }}
        />
      ) : null}

      {showForm ? (
        <QuestionFormDialog
          question={editingQuestion}
          courseId={courseId}
          onClose={() => {
            setShowForm(false);
            setEditingQuestion(null);
          }}
          onSaved={() => {
            setShowForm(false);
            setEditingQuestion(null);
          }}
        />
      ) : null}

      {showAiImport ? (
        <AiImportModal
          courseId={courseId}
          onClose={() => setShowAiImport(false)}
          onImported={async () => {
            setShowAiImport(false);
            await invalidate();
          }}
        />
      ) : null}

      {setForm ? (
        <SharedMaterialFormDialog
          courseId={courseId}
          material={setForm === "new" ? null : setForm}
          onClose={() => setSetForm(null)}
        />
      ) : null}
    </div>
  );
}

function QuestionSkillBadges({ skills }: { skills?: QuestionSkillDto[] }) {
  if (!skills?.length) return null;
  return (
    <>
      {skills.map((skill) => (
        <Badge key={skill} variant="secondary">
          {QUESTION_SKILL_LABELS[skill]}
        </Badge>
      ))}
    </>
  );
}
