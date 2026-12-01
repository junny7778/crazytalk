import { useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTeacherPortal } from "../context/TeacherContext";
import { H5SheetModal } from "./H5SheetModal";

export function shiftYearMonth(month: string, delta: number): string {
  const [y, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function formatYearMonthLabel(
  month: string,
  language: "zh" | "en",
): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
}

export function MonthSwitcher({
  month,
  onChange,
}: {
  month: string;
  onChange: (nextMonth: string) => void;
}) {
  const { language, t } = useTeacherPortal();
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerYear, setPickerYear] = useState(() => Number(month.slice(0, 4)));

  function openPicker() {
    setPickerYear(Number(month.slice(0, 4)));
    setPickerOpen(true);
  }

  return (
    <>
      <div className="th5-monthbar">
        <button
          type="button"
          className="th5-iconbtn"
          aria-label={t("previous")}
          onClick={() => onChange(shiftYearMonth(month, -1))}
        >
          <ChevronLeft size={19} />
        </button>
        <button type="button" onClick={openPicker}>
          {formatYearMonthLabel(month, language)}
        </button>
        <button
          type="button"
          className="th5-iconbtn"
          aria-label={t("nextPeriod")}
          onClick={() => onChange(shiftYearMonth(month, 1))}
        >
          <ChevronRight size={19} />
        </button>
      </div>

      <H5SheetModal
        open={pickerOpen}
        title={t("chooseMonthTitle")}
        onClose={() => setPickerOpen(false)}
      >
        <div className="th5-monthbar">
          <button
            type="button"
            className="th5-iconbtn"
            aria-label={t("previousYear")}
            onClick={() => setPickerYear((y) => y - 1)}
          >
            <ChevronLeft size={19} />
          </button>
          <b>{pickerYear}</b>
          <button
            type="button"
            className="th5-iconbtn"
            aria-label={t("nextYear")}
            onClick={() => setPickerYear((y) => y + 1)}
          >
            <ChevronRight size={19} />
          </button>
        </div>

        <div className="th5-pickgrid">
          {Array.from({ length: 12 }, (_, idx) => {
            const value = `${pickerYear}-${String(idx + 1).padStart(2, "0")}`;
            const label = new Intl.DateTimeFormat(
              language === "zh" ? "zh-CN" : "en-US",
              { month: "short", timeZone: "UTC" },
            ).format(new Date(Date.UTC(pickerYear, idx, 1)));
            return (
              <button
                key={value}
                type="button"
                className={value === month ? "on" : ""}
                onClick={() => {
                  onChange(value);
                  setPickerOpen(false);
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
      </H5SheetModal>
    </>
  );
}
