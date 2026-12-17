"use client";

import { useState, type FormEvent } from "react";
import { Plus, X } from "lucide-react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import ClassCard from "@/components/admin/class/ClassCard";
import { confirmUnsavedClose, useConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import UpgradedSelect from "@/components/ui/UpgradedSelect";
import {
  CLASS_UNIOJ_LINK_MODE_LABELS,
  CLASS_UNIOJ_LINK_MODE_OPTIONS,
  type ClassDetail,
  type ClassUniojLinkMode,
  UNIOJ_MAX_ORGANIZATIONS_PER_CLASS,
} from "@/dtos/class.dto";
import * as classApi from "@/lib/apis/class.api";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import {
  cleanUniojOrganizationUrls as cleanUrls,
  validateUniojOrganizationUrls,
} from "@/lib/unioj-organization-url";
import { classKeys } from "@/lib/query-keys";

const INPUT_CLASS =
  "min-h-11 w-full rounded-xl border border-border-default bg-bg-surface px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus/40";

const MODE_HINTS: Record<ClassUniojLinkMode, string> = {
  role: "Học sinh chính thức của lớp được role unistudent trên OJ, không vào lớp OJ nào.",
  organization:
    "Học sinh được thêm vào các lớp OJ theo link bên dưới, không gán role unistudent. Combo (vd PRE-HSG + PRE-VOI) thì thêm nhiều link. Đổi link sau vẫn được.",
};

type Props = {
  classDetail: Pick<ClassDetail, "id" | "uniojLinkMode" | "uniojOrganizationUrls" | "course">;
  /** Admin + Trưởng ban Đào tạo + Trưởng phòng Sale & CSKH (cùng quyền Thông tin lớp). */
  canEdit: boolean;
};

/** Card **Liên kết OJ** trên trang chi tiết lớp — chỉ instance IT. */
export default function ClassUniojLinkCard({ classDetail, canEdit }: Props) {
  const { data: appConfig } = useAppConfig();
  const [open, setOpen] = useState(false);
  if (appConfig?.profile !== "it") return null;

  const mode = classDetail.uniojLinkMode ?? "role";
  const urls = classDetail.uniojOrganizationUrls ?? [];
  // Không liên kết OJ (THPTQG) đặt ở cấp khoá; khi tắt, cài đặt của lớp không có hiệu lực.
  const courseUnlinked = classDetail.course?.uniojLinked === false;

  if (courseUnlinked) {
    return (
      <ClassCard title="Liên kết OJ">
        <p className="font-medium">Không liên kết OJ</p>
        <p className="mt-1 text-xs text-text-muted">
          Khoá {classDetail.course?.name ? `«${classDetail.course.name}» ` : ""}đã tắt Liên kết OJ
          (vd THPTQG): học sinh của lớp không được gán role unistudent, không thêm vào lớp OJ. Bật
          lại ở trang sửa khoá học.
        </p>
      </ClassCard>
    );
  }

  return (
    <ClassCard
      title="Liên kết OJ"
      action={
        canEdit ? (
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="inline-flex min-h-11 w-full items-center justify-center rounded-md border border-border-default bg-bg-surface px-3 py-1.5 text-xs font-medium text-text-primary transition-colors duration-200 hover:bg-bg-tertiary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus sm:min-h-0 sm:w-auto"
          >
            Chỉnh sửa
          </button>
        ) : null
      }
    >
      <p className="font-medium">{CLASS_UNIOJ_LINK_MODE_LABELS[mode]}</p>
      {mode === "organization" ? (
        urls.length > 0 ? (
          <ul className="mt-1 space-y-0.5">
            {urls.map((url) => (
              <li key={url}>
                <a
                  href={url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block break-all text-xs text-primary underline-offset-2 hover:underline"
                >
                  {url}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-xs text-error">Chưa có link lớp OJ.</p>
        )
      ) : null}
      <p className="mt-1 text-xs text-text-muted">{MODE_HINTS[mode]}</p>
      {open ? (
        <EditClassUniojLinkDialog
          classId={classDetail.id}
          initialMode={mode}
          initialUrls={urls}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </ClassCard>
  );
}

function EditClassUniojLinkDialog({
  classId,
  initialMode,
  initialUrls,
  onClose,
}: {
  classId: string;
  initialMode: ClassUniojLinkMode;
  initialUrls: string[];
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirmDialog();
  const [mode, setMode] = useState<ClassUniojLinkMode>(initialMode);
  const [urls, setUrls] = useState<string[]>(initialUrls.length > 0 ? initialUrls : [""]);
  const [urlErrors, setUrlErrors] = useState<(string | null)[]>([]);
  const [listError, setListError] = useState<string | null>(null);
  const isDirty =
    mode !== initialMode || cleanUrls(urls).join("\n") !== cleanUrls(initialUrls).join("\n");
  const canAddRow = urls.length < UNIOJ_MAX_ORGANIZATIONS_PER_CLASS;

  const mutation = useMutation({
    mutationFn: () =>
      classApi.updateClassUniojLink(classId, {
        mode,
        organization_urls: mode === "organization" ? cleanUrls(urls) : [],
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: classKeys.detail(classId) });
      toast.success("Đã lưu liên kết OJ của lớp.");
      onClose();
    },
    onError: (error) => {
      toast.error(getMutationErrorMessage(error, "Không lưu được liên kết OJ."));
    },
  });

  const updateUrl = (index: number, value: string) => {
    setUrls((current) => current.map((url, i) => (i === index ? value : url)));
    setUrlErrors((current) => current.map((error, i) => (i === index ? null : error)));
  };

  const removeUrl = (index: number) => {
    setUrls((current) => {
      const next = current.filter((_, i) => i !== index);
      return next.length > 0 ? next : [""];
    });
    setUrlErrors((current) => current.filter((_, i) => i !== index));
  };

  const addUrl = () => {
    if (!canAddRow) return;
    setUrls((current) => [...current, ""]);
    setListError(null);
  };

  const requestClose = async () => {
    if (mutation.isPending) return;
    if (await confirmUnsavedClose(confirm, isDirty)) onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mode === "organization") {
      const errors = validateUniojOrganizationUrls(urls);
      setUrlErrors(errors);
      if (errors.some(Boolean)) return;
      if (cleanUrls(urls).length === 0) {
        setListError("Cần ít nhất 1 link lớp OJ.");
        return;
      }
    }
    setUrlErrors([]);
    setListError(null);
    mutation.mutate();
  };

  return (
    <>
      <ResponsiveDialog
        size="lg"
        labelledBy="edit-class-unioj-link-title"
        onBackdropClick={() => void requestClose()}
      >
        <div className="border-b border-border-default px-4 py-3 sm:px-6">
          <h2 id="edit-class-unioj-link-title" className="text-lg font-semibold text-text-primary">
            Liên kết OJ của lớp
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Lưu xong, quyền OJ của học sinh trong lớp được đồng bộ lại.
          </p>
        </div>
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <ResponsiveDialogBody className="space-y-4">
            <label className="flex flex-col gap-1 text-sm text-text-secondary">
              <span>Cách liên kết</span>
              <UpgradedSelect
                name="unioj-link-mode"
                value={mode}
                onValueChange={(value) => setMode(value as ClassUniojLinkMode)}
                options={CLASS_UNIOJ_LINK_MODE_OPTIONS}
                buttonClassName="min-h-11 rounded-xl border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                menuClassName="rounded-2xl border border-border-default bg-bg-surface p-1.5 shadow-2xl"
              />
              <span className="text-xs text-text-muted">{MODE_HINTS[mode]}</span>
            </label>
            {mode === "organization" ? (
              <fieldset className="flex flex-col gap-2 text-sm text-text-secondary">
                <legend className="mb-1">
                  Link lớp OJ<span className="text-error"> *</span>
                  <span className="ml-1 text-xs text-text-muted">
                    (tối đa {UNIOJ_MAX_ORGANIZATIONS_PER_CLASS})
                  </span>
                </legend>
                {urls.map((url, index) => {
                  const error = urlErrors[index] ?? null;
                  const inputId = `unioj-organization-url-${index}`;
                  return (
                    <div key={index} className="flex flex-col gap-1">
                      <div className="flex items-center gap-2">
                        <label htmlFor={inputId} className="sr-only">
                          Link lớp OJ {index + 1}
                        </label>
                        <input
                          id={inputId}
                          name="organization_urls"
                          type="url"
                          inputMode="url"
                          autoComplete="off"
                          value={url}
                          onChange={(event) => updateUrl(index, event.target.value)}
                          placeholder="https://oj.uniedu.vn/organization/<số>-<tên>"
                          aria-invalid={Boolean(error)}
                          className={`${INPUT_CLASS} min-w-0 flex-1`}
                        />
                        <button
                          type="button"
                          onClick={() => removeUrl(index)}
                          disabled={urls.length === 1 && !url}
                          aria-label={`Xoá link lớp OJ ${index + 1}`}
                          className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl border border-border-default text-text-muted hover:bg-bg-secondary/40 hover:text-error focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-40"
                        >
                          <X className="size-4" aria-hidden />
                        </button>
                      </div>
                      {error ? <span className="text-xs text-error">{error}</span> : null}
                    </div>
                  );
                })}
                <button
                  type="button"
                  onClick={addUrl}
                  disabled={!canAddRow}
                  className="inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-border-default px-3 py-2 text-sm text-text-secondary hover:bg-bg-secondary/40 focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-50 sm:w-auto sm:self-start"
                >
                  <Plus className="size-4" aria-hidden />
                  Thêm lớp OJ
                </button>
                {listError ? <span className="text-xs text-error">{listError}</span> : null}
              </fieldset>
            ) : null}
          </ResponsiveDialogBody>
          <ResponsiveActionFooter>
            <button
              type="button"
              onClick={() => void requestClose()}
              disabled={mutation.isPending}
              className="min-h-11 rounded-xl border border-border-default px-4 py-2 text-sm text-text-secondary hover:bg-bg-secondary/40 disabled:opacity-50"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={mutation.isPending || !isDirty}
              className="min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-text-inverse hover:bg-primary/90 disabled:opacity-50"
            >
              {mutation.isPending ? "Đang lưu…" : "Lưu"}
            </button>
          </ResponsiveActionFooter>
        </form>
      </ResponsiveDialog>
      {dialog}
    </>
  );
}
