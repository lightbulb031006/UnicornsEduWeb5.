import { describe, expect, it } from "vitest";
import { questionFormToPayload } from "@/components/admin/question/question-form-payload";
import { emptyQuestionFormValue } from "@/components/admin/question/QuestionFormFields";
import { QuestionTypeDto } from "@/dtos/question.dto";

const essay = (essayMaxChars: string) => ({
  ...emptyQuestionFormValue,
  moduleId: "m1",
  difficultyLevelId: "d1",
  type: QuestionTypeDto.essay,
  content: "<p>自己紹介を書いてください。</p>",
  essayMaxChars,
});

describe("questionFormToPayload — giới hạn ký tự tự luận", () => {
  it("JP: gửi giới hạn và xoá kiểu ô cũ", () => {
    const result = questionFormToPayload(essay(" 200 "), { essayMaxChars: true });
    expect(result).toMatchObject({
      payload: { essayMaxChars: 200, essayInputSize: null },
    });
  });

  it("JP: để trống = không giới hạn (null, để sửa câu xoá được giới hạn)", () => {
    const result = questionFormToPayload(essay(""), { essayMaxChars: true });
    expect(result).toMatchObject({ payload: { essayMaxChars: null } });
  });

  it.each(["0", "5001", "1.5", "abc"])("JP: từ chối %s", (raw) => {
    expect(questionFormToPayload(essay(raw), { essayMaxChars: true })).toEqual({
      error: "Giới hạn ký tự phải là số nguyên 1–5000, hoặc để trống",
    });
  });

  it("hồ sơ khác: không gửi trường giới hạn", () => {
    const result = questionFormToPayload(essay("200"));
    expect("payload" in result && "essayMaxChars" in result.payload).toBe(false);
  });
});

const cloze = (patch: Partial<typeof emptyQuestionFormValue>) => ({
  ...emptyQuestionFormValue,
  moduleId: "m1",
  difficultyLevelId: "d1",
  type: QuestionTypeDto.fill_blank,
  content: "<p>才能が[[___]]人は[[___]]。</p>",
  ...patch,
});

describe("questionFormToPayload — điền ô trống dạng trắc nghiệm", () => {
  it("bỏ phương án trống, đáp án là chữ phương án được tick", () => {
    const result = questionFormToPayload(
      cloze({
        blankMode: "choice",
        blankChoices: [
          { options: ["ある", " ない ", "", "いる"], correct: 0 },
          { options: ["目立つ", "立つ"], correct: 1 },
        ],
      }),
    );
    expect(result).toMatchObject({
      payload: {
        blankChoices: [
          ["ある", "ない", "いる"],
          ["目立つ", "立つ"],
        ],
        blankAnswerKey: [["ある"], ["立つ"]],
      },
    });
  });

  it("báo ô chưa tick đáp án / thiếu phương án / trùng", () => {
    const ok = { options: ["a", "b"], correct: 0 };
    expect(
      questionFormToPayload(
        cloze({
          blankMode: "choice",
          blankChoices: [ok, { options: ["a", "b"], correct: null }],
        }),
      ),
    ).toEqual({ error: "Ô 2: tick chọn phương án đúng" });
    expect(
      questionFormToPayload(
        cloze({
          blankMode: "choice",
          blankChoices: [{ options: ["a", ""], correct: 0 }, ok],
        }),
      ),
    ).toEqual({ error: "Ô 1 cần 2–6 phương án" });
    expect(
      questionFormToPayload(
        cloze({
          blankMode: "choice",
          blankChoices: [{ options: ["a", "a "], correct: 0 }, ok],
        }),
      ),
    ).toEqual({ error: "Ô 1 có phương án trùng nhau" });
  });

  it("tự gõ: gửi blankChoices null để bỏ trắc nghiệm khi sửa câu", () => {
    const result = questionFormToPayload(
      cloze({ blankMode: "text", blankAnswerKey: [["ある"], ["目立つ"]] }),
    );
    expect(result).toMatchObject({ payload: { blankChoices: null } });
  });
});

describe("questionFormToPayload — giải thích từng ô", () => {
  it("gửi giải thích theo số ô, bỏ khoảng trắng, ô thiếu thành chuỗi rỗng", () => {
    const result = questionFormToPayload(
      cloze({
        blankAnswerKey: [["ある"], ["目立つ"]],
        blankExplanations: ["  「ある」: vật vô tri  "],
      }),
    );
    expect(result).toMatchObject({
      payload: { blankExplanations: ["「ある」: vật vô tri", ""] },
    });
  });

  it("rich text: ô chỉ còn <p></p> của trình soạn coi là trống, HTML giữ nguyên", () => {
    expect(
      questionFormToPayload(
        cloze({
          blankAnswerKey: [["a"], ["b"]],
          blankExplanations: ["<p><strong>vì a</strong></p>", "<p></p>"],
        }),
      ),
    ).toMatchObject({
      payload: { blankExplanations: ["<p><strong>vì a</strong></p>", ""] },
    });
    expect(
      questionFormToPayload(
        cloze({
          blankAnswerKey: [["a"], ["b"]],
          blankExplanations: ["<p></p>", "<p> </p>"],
        }),
      ),
    ).toMatchObject({ payload: { blankExplanations: null } });
  });

  it("mọi ô trống → null (xoá giải thích khi sửa); cả chế độ trắc nghiệm", () => {
    expect(
      questionFormToPayload(
        cloze({ blankAnswerKey: [["a"], ["b"]], blankExplanations: [" ", ""] }),
      ),
    ).toMatchObject({ payload: { blankExplanations: null } });
    expect(
      questionFormToPayload(
        cloze({
          blankMode: "choice",
          blankChoices: [
            { options: ["a", "b"], correct: 0 },
            { options: ["c", "d"], correct: 1 },
          ],
          blankExplanations: ["", "vì d"],
        }),
      ),
    ).toMatchObject({ payload: { blankExplanations: ["", "vì d"] } });
  });
});
