import { Badge } from "@/components/ui/badge";

/** Nhãn khoá bật ghi hình buổi học, dùng ở danh sách và chi tiết khoá học. */
export default function CourseRecordingBadge({
  recordSessions,
}: {
  recordSessions?: boolean;
}) {
  if (!recordSessions) return null;
  return (
    <Badge variant="info" title="Link recording buổi học được lưu vào kho Video bảo vệ">
      Ghi hình
    </Badge>
  );
}
