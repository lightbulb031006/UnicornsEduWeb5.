import type { AudioRef } from "./audio-asset.dto";
export enum QuestionTypeDto {
  single_choice = "single_choice",
  essay = "essay",
  /** Nhóm câu Đúng/Sai: 4 nhận định a–d nằm trong `options`, đáp án ở `tfAnswerKey` (chỉ hồ sơ IT). */
  true_false_group = "true_false_group",
  /** Câu Đúng/Sai (chỉ hồ sơ JP): một nhận định ở `content`, đáp án `tfAnswerKey: [boolean]`. */
  true_false = "true_false",
  /**
   * Câu điền vào ô trống (chỉ hồ sơ JP): ô `[[___]]` trong `content`, đáp án hợp lệ
   * từng ô ở `blankAnswerKey`.
   */
  fill_blank = "fill_blank",
  /**
   * Câu sắp xếp (chỉ hồ sơ JP): thẻ nằm ở `options` theo đúng thứ tự; học sinh
   * nhận thẻ đã xáo.
   */
  ordering = "ordering",
}

/** Số thẻ của câu sắp xếp (khớp API). */
export const ORDERING_MIN_CARDS = 2;
export const ORDERING_MAX_CARDS = 12;

/** Dấu ô trống trong đề câu điền vào ô trống. Thứ tự xuất hiện = số ô. */
export const BLANK_MARKER = "[[___]]";
export const MAX_BLANKS = 10;
export const MAX_ANSWERS_PER_BLANK = 10;
export const BLANK_ANSWER_MAX_LENGTH = 200;
/** Ô trắc nghiệm (đọc hiểu đục lỗ): 2–6 phương án mỗi ô; mặc định 4 như JLPT. */
export const MIN_CHOICES_PER_BLANK = 2;
export const MAX_CHOICES_PER_BLANK = 6;
export const DEFAULT_CHOICES_PER_BLANK = 4;

export function countBlanks(content: string): number {
  return content.split(BLANK_MARKER).length - 1;
}

/** Kiểu nhãn Câu Đúng/Sai (JP), chọn theo từng câu. null = ○/×. */
/** Giá trị chuỗi của `QuestionTypeDto` — dùng cho DTO nhận `type` dạng chuỗi từ API. */
export type QuestionTypeValue = `${QuestionTypeDto}`;

export type TrueFalseLabelStyleDto = "maru_batsu" | "dung_sai" | "true_false";

export const DEFAULT_TRUE_FALSE_LABEL_STYLE: TrueFalseLabelStyleDto = "maru_batsu";

/** Nhãn hai lựa chọn [Đúng, Sai] theo kiểu nhãn. */
export const TRUE_FALSE_CHOICE_LABELS: Record<
  TrueFalseLabelStyleDto,
  readonly [string, string]
> = {
  maru_batsu: ["○", "×"],
  dung_sai: ["Đúng", "Sai"],
  true_false: ["True", "False"],
};

export function trueFalseChoiceLabels(
  style: TrueFalseLabelStyleDto | null | undefined,
): readonly [string, string] {
  return TRUE_FALSE_CHOICE_LABELS[style ?? DEFAULT_TRUE_FALSE_LABEL_STYLE];
}

/** Kỹ năng câu hỏi (chỉ hồ sơ JP), thứ tự hiển thị cố định. */
export enum QuestionSkillDto {
  kanji = "kanji",
  vocabulary = "vocabulary",
  grammar = "grammar",
  reading = "reading",
  listening = "listening",
  conversation = "conversation",
  writing = "writing",
}

export const QUESTION_SKILL_LABELS: Record<QuestionSkillDto, string> = {
  [QuestionSkillDto.kanji]: "Kanji",
  [QuestionSkillDto.vocabulary]: "Từ vựng",
  [QuestionSkillDto.grammar]: "Ngữ pháp",
  [QuestionSkillDto.reading]: "Đọc hiểu",
  [QuestionSkillDto.listening]: "Nghe hiểu",
  [QuestionSkillDto.conversation]: "Hội thoại",
  [QuestionSkillDto.writing]: "Viết câu",
};

/** Kiểu ô nhập câu tự luận (JP, cũ — form mới dùng `essayMaxChars`). null = ô dài. */
export type EssayInputSizeDto = "short" | "long";

/** Lựa chọn dropdown kiểu nhãn Câu Đúng/Sai, vd "○ / ×". */
export const TF_LABEL_STYLE_OPTIONS = (
  Object.keys(TRUE_FALSE_CHOICE_LABELS) as TrueFalseLabelStyleDto[]
).map((style) => ({
  value: style,
  label: TRUE_FALSE_CHOICE_LABELS[style].join(" / "),
}));

/** Nhãn nhận định của câu Đúng/Sai. */
export const TRUE_FALSE_STATEMENT_LABELS = ["a", "b", "c", "d"] as const;

export interface Question {
  id: string;
  courseId: string;
  moduleId: string;
  difficultyLevelId: string;
  type: QuestionTypeDto;
  content: string;
  options: string[] | null;
  correctIndex: number | null;
  /** Đáp án 4 nhận định của câu Đúng/Sai (true = Đúng). Rỗng với loại khác. */
  tfAnswerKey: boolean[];
  explanation: string | null;
  answerGuide: string | null;
  /** Kỹ năng (JP); rỗng với hồ sơ khác hoặc câu JP cũ. */
  skills: QuestionSkillDto[];
  /** Kiểu ô tự luận (JP); null = ô dài. */
  essayInputSize: EssayInputSizeDto | null;
  /** Giới hạn ký tự câu trả lời tự luận (JP); null = không giới hạn. */
  essayMaxChars: number | null;
  /** Kiểu nhãn Câu Đúng/Sai (JP); null = ○/×. */
  tfLabelStyle: TrueFalseLabelStyleDto | null;
  /** Đáp án hợp lệ từng ô (câu điền vào ô trống); null với loại khác. */
  blankAnswerKey: string[][] | null;
  /**
   * Câu điền vào ô trống dạng trắc nghiệm: phương án từng ô (null = học sinh
   * tự gõ). Khi có, `blankAnswerKey[i]` = [phương án đúng của ô i].
   */
  blankChoices?: string[][] | null;
  /** Câu điền vào ô trống: giải thích riêng từng ô (`""` = ô không có); null = không có. */
  blankExplanations?: string[] | null;
  /** Tư liệu dùng chung (JP); null = câu đứng riêng. */
  sharedMaterialId: string | null;
  /** Audio nhúng (JP); null = không có. */
  audioId?: string | null;
  audio?: AudioRef | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * Dữ liệu tối thiểu để đổ vào form soạn câu hỏi. Rộng hơn `Question` để nhận
 * được cả câu hỏi lấy từ `QuestionLink` (không kèm `createdAt`/`updatedAt`).
 */
export type QuestionFormInitial = Pick<
  Question,
  | "id"
  | "courseId"
  | "moduleId"
  | "difficultyLevelId"
  | "type"
  | "content"
  | "options"
  | "correctIndex"
  | "tfAnswerKey"
  | "explanation"
  | "answerGuide"
> &
  Partial<
    Pick<
      Question,
      | "skills"
      | "essayInputSize"
      | "essayMaxChars"
      | "tfLabelStyle"
      | "blankAnswerKey"
      | "blankChoices"
      | "blankExplanations"
      | "sharedMaterialId"
      | "audio"
    >
  >;

export interface CreateQuestionInput {
  courseId: string;
  moduleId: string;
  difficultyLevelId: string;
  type: QuestionTypeDto;
  content: string;
  options?: string[];
  correctIndex?: number;
  tfAnswerKey?: boolean[];
  explanation?: string;
  answerGuide?: string;
  skills?: QuestionSkillDto[];
  essayInputSize?: EssayInputSizeDto | null;
  essayMaxChars?: number | null;
  tfLabelStyle?: TrueFalseLabelStyleDto | null;
  blankAnswerKey?: string[][];
  /** Câu điền ô trống dạng trắc nghiệm; null = tự gõ (sửa câu: bỏ trắc nghiệm). */
  blankChoices?: string[][] | null;
  /** Giải thích riêng từng ô; null = không có (sửa câu: bỏ hết). */
  blankExplanations?: string[] | null;
}

export type UpdateQuestionInput = Partial<
  Omit<CreateQuestionInput, "courseId" | "moduleId" | "difficultyLevelId" | "type">
>;

export interface QuestionFilter {
  courseId?: string;
  moduleId?: string;
  difficultyLevelId?: string;
  type?: QuestionTypeDto;
  skill?: QuestionSkillDto;
  search?: string;
  /** Câu trong bộ này — xếp theo thứ tự bộ. */
  sharedMaterialId?: string;
  /** "true" = chỉ câu lẻ (ngân hàng JP hiện bộ dạng thẻ riêng). */
  standalone?: "true";
}

// --- AI Import types -------------------------------------------------------

/** Wizard steps in `AiImportModal`. */
export enum AiImportStep {
  prompt = "prompt",
  paste = "paste",
  review = "review",
}

/** Raw item from AI-generated JSON (difficulty is a name, not UUID) */
export interface AiQuestionItem {
  type: QuestionTypeDto;
  content: string;
  options?: string[];
  correctIndex?: number;
  tfAnswerKey?: boolean[];
  explanation?: string;
  answerGuide?: string;
  /** Câu điền vào ô trống: đáp án hợp lệ từng ô `[[___]]`. */
  blankAnswerKey?: string[][];
  /** Câu tự luận (JP, cũ): ô một dòng / nhiều dòng. */
  essayInputSize?: EssayInputSizeDto;
  /** Câu tự luận (JP): giới hạn số ký tự câu trả lời. */
  essayMaxChars?: number;
  /** Câu Đúng/Sai (JP): kiểu nhãn. */
  tfLabelStyle?: TrueFalseLabelStyleDto;
  difficulty: string;
}

/** Validated item with resolved difficultyLevelId */
export interface ValidatedAiQuestion extends Omit<AiQuestionItem, "difficulty"> {
  difficultyLevelId: string;
  difficultyName: string;
  _valid: boolean;
  _errors: string[];
}

/** Payload sent to backend bulk create */
export interface BulkCreateQuestionInput {
  courseId: string;
  moduleId: string;
  questions: Array<{
    type: QuestionTypeDto;
    content: string;
    options?: string[];
    correctIndex?: number;
    tfAnswerKey?: boolean[];
    explanation?: string;
    answerGuide?: string;
    blankAnswerKey?: string[][];
    essayInputSize?: EssayInputSizeDto;
    essayMaxChars?: number;
    tfLabelStyle?: TrueFalseLabelStyleDto;
    difficultyLevelId: string;
    skills?: QuestionSkillDto[];
  }>;
}

export interface BulkCreateResponse {
  count: number;
  questions: Question[];
}

export const QUESTION_TYPE_LABELS: Record<QuestionTypeDto, string> = {
  [QuestionTypeDto.single_choice]: "Trắc nghiệm",
  [QuestionTypeDto.true_false_group]: "Đúng/Sai",
  [QuestionTypeDto.true_false]: "Đúng/Sai",
  [QuestionTypeDto.essay]: "Tự luận",
  [QuestionTypeDto.fill_blank]: "Điền vào ô trống",
  [QuestionTypeDto.ordering]: "Sắp xếp",
};

export function questionTypeLabel(type: QuestionTypeDto | string): string {
  return QUESTION_TYPE_LABELS[type as QuestionTypeDto] ?? type;
}
