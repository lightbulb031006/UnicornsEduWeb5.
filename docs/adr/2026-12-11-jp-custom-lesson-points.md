# JP: gia sư đặt tổng điểm tiết thực hành và điểm từng câu

- Ngày: 2026-12-11
- Trạng thái: Chấp nhận
- Bổ sung: `2026-10-09-jp-weighted-scoring.md` (chế độ trọng số vẫn là mặc định)

## Bối cảnh

Hồ sơ JP chấm thang 100 chia theo trọng số. Gia sư muốn đề giống đề giấy: tổng điểm tuỳ ý (thường 10) và điểm từng câu/ý cụ thể, có số lẻ (0,25; 2,5).

## Quyết định

1. **Opt-in theo tiết.** `lessons.total_points` (null = chế độ trọng số cũ) + `question_links.score`. Câu lớn không lưu điểm riêng: = Σ điểm các ý.
2. **Đơn vị 1/100 điểm, kiểu INT** — cùng tiền lệ `absolute_it`. Tránh migration `points_possible`/`score` sang Decimal và tránh sai số float; 2 chữ số thập phân là đủ cho đề phổ thông.
3. **Nhập cả tổng và điểm từng câu, bắt khớp.** API từ chối khi Σ ≠ tổng hoặc danh sách điểm không đủ/đúng mọi câu của tiết. UI chỉ bật nút Lưu khi khớp, có nút Chia đều.
4. **Lệch sau khi lưu** (thêm/gỡ câu): không chặn soạn đề; card cảnh báo. Lúc `start`, `customLessonPoints` = `splitTotalPointsByWeight(total, scores)`: Σ khớp → giữ nguyên; lệch → chia tổng theo tỉ lệ (Hamilton); mọi điểm 0 → chia đều. Bài làm luôn có tổng = tổng tiết.
5. **Snapshot, không chấm lại.** `attempts.scoring = custom_points` + `points_possible` chốt lúc start; sửa thang điểm chỉ áp cho lượt mới.
6. **Chỉ JP.** Hồ sơ khác: endpoint `400`, summary `customTotalPoints = null`, start bỏ qua `total_points`.
7. Ô trống câu điền từ vẫn chia đều điểm câu (`round(pp × đúng / tổng ô)`), nay ở đơn vị 0,01 nên sai số làm tròn nhỏ hơn thang 100 cũ.

## Hệ quả

- Web hiện điểm `custom_points` như `absolute_it` (2 chữ số, `isCentiScoring`).
- Thống kê trung bình của tiết có thể trộn thang nếu tiết đổi chế độ giữa chừng khi đã có lượt làm (`averageScore` lấy theo `scoring` của tiết hiện hành). Chấp nhận: hiếm, gia sư được cảnh báo khi lưu thang điểm cho tiết đã giao.
