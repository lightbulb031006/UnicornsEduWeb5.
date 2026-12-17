/**
 * Form sửa buổi dựng điểm danh từ sĩ số **đang học** của lớp. HS đã rời lớp sau
 * buổi học vẫn có dòng điểm danh trên buổi đó; nếu bỏ khỏi form thì payload
 * thiếu HS → backend xoá dòng điểm danh, hoàn học phí và tính lại trợ cấp gia sư.
 *
 * Giữ thứ tự sĩ số hiện tại, nối thêm dòng của HS đã rời lớp (đánh dấu `leftClass`).
 */
export function appendLeftClassAttendance<T extends { studentId: string }>(
  rosterItems: T[],
  sessionAttendanceItems: T[],
): Array<T & { leftClass?: boolean }> {
  const rosterStudentIds = new Set(rosterItems.map((item) => item.studentId));
  const leftClassItems = sessionAttendanceItems
    .filter((item) => !rosterStudentIds.has(item.studentId))
    .map((item) => ({ ...item, leftClass: true }));

  return [...rosterItems, ...leftClassItems];
}
