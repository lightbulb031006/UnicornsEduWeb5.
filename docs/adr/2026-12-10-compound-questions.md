# Câu lớn thuộc tiết, ý là link câu ngân hàng (10/12/2026)

## Bối cảnh

Đề JP có dạng "Câu 3: <yêu cầu chung>" gồm nhiều ý 3.1, 3.2 mà mỗi ý là một câu
ngân hàng bình thường (trắc nghiệm, điền ô trống…). Bộ câu hỏi đã có nhưng là đơn
vị của ngân hàng (câu cố định, có tư liệu đầu bộ, mỗi câu một số riêng) nên không
dùng được: người soạn muốn gom câu lẻ bất kỳ ngay lúc soạn tiết.

## Quyết định

- Bảng mới `compound_questions` thuộc **một tiết** (`lesson_id`, cascade), không
  thuộc ngân hàng. Yêu cầu chỉ là chữ có định dạng.
- Ý = link sẵn có (`question_links` / `lesson_quizzes`) thêm cột `compound_id`.
  Không bảng ý riêng: mọi luồng chấm, đáp án, chấm lại khi sửa đáp án giữ nguyên.
- Thứ tự: câu lớn và câu đứng riêng/bộ dùng chung một không gian `order` ở cấp
  ngoài cùng; ý có `order` riêng trong câu lớn. Bố cục ghi một lần qua
  `PUT /lessons/:id/layout` (kiểm toàn vẹn trong transaction).
- Điểm (thực hành): câu lớn có trọng số trong tiết; điểm câu lớn chia cho ý theo
  trọng số tương đối của ý (`points` của link). Tiết không có câu lớn chấm y như cũ.
- Lượt làm snapshot `compound_id` + `compound_prompt` vào `attempt_answers` (không
  FK) — sửa/xoá câu lớn chỉ áp cho lượt bắt đầu sau đó.
- Bật bằng cờ hồ sơ `compoundQuestions` (chỉ JP).

## Hệ quả

- `points` của link mang hai nghĩa tuỳ ngữ cảnh: trọng số trong tiết (câu đứng
  riêng) hoặc trọng số tương đối trong câu lớn (ý).
- Câu lớn không dùng lại sang tiết khác; muốn giống thì tạo lại.
- Bộ câu hỏi không vào câu lớn (kiểm ở API).
