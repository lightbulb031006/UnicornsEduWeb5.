"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import StaffBonusCard, {
  type MockBonus,
} from "@/components/admin/staff/StaffBonusCard";
import type { ManagedBonusPayload, StaffBonusView } from "@/dtos/bonus.dto";
import {
  createSaleCsTeamBonus,
  deleteSaleCsTeamBonus,
  listSaleCsTeamBonuses,
  saleCsTeamKeys,
  updateSaleCsTeamBonus,
} from "@/lib/apis/sale-cs-team.api";
import {
  createTrainingTutorBonus,
  deleteTrainingTutorBonus,
  listTrainingTutorBonuses,
  trainingTutorKeys,
  updateTrainingTutorBonus,
} from "@/lib/apis/training-tutor.api";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import StaffBonusDetailDialog from "./StaffBonusDetailDialog";
import StaffBonusFormDialog from "./StaffBonusFormDialog";

/** Nguồn thưởng theo phạm vi của trưởng đang xem (backend đã lọc quyền). */
export type StaffBonusSource = "saleCsTeam" | "training";

const SOURCE_API = {
  saleCsTeam: {
    list: listSaleCsTeamBonuses,
    create: createSaleCsTeamBonus,
    update: updateSaleCsTeamBonus,
    remove: deleteSaleCsTeamBonus,
    key: saleCsTeamKeys.bonuses,
    /** Prefix mọi tháng của một nhân sự — invalidate sau khi ghi. */
    staffPrefix: (staffId: string) => ["sale-cs-team", "bonuses", staffId],
  },
  training: {
    list: listTrainingTutorBonuses,
    create: createTrainingTutorBonus,
    update: updateTrainingTutorBonus,
    remove: deleteTrainingTutorBonus,
    key: trainingTutorKeys.bonuses,
    staffPrefix: (staffId: string) => ["training-tutors", "bonuses", staffId],
  },
} as const;

type FormState = { mode: "create" } | { mode: "edit"; bonus: StaffBonusView };

/**
 * «Thưởng tháng» y hệt `/admin/staffs/:id` (dùng chung `StaffBonusCard`).
 * `canManage` (cấp dưới của Trưởng phòng Sale & CSKH / Trưởng ban Đào tạo):
 * thêm, sửa, xoá thưởng/phạt còn chờ thanh toán; khoản đã thanh toán chỉ xem.
 */
export default function StaffBonusViewCard({
  source,
  staffId,
  staffName,
  month,
  canManage = false,
  workTypeOptions = [],
}: {
  source: StaffBonusSource;
  staffId: string;
  staffName: string;
  month: string;
  canManage?: boolean;
  workTypeOptions?: readonly string[];
}) {
  const api = SOURCE_API[source];
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);

  const { data, isLoading, isError } = useQuery<StaffBonusView[]>({
    queryKey: api.key(staffId, month),
    queryFn: () => api.list(staffId, month),
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: api.staffPrefix(staffId) });

  const saveMutation = useMutation({
    mutationFn: async (payload: ManagedBonusPayload) => {
      if (form?.mode === "edit") {
        await api.update(staffId, form.bonus.id, payload);
      } else {
        await api.create(staffId, payload);
      }
    },
    onSuccess: async () => {
      toast.success(
        form?.mode === "edit" ? "Đã cập nhật thưởng/phạt." : "Đã thêm thưởng/phạt.",
      );
      setForm(null);
      await invalidate();
    },
    onError: (error) => {
      toast.error(getMutationErrorMessage(error, "Không lưu được thưởng/phạt."));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (bonusId: string) => api.remove(staffId, bonusId),
    onSuccess: async () => {
      toast.success("Đã xoá thưởng/phạt.");
      await invalidate();
    },
    onError: (error) => {
      toast.error(getMutationErrorMessage(error, "Không xoá được thưởng/phạt."));
    },
  });

  const { bonuses, totals } = useMemo(() => {
    const rows: MockBonus[] = (data ?? []).map((item) => ({
      id: item.id,
      workType: item.workType,
      amount: item.amount,
      status: item.status === "paid" ? "paid" : "unpaid",
      createdAt: item.createdAt,
    }));
    const paid = rows
      .filter((row) => row.status === "paid")
      .reduce((sum, row) => sum + row.amount, 0);
    const total = rows.reduce((sum, row) => sum + row.amount, 0);
    return { bonuses: rows, totals: { total, paid, unpaid: total - paid } };
  }, [data]);

  const selected = selectedId
    ? data?.find((item) => item.id === selectedId)
    : undefined;

  const openRow = (row: MockBonus) => {
    const bonus = data?.find((item) => item.id === row.id);
    if (!bonus) return;
    // Khoản đã thanh toán chỉ Admin / Kế toán chi sửa → mở chi tiết chỉ xem.
    if (canManage && bonus.status !== "paid") {
      setForm({ mode: "edit", bonus });
    } else {
      setSelectedId(bonus.id);
    }
  };

  return (
    <div className="space-y-2">
      <StaffBonusCard
        bonuses={bonuses}
        totalMonth={totals.total}
        paid={totals.paid}
        unpaid={totals.unpaid}
        canManage={canManage}
        canEdit
        onEditBonus={openRow}
        onAddBonus={canManage ? () => setForm({ mode: "create" }) : undefined}
        onDeleteBonus={
          canManage ? (bonusId) => deleteMutation.mutate(bonusId) : undefined
        }
        isRowDeletable={(row) => row.status !== "paid"}
      />
      {selected ? (
        <StaffBonusDetailDialog
          bonus={selected}
          readOnlyHint={
            canManage
              ? "Khoản đã thanh toán — chỉ Admin / Kế toán chi sửa được."
              : undefined
          }
          onClose={() => setSelectedId(null)}
        />
      ) : null}
      {form ? (
        <StaffBonusFormDialog
          bonus={form.mode === "edit" ? form.bonus : undefined}
          staffName={staffName}
          month={month}
          workTypeOptions={workTypeOptions}
          isPending={saveMutation.isPending}
          onSubmit={(payload) => saveMutation.mutate(payload)}
          onClose={() => setForm(null)}
        />
      ) : null}
      {isLoading ? (
        <p className="text-sm text-text-muted" aria-live="polite">
          Đang tải dữ liệu thưởng…
        </p>
      ) : null}
      {isError ? (
        <p className="text-sm text-error" role="alert">
          Không tải được dữ liệu thưởng.
        </p>
      ) : null}
    </div>
  );
}
