import { lmsProfileConfig } from '../lms-profile/lms-profile';
import { questionShapeError, questionSkillsError } from './question-rules';

const IT = lmsProfileConfig('it');
const JP = lmsProfileConfig('jp');
const opts = (n: number) => Array.from({ length: n }, (_, i) => `p${i}`);

describe('questionShapeError', () => {
  it('IT từ chối tự luận, JP nhận', () => {
    expect(questionShapeError({ type: 'essay' }, IT)).toBe(
      'Hồ sơ Tin học không có câu tự luận.',
    );
    expect(questionShapeError({ type: 'essay', options: [] }, JP)).toBeNull();
  });
  it('JP từ chối Đúng/Sai', () => {
    expect(
      questionShapeError(
        {
          type: 'true_false_group',
          options: opts(4),
          tfAnswerKey: [true, true, true, true],
        },
        JP,
      ),
    ).toMatch('không hỗ trợ câu Đúng/Sai');
  });
  it.each([2, 4, 6])('trắc nghiệm %i phương án hợp lệ', (n) => {
    expect(
      questionShapeError(
        { type: 'single_choice', options: opts(n), correctIndex: 0 },
        IT,
      ),
    ).toBeNull();
  });
  it.each([1, 7])('trắc nghiệm %i phương án bị từ chối', (n) => {
    expect(
      questionShapeError(
        { type: 'single_choice', options: opts(n), correctIndex: 0 },
        IT,
      ),
    ).toBe('Câu trắc nghiệm phải có 2–6 phương án.');
  });
  it('trắc nghiệm thiếu / sai đáp án', () => {
    expect(
      questionShapeError({ type: 'single_choice', options: opts(4) }, IT),
    ).toBe('Câu trắc nghiệm phải có đáp án đúng.');
    expect(
      questionShapeError(
        { type: 'single_choice', options: opts(4), correctIndex: 4 },
        IT,
      ),
    ).toBe('Đáp án đúng nằm ngoài danh sách phương án.');
  });
  it('Đúng/Sai cần đúng 4 nhận định + 4 đáp án, không correctIndex', () => {
    const key = [true, false, true, false];
    expect(
      questionShapeError(
        { type: 'true_false_group', options: opts(4), tfAnswerKey: key },
        IT,
      ),
    ).toBeNull();
    expect(
      questionShapeError(
        { type: 'true_false_group', options: opts(3), tfAnswerKey: key },
        IT,
      ),
    ).toMatch('đúng 4 nhận định');
    expect(
      questionShapeError(
        { type: 'true_false_group', options: opts(4), tfAnswerKey: [true] },
        IT,
      ),
    ).toMatch('đủ 4 nhận định');
    expect(
      questionShapeError(
        {
          type: 'true_false_group',
          options: opts(4),
          tfAnswerKey: key,
          correctIndex: 0,
        },
        IT,
      ),
    ).toMatch('correctIndex');
  });
});

describe('Câu Đúng/Sai một nhận định (true_false)', () => {
  const ENG = lmsProfileConfig('eng');
  const ok = { type: 'true_false', options: null, tfAnswerKey: [false] };
  it('JP nhận, kèm kiểu nhãn tuỳ chọn', () => {
    expect(questionShapeError(ok, JP)).toBeNull();
    expect(
      questionShapeError({ ...ok, tfLabelStyle: 'dung_sai' }, JP),
    ).toBeNull();
  });
  it('IT và ENG từ chối', () => {
    expect(questionShapeError(ok, IT)).toMatch(
      'Hồ sơ IT không hỗ trợ câu Đúng/Sai',
    );
    expect(questionShapeError(ok, ENG)).toMatch(
      'Hồ sơ ENG không hỗ trợ câu Đúng/Sai',
    );
  });
  it('phải có đúng một đáp án, không có phương án', () => {
    expect(questionShapeError({ ...ok, tfAnswerKey: [] }, JP)).toBe(
      'Câu Đúng/Sai phải có đáp án Đúng hoặc Sai.',
    );
    expect(questionShapeError({ ...ok, tfAnswerKey: [true, false] }, JP)).toBe(
      'Câu Đúng/Sai phải có đáp án Đúng hoặc Sai.',
    );
    expect(questionShapeError({ ...ok, options: ['x'] }, JP)).toBe(
      'Câu Đúng/Sai không có phương án.',
    );
    expect(questionShapeError({ ...ok, correctIndex: 0 }, JP)).toBe(
      'Câu Đúng/Sai không dùng correctIndex.',
    );
  });
  it('chỉ Câu Đúng/Sai có kiểu nhãn', () => {
    expect(
      questionShapeError({ type: 'essay', tfLabelStyle: 'maru_batsu' }, JP),
    ).toBe('Chỉ Câu Đúng/Sai có kiểu nhãn.');
  });
});

describe('Câu điền vào ô trống (fill_blank)', () => {
  const ENG = lmsProfileConfig('eng');
  const ok = {
    type: 'fill_blank',
    content: '<p>私は [[___]] から [[___]] まで勉強します。</p>',
    blankAnswerKey: [['九時', '9時'], ['五時']],
  };
  it('JP nhận câu 1 ô và nhiều ô', () => {
    expect(questionShapeError(ok, JP)).toBeNull();
    expect(
      questionShapeError(
        { ...ok, content: '[[___]]です。', blankAnswerKey: [['学校']] },
        JP,
      ),
    ).toBeNull();
  });
  it('IT và ENG từ chối', () => {
    expect(questionShapeError(ok, IT)).toMatch(
      'Hồ sơ IT không hỗ trợ câu điền vào ô trống',
    );
    expect(questionShapeError(ok, ENG)).toMatch(
      'Hồ sơ ENG không hỗ trợ câu điền vào ô trống',
    );
  });
  it('đề phải có ít nhất một ô trống', () => {
    expect(
      questionShapeError(
        { ...ok, content: 'không có ô', blankAnswerKey: [] },
        JP,
      ),
    ).toBe('Câu điền vào ô trống phải có ít nhất một ô [[___]] trong đề.');
  });
  it('số ô trong đề phải khớp số danh sách đáp án', () => {
    expect(questionShapeError({ ...ok, blankAnswerKey: [['九時']] }, JP)).toBe(
      'Đề có 2 ô trống nhưng có đáp án cho 1 ô.',
    );
  });
  it('mỗi ô có ít nhất một đáp án hợp lệ không rỗng', () => {
    expect(
      questionShapeError({ ...ok, blankAnswerKey: [['九時'], ['\u3000']] }, JP),
    ).toBe('Ô 2 phải có ít nhất một đáp án hợp lệ.');
  });
  it('không có phương án, correctIndex hay đáp án Đúng/Sai; loại khác không có đáp án ô', () => {
    expect(questionShapeError({ ...ok, options: ['a'] }, JP)).toBe(
      'Câu điền vào ô trống không có phương án.',
    );
    expect(questionShapeError({ ...ok, tfAnswerKey: [true] }, JP)).toBe(
      'Câu điền vào ô trống không có phương án.',
    );
    expect(
      questionShapeError(
        { type: 'essay', options: null, blankAnswerKey: [['x']] },
        JP,
      ),
    ).toBe('Chỉ câu điền vào ô trống có đáp án ô trống.');
  });
});

describe('Câu điền ô trống dạng trắc nghiệm (blankChoices)', () => {
  const ok = {
    type: 'fill_blank',
    content: '<p>才能が[[___]]人は[[___]]。</p>',
    blankAnswerKey: [['ある'], ['目立つ']],
    blankChoices: [
      ['ある', 'ない', 'いる', 'する'],
      ['目立つ', '立つ'],
    ],
  };
  it('nhận 2–6 phương án mỗi ô, đáp án là một phương án', () => {
    expect(questionShapeError(ok, JP)).toBeNull();
    expect(questionShapeError({ ...ok, blankChoices: null }, JP)).toBeNull();
  });
  it('số ô phương án phải khớp số ô', () => {
    expect(
      questionShapeError({ ...ok, blankChoices: [['ある', 'ない']] }, JP),
    ).toBe('Câu trắc nghiệm ô trống cần phương án cho đủ 2 ô.');
  });
  it('mỗi ô 2–6 phương án, không rỗng, không trùng', () => {
    expect(
      questionShapeError(
        { ...ok, blankChoices: [['ある'], ['目立つ', '立つ']] },
        JP,
      ),
    ).toBe('Ô 1 cần 2–6 phương án.');
    expect(
      questionShapeError(
        {
          ...ok,
          blankChoices: [
            ['ある', ' '],
            ['目立つ', '立つ'],
          ],
        },
        JP,
      ),
    ).toBe('Ô 1 có phương án để trống.');
    expect(
      questionShapeError(
        {
          ...ok,
          blankChoices: [
            ['ある', ' ある'],
            ['目立つ', '立つ'],
          ],
        },
        JP,
      ),
    ).toBe('Ô 1 có phương án trùng nhau.');
  });
  it('đáp án phải đúng một phương án của ô', () => {
    expect(
      questionShapeError({ ...ok, blankAnswerKey: [['ある'], ['x']] }, JP),
    ).toBe('Ô 2 phải chọn đúng một phương án là đáp án.');
    expect(
      questionShapeError(
        { ...ok, blankAnswerKey: [['ある', 'ない'], ['目立つ']] },
        JP,
      ),
    ).toBe('Ô 1 phải chọn đúng một phương án là đáp án.');
  });
  it('loại khác không có phương án ô', () => {
    expect(
      questionShapeError({ type: 'essay', blankChoices: [['a', 'b']] }, JP),
    ).toBe('Chỉ câu điền vào ô trống có phương án ô trống.');
  });
});

describe('kiểu ô tự luận (essayInputSize)', () => {
  const ENG = lmsProfileConfig('eng');
  it.each(['short', 'long'] as const)('JP nhận tự luận ô %s', (size) => {
    expect(
      questionShapeError({ type: 'essay', essayInputSize: size }, JP),
    ).toBeNull();
  });
  it('ENG từ chối kiểu ô', () => {
    expect(
      questionShapeError({ type: 'essay', essayInputSize: 'short' }, ENG),
    ).toBe('Hồ sơ ENG không có kiểu ô tự luận.');
    expect(questionShapeError({ type: 'essay' }, ENG)).toBeNull();
  });
  it('câu không phải tự luận không có kiểu ô', () => {
    expect(
      questionShapeError(
        {
          type: 'single_choice',
          options: opts(4),
          correctIndex: 0,
          essayInputSize: 'long',
        },
        JP,
      ),
    ).toBe('Chỉ câu tự luận có kiểu ô nhập.');
  });
});

describe('giới hạn ký tự tự luận (essayMaxChars)', () => {
  const ENG = lmsProfileConfig('eng');
  it.each([1, 200, 5000])('JP nhận giới hạn %i', (n) => {
    expect(
      questionShapeError({ type: 'essay', essayMaxChars: n }, JP),
    ).toBeNull();
  });
  it('null = không giới hạn', () => {
    expect(
      questionShapeError({ type: 'essay', essayMaxChars: null }, JP),
    ).toBeNull();
  });
  it.each([0, -3, 5001, 1.5])('JP từ chối giới hạn %s', (n) => {
    expect(questionShapeError({ type: 'essay', essayMaxChars: n }, JP)).toBe(
      'Giới hạn ký tự phải là số nguyên 1–5000.',
    );
  });
  it('ENG từ chối giới hạn ký tự', () => {
    expect(questionShapeError({ type: 'essay', essayMaxChars: 100 }, ENG)).toBe(
      'Hồ sơ ENG không có giới hạn ký tự câu tự luận.',
    );
  });
  it('câu không phải tự luận không có giới hạn ký tự', () => {
    expect(
      questionShapeError(
        { type: 'true_false', tfAnswerKey: [true], essayMaxChars: 10 },
        JP,
      ),
    ).toBe('Chỉ câu tự luận có giới hạn ký tự.');
  });
});

describe('questionSkillsError', () => {
  const ENG = lmsProfileConfig('eng');
  it('JP: tạo / sửa phải có ít nhất một kỹ năng', () => {
    expect(questionSkillsError([], JP)).toBe(
      'Câu hỏi phải chọn ít nhất một kỹ năng.',
    );
    expect(questionSkillsError(['kanji', 'grammar'], JP)).toBeNull();
  });
  it('JP: kỹ năng trùng bị từ chối', () => {
    expect(questionSkillsError(['kanji', 'kanji'], JP)).toBe(
      'Kỹ năng bị chọn trùng.',
    );
  });
  it('IT / ENG không có kỹ năng', () => {
    expect(questionSkillsError([], IT)).toBeNull();
    expect(questionSkillsError(['reading'], ENG)).toBe(
      'Hồ sơ ENG không có kỹ năng câu hỏi.',
    );
  });
});

describe('Câu sắp xếp (ordering)', () => {
  const ENG = lmsProfileConfig('eng');
  const ok = { type: 'ordering', options: ['私は', '学校へ', '行きます'] };
  it('JP nhận thẻ theo thứ tự đúng; IT/ENG từ chối', () => {
    expect(questionShapeError(ok, JP)).toBeNull();
    expect(questionShapeError(ok, IT)).toMatch(
      'Hồ sơ IT không hỗ trợ câu sắp xếp',
    );
    expect(questionShapeError(ok, ENG)).toMatch(
      'Hồ sơ ENG không hỗ trợ câu sắp xếp',
    );
  });
  it('cần ít nhất 2 thẻ, thẻ không rỗng', () => {
    expect(questionShapeError({ ...ok, options: ['私は'] }, JP)).toBe(
      'Câu sắp xếp phải có 2–12 thẻ.',
    );
    expect(questionShapeError({ ...ok, options: opts(13) }, JP)).toBe(
      'Câu sắp xếp phải có 2–12 thẻ.',
    );
    expect(questionShapeError({ ...ok, options: ['私は', ' '] }, JP)).toBe(
      'Thẻ 2 không được để trống.',
    );
  });
  it('thẻ trùng chữ vẫn hợp lệ', () => {
    expect(
      questionShapeError({ ...ok, options: ['の', 'の', '本'] }, JP),
    ).toBeNull();
  });
  it('không có đáp án đúng riêng hay Đúng/Sai', () => {
    expect(questionShapeError({ ...ok, correctIndex: 0 }, JP)).toBe(
      'Câu sắp xếp không dùng correctIndex.',
    );
    expect(questionShapeError({ ...ok, tfAnswerKey: [true] }, JP)).toBe(
      'Câu sắp xếp không có đáp án Đúng/Sai.',
    );
  });
});

describe('Câu điền ô trống: giải thích từng ô (blankExplanations)', () => {
  const ok = {
    type: 'fill_blank',
    content: '<p>才能が[[___]]人は[[___]]。</p>',
    blankAnswerKey: [['ある'], ['目立つ']],
    blankExplanations: ['「ある」: vật vô tri', ''],
  };
  it('nhận mỗi ô một chuỗi, ô rỗng = không có', () => {
    expect(questionShapeError(ok, JP)).toBeNull();
    expect(
      questionShapeError({ ...ok, blankExplanations: null }, JP),
    ).toBeNull();
  });
  it('độ dài phải bằng số ô, mỗi phần tử là chuỗi', () => {
    expect(questionShapeError({ ...ok, blankExplanations: ['x'] }, JP)).toBe(
      'Giải thích từng ô cần đủ 2 ô.',
    );
    expect(questionShapeError({ ...ok, blankExplanations: ['x', 1] }, JP)).toBe(
      'Giải thích từng ô cần đủ 2 ô.',
    );
  });
  it('mỗi ô tối đa 5000 ký tự', () => {
    expect(
      questionShapeError(
        { ...ok, blankExplanations: ['', 'あ'.repeat(5001)] },
        JP,
      ),
    ).toBe('Giải thích ô 2 tối đa 5000 ký tự.');
  });
  it('loại khác không được có giải thích từng ô', () => {
    expect(
      questionShapeError(
        {
          type: 'true_false',
          content: 'x',
          tfAnswerKey: [true],
          blankExplanations: ['x'],
        },
        JP,
      ),
    ).toBe('Chỉ câu điền vào ô trống có giải thích từng ô.');
  });
});
