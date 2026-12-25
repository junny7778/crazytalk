import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Select } from "@crazytalk/ui";
export const LIST_PAGE_SIZE = 25;
export function useListPage<T>(rows: T[]) {
  const [requested, setPage] = useState(1);
  const key = JSON.stringify(rows);
  const [previous, setPrevious] = useState(key);
  if (previous !== key) {
    setPrevious(key);
    setPage(1);
  }
  const page = Math.min(
    requested,
    Math.max(1, Math.ceil(rows.length / LIST_PAGE_SIZE)),
  );
  return {
    page,
    setPage,
    rows: rows.slice((page - 1) * LIST_PAGE_SIZE, page * LIST_PAGE_SIZE),
  };
}
export default function ListPagination({
  total,
  page,
  onChange,
  pageSize = LIST_PAGE_SIZE,
  pageSizeOptions,
  onPageSizeChange,
}: {
  total: number;
  page: number;
  onChange: (page: number) => void;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (pageSize: number) => void;
}) {
  const effectiveSize = Math.max(1, pageSize);
  const count = Math.max(1, Math.ceil(total / effectiveSize));
  return (
    <nav className="pagination" aria-label="列表分页">
      <span>
        共 {total} 条 · 每页 {effectiveSize} 条
      </span>
      {pageSizeOptions && pageSizeOptions.length > 1 && onPageSizeChange && (
        <Select
          className="pagination-size-select"
          aria-label="每页条数"
          value={String(effectiveSize)}
          onValueChange={(value) => onPageSizeChange(Number(value))}
        >
          {pageSizeOptions.map((size) => (
            <option key={size} value={String(size)}>
              {size} 条/页
            </option>
          ))}
        </Select>
      )}
      <button
        aria-label="上一页"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeft size={14} />
      </button>
      {Array.from({ length: count }, (_, i) => i + 1)
        .filter((n) => n === 1 || n === count || Math.abs(n - page) <= 2)
        .map((n, i, pages) => (
          <span key={n}>
            {i > 0 && n - pages[i - 1] > 1 && <span>…</span>}
            <button
              aria-label={`第 ${n} 页`}
              aria-current={n === page ? "page" : undefined}
              className={n === page ? "active" : ""}
              onClick={() => onChange(n)}
            >
              {n}
            </button>
          </span>
        ))}
      <button
        aria-label="下一页"
        disabled={page >= count}
        onClick={() => onChange(page + 1)}
      >
        <ChevronRight size={14} />
      </button>
    </nav>
  );
}
