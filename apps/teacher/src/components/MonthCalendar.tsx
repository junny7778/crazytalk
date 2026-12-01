import type { Lesson } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { MonthSwitcher } from "./MonthSwitcher";

export function MonthCalendar({
  month,
  selectedDate,
  lessons,
  onMonthChange,
  onSelectDate,
}: {
  month: string;
  selectedDate: string;
  lessons: Lesson[];
  onMonthChange: (nextMonth: string) => void;
  onSelectDate: (date: string) => void;
}) {
  const { language, t } = useTeacherPortal();
  const [year, monthNum] = month.split("-").map(Number);
  const firstDay = new Date(Date.UTC(year, monthNum - 1, 1));
  const startOffset = firstDay.getUTCDay(); // Sunday-first matching prototype
  const daysInMonth = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();

  const countByDate = new Map<string, number>();
  for (const l of lessons) {
    if (l.status === "已取消" || !l.date.startsWith(month)) continue;
    countByDate.set(l.date, (countByDate.get(l.date) ?? 0) + 1);
  }

  const weekdays =
    language === "zh"
      ? ["日", "一", "二", "三", "四", "五", "六"]
      : ["S", "M", "T", "W", "T", "F", "S"];

  return (
    <div>
      <MonthSwitcher month={month} onChange={onMonthChange} />
      <div className="th5-card th5-calblock">
        <div className="th5-calgrid">
          {weekdays.map((wd, idx) => (
            <small key={`${wd}-${idx}`}>{wd}</small>
          ))}
          {Array.from({ length: startOffset }, (_, idx) => (
            <i key={`pad-${idx}`} aria-hidden="true" />
          ))}
          {Array.from({ length: daysInMonth }, (_, i) => {
            const day = i + 1;
            const dateStr = `${month}-${String(day).padStart(2, "0")}`;
            const count = countByDate.get(dateStr) ?? 0;
            const isSelected = dateStr === selectedDate;
            return (
              <button
                key={dateStr}
                type="button"
                className={isSelected ? "on" : count > 0 ? "has" : ""}
                aria-label={`${dateStr} · ${count} ${t("lessonsCountSuffix")}`}
                onClick={() => onSelectDate(dateStr)}
              >
                {day}
                <small>
                  {count > 0 ? `${count}${t("monthClsSuffix")}` : "—"}
                </small>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
