import { Lightbulb } from "lucide-react";
import MathContent from "@/components/ui/MathContent";
import { cn } from "@/lib/utils";

/**
 * Giải thích riêng của một ô trống khi xem lại bài. Rich text (HTML từ trình
 * soạn) hoặc chữ thường của câu cũ — `MathContent` lo cả hai. Không có chữ →
 * không render.
 */
export default function BlankExplanationNote({
  text,
  className,
}: {
  text: string | null | undefined;
  className?: string;
}) {
  if (!text?.trim()) return null;
  return (
    <div
      className={cn(
        "flex items-start gap-1.5 rounded-lg bg-bg-secondary/60 px-2.5 py-2 text-xs text-text-secondary",
        className,
      )}
    >
      <Lightbulb
        className="mt-0.5 size-3.5 shrink-0 text-text-muted"
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <span className="font-semibold text-text-muted">Giải thích:</span>
        <MathContent
          content={text.trim()}
          className="text-xs text-text-secondary sm:text-xs [&_p]:mb-1.5"
        />
      </div>
    </div>
  );
}
