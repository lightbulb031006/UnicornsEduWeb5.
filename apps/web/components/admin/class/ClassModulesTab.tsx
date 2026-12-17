"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Layers, Plus } from "lucide-react";
import { classKeys } from "@/lib/query-keys";
import type {
  ClassContentRemovalTarget,
  TheoryProgressTarget,
} from "@/dtos/class-content.dto";
import ClassContentManager from "@/components/admin/ClassContentManager";
import ClassModulesDialog from "@/components/admin/ClassModulesDialog";
import ClassModuleGroups from "@/components/admin/class/ClassModuleGroups";
import TheoryProgressDialog from "@/components/admin/class/TheoryProgressDialog";
import RemoveClassContentItemDialog from "@/components/admin/class/RemoveClassContentItemDialog";

const TOOLBAR_BUTTON_CLASS =
  "inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary hover:bg-bg-secondary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-border-focus";

/**
 * Tab **Chuyên đề** trang lớp admin/staff: thêm/gỡ chuyên đề, thêm/gỡ lẻ tiết,
 * nhóm nội dung theo thứ tự của lớp (kéo-thả khi `canManageContent`).
 *
 * Nội dung lớp chỉ Admin, gia sư của lớp và Quản lý lớp vào được (BE
 * `validateStaffClassAccess`); role khác thấy thông báo, không gọi API.
 */
export default function ClassModulesTab({
  classId,
  canManageContent,
  practiceActionsBasePath,
}: {
  classId: string;
  /**
   * Admin / gia sư của lớp / Quản lý lớp: thêm/gỡ chuyên đề, thêm/gỡ lẻ tiết,
   * sắp thứ tự, xem tiến độ lý thuyết. `false` → chỉ hiện thông báo.
   */
  canManageContent: boolean;
  /** Có thì hiện nút Kết quả / Chấm bài cho tiết thực hành. */
  practiceActionsBasePath?: string | null;
}) {
  if (!canManageContent) {
    return (
      <div className="rounded-xl border border-dashed border-border-default p-6 text-center text-sm text-text-muted">
        Nội dung chuyên đề chỉ hiển thị cho Admin, gia sư của lớp và Quản lý
        lớp.
      </div>
    );
  }

  return (
    <ClassModulesWorkspace
      classId={classId}
      practiceActionsBasePath={practiceActionsBasePath}
    />
  );
}

function ClassModulesWorkspace({
  classId,
  practiceActionsBasePath,
}: {
  classId: string;
  practiceActionsBasePath?: string | null;
}) {
  const queryClient = useQueryClient();
  const [practiceAddOpen, setPracticeAddOpen] = useState(false);
  const [modulesOpen, setModulesOpen] = useState(false);
  const [openContent, setOpenContent] = useState<{
    id: string;
    token: number;
  } | null>(null);
  const [theoryProgressItem, setTheoryProgressItem] =
    useState<TheoryProgressTarget | null>(null);
  const [removeItem, setRemoveItem] =
    useState<ClassContentRemovalTarget | null>(null);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setModulesOpen(true)}
          className={TOOLBAR_BUTTON_CLASS}
        >
          <Layers className="size-3.5" aria-hidden />
          Chuyên đề
        </button>
        <button
          type="button"
          onClick={() => setPracticeAddOpen(true)}
          className={TOOLBAR_BUTTON_CLASS}
        >
          <Plus className="size-3.5" aria-hidden />
          Thêm tiết
        </button>
      </div>

      <ClassModuleGroups
        classId={classId}
        canReorder
        practiceActionsBasePath={practiceActionsBasePath}
        onOpenItem={(id) => setOpenContent({ id, token: Date.now() })}
        onOpenTheoryProgress={setTheoryProgressItem}
        onRemoveItem={setRemoveItem}
      />

      <ClassContentManager
        classId={classId}
        canManage
        practiceActionsBasePath={practiceActionsBasePath}
        addOnly
        addOpen={practiceAddOpen}
        onAddOpenChange={setPracticeAddOpen}
        autoOpenContentItemId={openContent?.id ?? null}
        autoOpenToken={openContent?.token ?? 0}
        onChanged={() => {
          void queryClient.invalidateQueries({
            queryKey: classKeys.contentGroups(classId),
          });
        }}
      />

      {modulesOpen ? (
        <ClassModulesDialog
          classId={classId}
          onClose={() => setModulesOpen(false)}
        />
      ) : null}

      <RemoveClassContentItemDialog
        classId={classId}
        target={removeItem}
        onClose={() => setRemoveItem(null)}
      />

      {theoryProgressItem ? (
        <TheoryProgressDialog
          classId={classId}
          item={theoryProgressItem}
          onClose={() => setTheoryProgressItem(null)}
        />
      ) : null}
    </div>
  );
}
