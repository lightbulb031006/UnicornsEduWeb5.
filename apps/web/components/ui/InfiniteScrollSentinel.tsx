"use client";

import { useEffect, useRef } from "react";
import { Loader2 } from "lucide-react";

/**
 * Đặt cuối danh sách: khi phần tử vào gần viewport (`rootMargin`) thì gọi
 * `onReachEnd` để tải / hiện thêm. Không render gì khi `hasMore = false`.
 */
export function InfiniteScrollSentinel({
  hasMore,
  loading = false,
  itemCount,
  onReachEnd,
  loadingLabel = "Đang tải thêm…",
  rootMargin = "400px",
}: {
  hasMore: boolean;
  loading?: boolean;
  /** Số phần tử đang hiện: đổi thì observer gắn lại, nên vẫn tải tiếp nếu sentinel còn trong viewport. */
  itemCount?: number;
  onReachEnd: () => void;
  loadingLabel?: string;
  rootMargin?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // Giữ callback mới nhất mà không phải tạo lại observer mỗi render.
  const onReachEndRef = useRef(onReachEnd);
  useEffect(() => {
    onReachEndRef.current = onReachEnd;
  });

  useEffect(() => {
    const el = ref.current;
    if (!el || !hasMore || loading) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onReachEndRef.current();
        }
      },
      { rootMargin },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, loading, itemCount, rootMargin]);

  if (!hasMore) return null;

  return (
    <div ref={ref} className="flex min-h-10 items-center justify-center py-2">
      {loading ? (
        <span
          role="status"
          className="inline-flex items-center gap-2 text-xs font-medium text-text-muted"
        >
          <Loader2 className="size-4 animate-spin text-primary" aria-hidden />
          {loadingLabel}
        </span>
      ) : null}
    </div>
  );
}
