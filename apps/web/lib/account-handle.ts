/**
 * Luật tên đăng nhập mới (16/11) — khớp `normalizeAccountHandle` ở API
 * (`apps/api/src/user/account-handle.ts`): 3–50 ký tự sau trim, không khoảng
 * trắng, không `@` (đăng nhập tra handle HOẶC email bằng cùng một chuỗi).
 * Kiểm trùng chỉ backend làm được.
 */
export const ACCOUNT_HANDLE_MIN_LENGTH = 3;
export const ACCOUNT_HANDLE_MAX_LENGTH = 50;

const ACCOUNT_HANDLE_PATTERN = /^[^\s@]+$/u;

export type AccountHandleValidation =
  | { ok: true; value: string }
  | { ok: false; message: string };

export function validateAccountHandle(raw: string): AccountHandleValidation {
  const value = raw.trim();
  if (
    value.length < ACCOUNT_HANDLE_MIN_LENGTH ||
    value.length > ACCOUNT_HANDLE_MAX_LENGTH
  ) {
    return {
      ok: false,
      message: `Tên đăng nhập phải dài ${ACCOUNT_HANDLE_MIN_LENGTH}–${ACCOUNT_HANDLE_MAX_LENGTH} ký tự.`,
    };
  }
  if (!ACCOUNT_HANDLE_PATTERN.test(value)) {
    return {
      ok: false,
      message: "Tên đăng nhập không được chứa khoảng trắng hoặc ký tự @.",
    };
  }
  return { ok: true, value };
}

/** Bỏ dấu tiếng Việt (kể cả đ/Đ), chỉ giữ chữ + số ASCII. */
function toAsciiWord(word: string): string {
  return word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^A-Za-z0-9]/g, "");
}

function asciiWords(text: string): string[] {
  return text.split(/\s+/).map(toAsciiWord).filter(Boolean);
}

/**
 * Tên đăng nhập mặc định khi tạo học sinh (14/12): Tên + viết tắt họ/đệm +
 * viết tắt tỉnh + năm sinh. VD «Vũ Minh Phương», «Vũng Tàu», 2006 →
 * `PhuongVMVT2006`. Thiếu tên, tỉnh hoặc năm sinh (4 chữ số) → `""` (chưa
 * gợi ý). Chỉ là gợi ý — người tạo sửa được; trùng do backend báo.
 */
export function suggestStudentAccountHandle(input: {
  lastName: string;
  firstName: string;
  province: string;
  birthYear: string;
}): string {
  const nameWords = asciiWords(`${input.lastName} ${input.firstName}`);
  const provinceWords = asciiWords(input.province);
  const birthYear = input.birthYear.trim();
  if (nameWords.length === 0 || provinceWords.length === 0 || !/^\d{4}$/.test(birthYear)) {
    return "";
  }
  const given = nameWords[nameWords.length - 1];
  const initials = (words: string[]) => words.map((w) => w[0].toUpperCase()).join("");
  const handle =
    given[0].toUpperCase() +
    given.slice(1).toLowerCase() +
    initials(nameWords.slice(0, -1)) +
    initials(provinceWords) +
    birthYear;
  return handle.slice(0, ACCOUNT_HANDLE_MAX_LENGTH);
}
