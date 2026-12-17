import type { CustomerCareStaffOption } from "@/dtos/staff.dto";
import type { StudentLearningStage } from "@/dtos/student.dto";
import type { CreateStudentUserPayload, StudentGender } from "@/dtos/user.dto";

/** Form CSKH tạo học sinh kèm tài khoản: mỗi trường một ô, không xếp lớp. */
export type CustomerCareStudentFormState = {
  lastName: string;
  firstName: string;
  email: string;
  phone: string;
  accountHandle: string;
  password: string;
  confirmPassword: string;
  birthYear: string;
  gender: StudentGender;
  school: string;
  province: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  /** Người chăm sóc chọn sẵn (chỉ Trưởng phòng Sale & CSKH / admin). */
  customerCareStaff: CustomerCareStaffOption | null;
  /** % CSKH dạng số nguyên 0–99 như ô nhập; trống = % mặc định của CSKH. */
  customerCareProfitPercent: string;
  goal: string;
  emailVerified: boolean;
  /** Instance IT: giai đoạn học lúc tạo (quy trình 07/12 — mặc định Học sinh test). */
  learningStage: StudentLearningStage;
};

export type CustomerCareStudentTextField = Exclude<
  keyof CustomerCareStudentFormState,
  "gender" | "emailVerified" | "customerCareStaff" | "learningStage"
>;

/** id DOM của ô nhập, dùng chung cho label và focus ô lỗi đầu tiên. */
export const customerCareStudentFieldId = (field: CustomerCareStudentTextField) =>
  `cc-student-${field}`;

export const CUSTOMER_CARE_STUDENT_FIELD_ORDER = [
  "lastName",
  "firstName",
  "email",
  "phone",
  "accountHandle",
  "password",
  "confirmPassword",
  "birthYear",
  "parentEmail",
  "customerCareProfitPercent",
] as const satisfies readonly CustomerCareStudentTextField[];

export type CustomerCareStudentFormErrors = Partial<
  Record<CustomerCareStudentTextField, string>
>;

export const EMPTY_CUSTOMER_CARE_STUDENT_FORM: CustomerCareStudentFormState = {
  lastName: "",
  firstName: "",
  email: "",
  phone: "",
  accountHandle: "",
  password: "",
  confirmPassword: "",
  birthYear: "",
  gender: "male",
  school: "",
  province: "",
  parentName: "",
  parentPhone: "",
  parentEmail: "",
  customerCareStaff: null,
  customerCareProfitPercent: "",
  goal: "",
  emailVerified: false,
  learningStage: "test",
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateCustomerCareStudentForm(
  form: CustomerCareStudentFormState,
  currentYear = new Date().getFullYear(),
): CustomerCareStudentFormErrors {
  const errors: CustomerCareStudentFormErrors = {};
  const email = form.email.trim();
  const birthYear = form.birthYear.trim();
  const parentEmail = form.parentEmail.trim();
  const profitPercent = form.customerCareProfitPercent.trim();

  if (!form.lastName.trim()) errors.lastName = "Vui lòng nhập họ.";
  if (!form.firstName.trim()) errors.firstName = "Vui lòng nhập tên.";
  if (!email) {
    errors.email = "Vui lòng nhập email.";
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = "Email không hợp lệ.";
  }
  if (!form.phone.trim()) errors.phone = "Vui lòng nhập số điện thoại.";
  if (!form.accountHandle.trim()) errors.accountHandle = "Vui lòng nhập tên đăng nhập.";
  if (!form.password) {
    errors.password = "Vui lòng nhập mật khẩu.";
  } else if (form.password.length < 6) {
    errors.password = "Mật khẩu cần ít nhất 6 ký tự.";
  }
  if (form.password && form.password !== form.confirmPassword) {
    errors.confirmPassword = "Mật khẩu xác nhận không khớp.";
  }
  if (birthYear) {
    const value = Number(birthYear);
    if (!Number.isInteger(value) || value < 1900 || value > currentYear) {
      errors.birthYear = "Năm sinh không hợp lệ.";
    }
  }
  if (parentEmail && !EMAIL_PATTERN.test(parentEmail)) {
    errors.parentEmail = "Email phụ huynh không hợp lệ.";
  }
  if (profitPercent) {
    if (!form.customerCareStaff) {
      errors.customerCareProfitPercent =
        "Hãy chọn nhân sự CSKH trước khi nhập tỷ lệ lợi nhuận.";
    } else if (!/^\d{1,2}$/.test(profitPercent)) {
      errors.customerCareProfitPercent =
        "Tỷ lệ lợi nhuận CSKH phải là số nguyên từ 0 đến 99.";
    }
  }

  return errors;
}

const optionalText = (value: string) => value.trim() || undefined;

/**
 * `includeLearningStage`: chỉ instance IT gửi giai đoạn học (quyền UNIOJ);
 * instance khác bỏ trống → backend để mặc định Học chính thức.
 */
export function buildCustomerCareStudentPayload(
  form: CustomerCareStudentFormState,
  { includeLearningStage = false }: { includeLearningStage?: boolean } = {},
): CreateStudentUserPayload {
  const birthYear = form.birthYear.trim();
  const profitPercent = form.customerCareProfitPercent.trim();
  return {
    email: form.email.trim(),
    phone: form.phone.trim(),
    password: form.password,
    accountHandle: form.accountHandle.trim(),
    last_name: form.lastName.trim(),
    first_name: form.firstName.trim(),
    birth_year: birthYear ? Number(birthYear) : undefined,
    gender: form.gender,
    school: optionalText(form.school),
    province: optionalText(form.province),
    parent_name: optionalText(form.parentName),
    parent_phone: optionalText(form.parentPhone),
    parent_email: optionalText(form.parentEmail),
    // Không chọn CSKH thì không gửi gì: CSKH thuần tự là Người chăm sóc (backend).
    ...(form.customerCareStaff
      ? {
          customer_care_staff_id: form.customerCareStaff.id,
          ...(profitPercent
            ? { customer_care_profit_percent: Number(profitPercent) / 100 }
            : {}),
        }
      : {}),
    goal: optionalText(form.goal),
    status: "active",
    ...(includeLearningStage ? { learningStage: form.learningStage } : {}),
    // CSKH không xếp lớp; admin/trợ lí xếp lớp sau.
    class_ids: [],
    emailVerified: form.emailVerified,
  };
}
