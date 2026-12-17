import { Rows3 } from "lucide-react";
import MathContent from "@/components/ui/MathContent";

/**
 * Câu lớn phía học sinh: một khối chung bọc yêu cầu và mọi ý (Câu 3 → 3.1,
 * 3.2), để các ý trông như phần của cùng một câu. Ý bên trong dùng thẻ `nested`.
 */
export default function CompoundBlock({
  number,
  prompt,
  children,
}: {
  number: number;
  prompt: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={`Câu ${number}`}
      className="space-y-2 rounded-2xl border border-primary/30 bg-primary/5 p-2 sm:space-y-3 sm:p-3"
    >
      <div className="px-2 pt-1.5 text-sm text-text-primary sm:px-3">
        <p className="mb-1 flex items-center gap-1.5 font-semibold text-primary">
          <Rows3 className="size-4 shrink-0" aria-hidden />
          Câu {number}
        </p>
        <MathContent content={prompt} />
      </div>
      {children}
    </section>
  );
}
