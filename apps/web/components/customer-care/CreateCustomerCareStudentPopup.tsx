"use client";

import { useState, type FormEvent, type HTMLInputTypeAttribute } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  ResponsiveActionFooter,
  ResponsiveDialog,
  ResponsiveDialogBody,
} from "@/components/ui/ResponsiveDialog";
import { confirmUnsavedClose, useConfirmDialog } from "@/components/ui/ConfirmDialog";
import UpgradedSelect from "@/components/ui/UpgradedSelect";
import type { StudentGender } from "@/dtos/user.dto";
import {
  STUDENT_LEARNING_STAGE_OPTIONS,
  type StudentLearningStage,
} from "@/dtos/student.dto";
import { useAppConfig } from "@/lib/hooks/useAppConfig";
import * as userApi from "@/lib/apis/user.api";
import { getMutationErrorMessage } from "@/lib/mutation-feedback";
import { suggestStudentAccountHandle } from "@/lib/account-handle";
import { useCreatePartnerAccountOptions } from "@/lib/hooks/useCreatePartnerAccountOptions";
import { isMoodleUnavailableError, toastMoodleUnavailable } from "@/lib/moodle-student-sync-error";
import { isUniojUnavailableError, toastUniojUnavailable } from "@/lib/unioj-student-sync-error";
import PartnerAccountOptionsFields from "./PartnerAccountOptionsFields";
import CustomerCareStaffPicker from "./CustomerCareStaffPicker";
import type { CustomerCareStaffOption } from "@/dtos/staff.dto";
import {
  CUSTOMER_CARE_STUDENT_FIELD_ORDER,
  EMPTY_CUSTOMER_CARE_STUDENT_FORM,
  buildCustomerCareStudentPayload,
  customerCareStudentFieldId,
  validateCustomerCareStudentForm,
  type CustomerCareStudentFormErrors,
  type CustomerCareStudentFormState,
  type CustomerCareStudentTextField as TextFieldKey,
} from "@/lib/customer-care-student-form";

const INPUT_CLASS =
  "min-h-11 w-full rounded-xl border border-border-default bg-bg-surface px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus/40";

const GENDER_OPTIONS: Array<{ value: StudentGender; label: string }> = [
  { value: "male", label: "Nam" },
  { value: "female", label: "Nữ" },
];

type FormTextFieldProps = {
  field: TextFieldKey;
  label: string;
  value: string;
  error?: string;
  required?: boolean;
  type?: HTMLInputTypeAttribute;
  autoComplete?: string;
  inputMode?: "numeric" | "tel" | "email" | "text";
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  onChange: (field: TextFieldKey, value: string) => void;
};

function FormTextField({
  field,
  label,
  value,
  error,
  required = false,
  type = "text",
  autoComplete = "off",
  inputMode,
  placeholder,
  hint,
  disabled = false,
  onChange,
}: FormTextFieldProps) {
  const inputId = customerCareStudentFieldId(field);
  return (
    <label htmlFor={inputId} className="flex flex-col gap-1 text-sm text-text-secondary">
      <span>
        {label}
        {required ? <span className="text-error"> *</span> : null}
      </span>
      <input
        id={inputId}
        name={field}
        type={type}
        value={value}
        autoComplete={autoComplete}
        inputMode={inputMode}
        placeholder={placeholder}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        onChange={(event) => onChange(field, event.target.value)}
        className={`${INPUT_CLASS} disabled:cursor-not-allowed disabled:opacity-60`}
      />
      {error ? (
        <span className="text-xs text-error">{error}</span>
      ) : hint ? (
        <span className="text-xs text-text-muted">{hint}</span>
      ) : null}
    </label>
  );
}

/** Ô nguồn của tên đăng nhập mặc định (`suggestStudentAccountHandle`). */
const HANDLE_SOURCE_FIELDS = new Set<TextFieldKey>([
  "lastName",
  "firstName",
  "province",
  "birthYear",
]);

type Props = {
  onClose: () => void;
  /**
   * `customerCare`: CSKH thuần — backend tự gán người tạo làm Người chăm sóc.
   * `saleCsHead` (15/11): Trưởng phòng Sale & CSKH — backend không tự gán.
   */
  variant?: "customerCare" | "saleCsHead";
};

const VARIANT_DESCRIPTION: Record<NonNullable<Props["variant"]>, string> = {
  customerCare:
    "Bạn sẽ là Người chăm sóc của học sinh này, áp % mặc định trên hồ sơ CSKH. Xếp lớp do admin/Trưởng phòng Sale & CSKH làm sau.",
  saleCsHead:
    "Tạo tài khoản đăng nhập kèm hồ sơ học sinh, gán luôn Người chăm sóc nếu đã biết. Xếp lớp làm sau trên hồ sơ học sinh.",
};

/**
 * Tạo học sinh kèm tài khoản đăng nhập (`POST /users/student`), không xếp lớp.
 * Dùng cho CSKH (`/staff/customer-care-detail`) và Trưởng phòng Sale & CSKH
 * (trang Học sinh).
 */
export default function CreateCustomerCareStudentPopup({
  onClose,
  variant = "customerCare",
}: Props) {
  const queryClient = useQueryClient();
  const { confirm, dialog } = useConfirmDialog();
  const [form, setForm] = useState<CustomerCareStudentFormState>(
    EMPTY_CUSTOMER_CARE_STUDENT_FORM,
  );
  const [errors, setErrors] = useState<CustomerCareStudentFormErrors>({});
  // Tên đăng nhập tự điền từ Họ/Tên/Tỉnh/Năm sinh cho tới khi người tạo gõ tay;
  // xoá trống ô → quay lại tự điền.
  const [handleEdited, setHandleEdited] = useState(false);
  // Instance IT: «Tạo tài khoản OJ» / «Tạo tài khoản Moodle» (mặc định không chọn), username = tên đăng nhập LMS.
  const partnerAccounts = useCreatePartnerAccountOptions(form.accountHandle);
  const isDirty =
    JSON.stringify(form) !== JSON.stringify(EMPTY_CUSTOMER_CARE_STUDENT_FORM) ||
    partnerAccounts.isDirty;
  // Instance IT: giai đoạn học quyết định quyền UNIOJ (lớp Test / role unistudent).
  const { data: appConfig } = useAppConfig();
  const showLearningStage = appConfig?.profile === "it";

  const createMutation = useMutation({
    mutationFn: () =>
      userApi.createStudentUser({
        ...buildCustomerCareStudentPayload(form, {
          includeLearningStage: showLearningStage,
        }),
        ...partnerAccounts.flags,
      }),
    onSuccess: async (response) => {
      // Danh sách học sinh (trang Học sinh) + summary portfolio CSKH.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["student", "list"] }),
        queryClient.invalidateQueries({ queryKey: ["customer-care"] }),
      ]);
      toast.success(response.message || "Tạo học sinh thành công.");
      onClose();
    },
    onError: (error: unknown) => {
      // Instance IT: hệ thống đã chọn (Moodle / UNIOJ) sập → không tạo được gì.
      if (isMoodleUnavailableError(error)) {
        toastMoodleUnavailable();
        return;
      }
      if (isUniojUnavailableError(error)) {
        toastUniojUnavailable();
        return;
      }
      toast.error(getMutationErrorMessage(error, "Không tạo được học sinh. Vui lòng thử lại."));
    },
  });

  const setTextField = (field: TextFieldKey, value: string) => {
    if (field === "accountHandle") setHandleEdited(value.trim() !== "");
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === "accountHandle" || handleEdited || !HANDLE_SOURCE_FIELDS.has(field)) {
        return next;
      }
      return { ...next, accountHandle: suggestStudentAccountHandle(next) };
    });
    setErrors((prev) => {
      if (!(field in prev)) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  // Chọn CSKH → điền sẵn % mặc định của người đó (vẫn sửa được); bỏ chọn → xoá %.
  const setCustomerCareStaff = (option: CustomerCareStaffOption | null) => {
    setForm((prev) => ({
      ...prev,
      customerCareStaff: option,
      customerCareProfitPercent:
        option?.defaultProfitPercent == null
          ? ""
          : String(Math.round(option.defaultProfitPercent * 100)),
    }));
    setErrors((prev) => {
      if (!("customerCareProfitPercent" in prev)) return prev;
      const next = { ...prev };
      delete next.customerCareProfitPercent;
      return next;
    });
  };

  const requestClose = async () => {
    if (createMutation.isPending) return;
    if (await confirmUnsavedClose(confirm, isDirty)) onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const nextErrors = validateCustomerCareStudentForm(form);
    setErrors(nextErrors);
    const partnerHandleError = nextErrors.accountHandle ? null : partnerAccounts.getHandleError();
    if (partnerHandleError) nextErrors.accountHandle = partnerHandleError;
    const firstErrorField = CUSTOMER_CARE_STUDENT_FIELD_ORDER.find((field) => nextErrors[field]);
    if (firstErrorField) {
      toast.error(nextErrors[firstErrorField]);
      document.getElementById(customerCareStudentFieldId(firstErrorField))?.focus();
      return;
    }
    createMutation.mutate();
  };

  const textFieldProps = (field: TextFieldKey) => ({
    field,
    value: form[field],
    error: errors[field],
    onChange: setTextField,
  });

  return (
    <>
      <ResponsiveDialog
        size="2xl"
        labelledBy="create-customer-care-student-title"
        onBackdropClick={() => void requestClose()}
      >
        <div className="border-b border-border-default px-4 py-3 sm:px-6">
          <h2
            id="create-customer-care-student-title"
            className="text-lg font-semibold text-text-primary"
          >
            Tạo học sinh mới
          </h2>
          <p className="mt-1 text-sm text-text-secondary">{VARIANT_DESCRIPTION[variant]}</p>
        </div>
        <form onSubmit={handleSubmit} noValidate className="flex min-h-0 flex-1 flex-col">
          <ResponsiveDialogBody className="space-y-5">
            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-text-primary">Học sinh</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormTextField {...textFieldProps("lastName")} label="Họ" required />
                <FormTextField {...textFieldProps("firstName")} label="Tên" required />
                <FormTextField
                  {...textFieldProps("birthYear")}
                  label="Năm sinh"
                  inputMode="numeric"
                />
                <label className="flex flex-col gap-1 text-sm text-text-secondary">
                  <span>Giới tính</span>
                  <UpgradedSelect
                    name="gender"
                    value={form.gender}
                    onValueChange={(value) =>
                      setForm((prev) => ({ ...prev, gender: value as StudentGender }))
                    }
                    options={GENDER_OPTIONS}
                    buttonClassName="min-h-11 rounded-xl border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                    menuClassName="rounded-2xl border border-border-default bg-bg-surface p-1.5 shadow-2xl"
                  />
                </label>
                {showLearningStage ? (
                  <label className="flex flex-col gap-1 text-sm text-text-secondary">
                    <span>Giai đoạn học</span>
                    <UpgradedSelect
                      name="learningStage"
                      value={form.learningStage}
                      onValueChange={(value) =>
                        setForm((prev) => ({
                          ...prev,
                          learningStage: value as StudentLearningStage,
                        }))
                      }
                      options={STUDENT_LEARNING_STAGE_OPTIONS}
                      buttonClassName="min-h-11 rounded-xl border border-border-default bg-bg-surface px-3 py-2 text-sm text-text-primary focus:border-border-focus focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
                      menuClassName="rounded-2xl border border-border-default bg-bg-surface p-1.5 shadow-2xl"
                    />
                    <span className="text-xs text-text-muted">
                      Học sinh test vào lớp Test trên OJ; Học thử có role unistudent.
                    </span>
                  </label>
                ) : null}
                <FormTextField {...textFieldProps("school")} label="Trường" />
                <FormTextField {...textFieldProps("province")} label="Tỉnh/thành" />
              </div>
              <FormTextField {...textFieldProps("goal")} label="Mục tiêu" />
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-text-primary">Tài khoản đăng nhập</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormTextField
                  {...textFieldProps("email")}
                  label="Email"
                  type="email"
                  inputMode="email"
                  required
                />
                <FormTextField
                  {...textFieldProps("phone")}
                  label="Số điện thoại"
                  type="tel"
                  inputMode="tel"
                  required
                />
                <FormTextField
                  {...textFieldProps("accountHandle")}
                  label="Tên đăng nhập"
                  required
                  placeholder="VD: PhuongVMVT2006"
                  hint="Tự điền theo Tên + viết tắt họ đệm + tỉnh + năm sinh. Sửa được."
                />
                <div className="hidden sm:block" aria-hidden />
                <FormTextField
                  {...textFieldProps("password")}
                  label="Mật khẩu"
                  type="password"
                  autoComplete="new-password"
                  required
                />
                <FormTextField
                  {...textFieldProps("confirmPassword")}
                  label="Nhập lại mật khẩu"
                  type="password"
                  autoComplete="new-password"
                  required
                />
              </div>
              <label className="flex items-start gap-2 text-sm text-text-secondary">
                <input
                  type="checkbox"
                  checked={form.emailVerified}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, emailVerified: event.target.checked }))
                  }
                  className="mt-0.5 size-4 rounded border-border-default"
                />
                <span>
                  Email đã xác thực — học sinh đăng nhập được ngay, không cần mở email xác thực.
                </span>
              </label>
              <PartnerAccountOptionsFields
                options={partnerAccounts}
                hideHints={Boolean(errors.accountHandle)}
                disabled={createMutation.isPending}
              />
            </section>

            <section className="space-y-3">
              <h3 className="text-sm font-semibold text-text-primary">Phụ huynh</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                <FormTextField {...textFieldProps("parentName")} label="Tên phụ huynh" />
                <FormTextField
                  {...textFieldProps("parentPhone")}
                  label="SĐT phụ huynh"
                  type="tel"
                  inputMode="tel"
                />
                <FormTextField
                  {...textFieldProps("parentEmail")}
                  label="Email phụ huynh"
                  type="email"
                  inputMode="email"
                />
              </div>
            </section>

            {/* CSKH thuần tự là Người chăm sóc (backend) nên chỉ Trưởng phòng chọn. */}
            {variant === "saleCsHead" ? (
              <section className="space-y-3">
                <h3 className="text-sm font-semibold text-text-primary">Chăm sóc khách hàng</h3>
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1.4fr)_minmax(9rem,0.6fr)]">
                  <div className="flex flex-col gap-1 text-sm text-text-secondary">
                    <label htmlFor="cc-student-customerCareStaff">CSKH phụ trách</label>
                    <CustomerCareStaffPicker
                      inputId="cc-student-customerCareStaff"
                      value={form.customerCareStaff}
                      onChange={setCustomerCareStaff}
                      disabled={createMutation.isPending}
                    />
                  </div>
                  <FormTextField
                    {...textFieldProps("customerCareProfitPercent")}
                    label="Tỷ lệ lợi nhuận (%)"
                    inputMode="numeric"
                    placeholder={form.customerCareStaff ? "0–99" : "Chọn CSKH trước"}
                    disabled={!form.customerCareStaff}
                  />
                </div>
                <p className="text-xs text-text-muted">
                  Bỏ trống nếu chưa phân công. Chọn CSKH sẽ điền sẵn % mặc định của người đó.
                </p>
              </section>
            ) : null}
          </ResponsiveDialogBody>
          <ResponsiveActionFooter>
            <button
              type="button"
              onClick={() => void requestClose()}
              disabled={createMutation.isPending}
              className="min-h-11 rounded-xl border border-border-default px-4 py-2 text-sm text-text-secondary hover:bg-bg-secondary/40 disabled:opacity-50"
            >
              Huỷ
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="min-h-11 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-text-inverse hover:bg-primary/90 disabled:opacity-50"
            >
              {createMutation.isPending ? "Đang tạo…" : "Tạo học sinh"}
            </button>
          </ResponsiveActionFooter>
        </form>
      </ResponsiveDialog>
      {dialog}
    </>
  );
}
