"use client";

import { Badge } from "@/components/ui/badge";
import { useAppConfig } from "@/lib/hooks/useAppConfig";

/** Nhãn khoá tắt Liên kết OJ (vd THPTQG) — chỉ instance IT, dùng ở danh sách và chi tiết khoá học. */
export default function CourseUniojUnlinkedBadge({
  uniojLinked,
}: {
  uniojLinked?: boolean;
}) {
  const { data: appConfig } = useAppConfig();
  if (appConfig?.profile !== "it" || uniojLinked !== false) return null;
  return (
    <Badge variant="secondary" title="Học sinh các lớp của khoá không được gán role / lớp trên OJ">
      Không liên kết OJ
    </Badge>
  );
}
