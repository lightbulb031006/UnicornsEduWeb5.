"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useDebounce } from "use-debounce";
import { Search, X } from "lucide-react";
import type { CustomerCareStaffOption } from "@/dtos/staff.dto";
import * as staffApi from "@/lib/apis/staff.api";
import { cn } from "@/lib/utils";

const SEARCH_LIMIT = 12;

function formatDefaultPercent(option: CustomerCareStaffOption) {
  return option.defaultProfitPercent == null
    ? "chưa đặt % mặc định"
    : `mặc định ${Math.round(option.defaultProfitPercent * 100)}%`;
}

type Props = {
  /** id ô tìm — gắn với `<label htmlFor>` và focus khi báo lỗi. */
  inputId: string;
  value: CustomerCareStaffOption | null;
  onChange: (option: CustomerCareStaffOption | null) => void;
  disabled?: boolean;
};

/**
 * Chọn nhân sự CSKH theo họ tên (`GET /staff/customer-care-options`). Danh sách
 * hiện ngay dưới ô tìm (không nổi) để không bị khung dialog cuộn cắt mất trên
 * mobile. Cần tìm kiếm + gợi ý bất đồng bộ nên không dùng `UpgradedSelect`.
 */
export default function CustomerCareStaffPicker({
  inputId,
  value,
  onChange,
  disabled = false,
}: Props) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [debouncedSearch] = useDebounce(search.trim(), 250);

  const { data: options = [], isFetching } = useQuery({
    queryKey: [
      "staff",
      "customer-care-options",
      { search: debouncedSearch, limit: SEARCH_LIMIT },
    ],
    queryFn: () =>
      staffApi.searchCustomerCareStaff({
        search: debouncedSearch || undefined,
        limit: SEARCH_LIMIT,
      }),
    enabled: open && !value,
    staleTime: 30_000,
  });

  if (value) {
    return (
      <div className="flex items-start justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-text-primary">{value.fullName}</p>
          <p className="mt-0.5 text-xs text-text-muted">
            {value.status === "active" ? "Đang hoạt động" : "Ngừng hoạt động"} ·{" "}
            {formatDefaultPercent(value)}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onChange(null);
            setSearch("");
            setOpen(true);
          }}
          disabled={disabled}
          className="inline-flex min-h-9 shrink-0 items-center rounded-lg border border-border-default bg-bg-surface px-3 text-xs font-medium text-text-secondary transition-colors hover:bg-bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus disabled:opacity-50"
        >
          Đổi
        </button>
      </div>
    );
  }

  const listId = `${inputId}-options`;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-11 items-center gap-2 rounded-xl border border-border-default bg-bg-surface px-3.5 focus-within:border-border-focus focus-within:ring-2 focus-within:ring-border-focus/40">
        <Search className="size-4 shrink-0 text-text-muted" aria-hidden />
        <input
          id={inputId}
          type="text"
          autoComplete="off"
          spellCheck={false}
          value={search}
          disabled={disabled}
          onChange={(event) => {
            setSearch(event.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              // Đóng danh sách, không để Escape đóng luôn dialog.
              event.stopPropagation();
              setOpen(false);
            }
          }}
          role="combobox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          placeholder="Tìm CSKH theo họ và tên…"
          className="min-w-0 flex-1 bg-transparent py-2.5 text-sm text-text-primary outline-none placeholder:text-text-muted"
        />
        {search ? (
          <button
            type="button"
            onClick={() => setSearch("")}
            aria-label="Xoá từ khoá tìm CSKH"
            className="rounded-full p-1 text-text-muted hover:bg-bg-secondary hover:text-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          >
            <X className="size-4" aria-hidden />
          </button>
        ) : null}
      </div>
      {open ? (
        <ul
          id={listId}
          className="max-h-56 overflow-y-auto rounded-xl border border-border-default bg-bg-surface p-1"
        >
          {options.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-text-muted">
              {isFetching ? "Đang tìm…" : "Không có CSKH phù hợp."}
            </li>
          ) : (
            options.map((option) => (
              <li key={option.id}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(option);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex min-h-11 w-full flex-col items-start rounded-lg px-3 py-2 text-left transition-colors hover:bg-bg-secondary focus:outline-none focus-visible:bg-bg-secondary",
                    option.status !== "active" && "opacity-70",
                  )}
                >
                  <span className="text-sm font-medium text-text-primary">{option.fullName}</span>
                  <span className="text-xs text-text-muted">
                    {option.status === "active" ? "Đang hoạt động" : "Ngừng hoạt động"} ·{" "}
                    {formatDefaultPercent(option)}
                  </span>
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}
