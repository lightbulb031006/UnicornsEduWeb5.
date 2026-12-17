import { describe, expect, it } from "vitest";
import {
  EMPTY_CUSTOMER_CARE_STUDENT_FORM,
  buildCustomerCareStudentPayload,
  validateCustomerCareStudentForm,
  type CustomerCareStudentFormState,
} from "./customer-care-student-form";

const filledForm: CustomerCareStudentFormState = {
  ...EMPTY_CUSTOMER_CARE_STUDENT_FORM,
  lastName: " Nguyễn ",
  firstName: " An ",
  email: " an@example.com ",
  phone: " 0900000000 ",
  accountHandle: " an-nguyen ",
  password: "secret1",
  confirmPassword: "secret1",
  birthYear: "2012",
  school: "  ",
  parentName: " Phụ huynh ",
};

describe("validateCustomerCareStudentForm", () => {
  it("requires name, contact and login fields", () => {
    expect(
      Object.keys(validateCustomerCareStudentForm(EMPTY_CUSTOMER_CARE_STUDENT_FORM, 2026)),
    ).toEqual(["lastName", "firstName", "email", "phone", "accountHandle", "password"]);
  });

  it("rejects mismatched password and out-of-range birth year", () => {
    expect(
      validateCustomerCareStudentForm(
        { ...filledForm, confirmPassword: "other", birthYear: "2030" },
        2026,
      ),
    ).toEqual({
      confirmPassword: "Mật khẩu xác nhận không khớp.",
      birthYear: "Năm sinh không hợp lệ.",
    });
  });

  it("accepts a filled form", () => {
    expect(validateCustomerCareStudentForm(filledForm, 2026)).toEqual({});
  });
});

describe("buildCustomerCareStudentPayload", () => {
  it("trims fields, drops blanks and never assigns classes", () => {
    expect(buildCustomerCareStudentPayload(filledForm)).toEqual({
      email: "an@example.com",
      phone: "0900000000",
      password: "secret1",
      accountHandle: "an-nguyen",
      last_name: "Nguyễn",
      first_name: "An",
      birth_year: 2012,
      gender: "male",
      school: undefined,
      province: undefined,
      parent_name: "Phụ huynh",
      parent_phone: undefined,
      goal: undefined,
      status: "active",
      class_ids: [],
      emailVerified: false,
    });
  });
});

describe("email phụ huynh + Người chăm sóc khi tạo", () => {
  const care = {
    id: "UNISTAFF-care000001",
    fullName: "Chị CSKH",
    status: "active" as const,
    roles: ["customer_care"],
    defaultProfitPercent: 0.1,
  };

  it("báo lỗi email phụ huynh sai, % khi chưa chọn CSKH, % không phải số nguyên 0–99", () => {
    expect(
      validateCustomerCareStudentForm(
        { ...filledForm, parentEmail: "ph@", customerCareProfitPercent: "20" },
        2026,
      ),
    ).toEqual({
      parentEmail: "Email phụ huynh không hợp lệ.",
      customerCareProfitPercent: "Hãy chọn nhân sự CSKH trước khi nhập tỷ lệ lợi nhuận.",
    });
    for (const raw of ["100", "2.5", "-1"]) {
      expect(
        validateCustomerCareStudentForm(
          { ...filledForm, customerCareStaff: care, customerCareProfitPercent: raw },
          2026,
        ).customerCareProfitPercent,
      ).toBe("Tỷ lệ lợi nhuận CSKH phải là số nguyên từ 0 đến 99.");
    }
  });

  it("gửi email phụ huynh, CSKH và % dạng phân số", () => {
    expect(
      buildCustomerCareStudentPayload({
        ...filledForm,
        parentEmail: " ph@example.com ",
        customerCareStaff: care,
        customerCareProfitPercent: " 20 ",
      }),
    ).toMatchObject({
      parent_email: "ph@example.com",
      customer_care_staff_id: care.id,
      customer_care_profit_percent: 0.2,
    });
  });

  it("chọn CSKH bỏ trống % → không gửi % (backend dùng % mặc định); không chọn CSKH → không gửi gì", () => {
    const withCare = buildCustomerCareStudentPayload({ ...filledForm, customerCareStaff: care });
    expect(withCare.customer_care_staff_id).toBe(care.id);
    expect("customer_care_profit_percent" in withCare).toBe(false);
    const noCare = buildCustomerCareStudentPayload(filledForm);
    expect("customer_care_staff_id" in noCare).toBe(false);
    expect("customer_care_profit_percent" in noCare).toBe(false);
  });
});

describe("giai đoạn học (instance IT, quy trình 07/12)", () => {
  it("mặc định Học sinh test, chỉ gửi khi instance IT", () => {
    expect(EMPTY_CUSTOMER_CARE_STUDENT_FORM.learningStage).toBe("test");
    expect(buildCustomerCareStudentPayload(filledForm)).not.toHaveProperty("learningStage");
    expect(
      buildCustomerCareStudentPayload(
        { ...filledForm, learningStage: "trial" },
        { includeLearningStage: true },
      ),
    ).toMatchObject({ learningStage: "trial" });
  });
});
