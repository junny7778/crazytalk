import { useMemo, useState } from "react";
import { CalendarCheck, CalendarClock, CalendarDays, ChevronRight } from "lucide-react";
import { addDays, DEMO_TODAY, formatDate } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";
import { MonthCalendar } from "../components/MonthCalendar";
import { LessonTimeline } from "../components/LessonTimeline";

export function SchedulePage() {
  const { lessons, language, t } = useTeacherPortal();

  const [mode, setMode] = useState<"day" | "month">("day");
  const [selectedDate, setSelectedDate] = useState(DEMO_TODAY);
  const [calendarMonth, setCalendarMonth] = useState(DEMO_TODAY.slice(0, 7));

  const stripDays = useMemo(() => {
    const base = new Date(`${selectedDate}T12:00:00Z`);
    const offset = (base.getUTCDay() + 6) % 7;
    const monday = addDays(selectedDate, -offset);
    return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  }, [selectedDate]);

  const dayLessons = lessons.filter((l) => l.date === selectedDate);
  const activeDayLessonsCount = dayLessons.filter(
    (l) => l.status !== "已取消",
  ).length;
  const cancelledDayLessonsCount = dayLessons.length - activeDayLessonsCount;

  const dateHeadline = (dateStr: string) =>
    language === "zh"
      ? formatDate(dateStr)
      : new Intl.DateTimeFormat("en-US", {
          month: "short",
          day: "numeric",
          timeZone: "UTC",
        }).format(new Date(`${dateStr}T12:00:00Z`));

  const yearWeekdayKicker = (dateStr: string) =>
    new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", {
      year: "numeric",
      weekday: "long",
      timeZone: "UTC",
    }).format(new Date(`${dateStr}T12:00:00Z`));

  const shortWeekday = (dateStr: string) =>
    new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", {
      weekday: "short",
      timeZone: "UTC",
    }).format(new Date(`${dateStr}T12:00:00Z`));

  const formatLessonsCount = (count: number) =>
    `${count}${count === 1 ? t("lessonsCountSingularSuffix") : t("lessonsCountSuffix")}`;

  return (
    <TabShell title={t("scheduleTitle")}>
      {mode === "month" ? (
        <>
          <div className="th5-daynav">
            <h1>{t("calendarTitle")}</h1>
            <button
              type="button"
              className="th5-outline"
              onClick={() => setMode("day")}
            >
              <CalendarClock size={16} />
              <span>{t("dayView")}</span>
            </button>
          </div>

          <MonthCalendar
            month={calendarMonth}
            selectedDate={selectedDate}
            lessons={lessons}
            onMonthChange={setCalendarMonth}
            onSelectDate={(date) => {
              setSelectedDate(date);
              setMode("day");
            }}
          />

          <div className="th5-sectionhead">
            <h2>{t("selectedDateHeading")}</h2>
          </div>

          <button
            type="button"
            className="th5-studentLine th5-card"
            onClick={() => setMode("day")}
          >
            <span className="th5-sheeticon">
              <CalendarCheck size={18} />
            </span>
            <div className="th5-grow">
              <strong>{dateHeadline(selectedDate)}</strong>
              <p className="th5-sub">
                {formatLessonsCount(activeDayLessonsCount)}
                {cancelledDayLessonsCount > 0
                  ? `${t("cancelledCountNotePre")}${cancelledDayLessonsCount}${t("cancelledCountNotePost")}`
                  : ""}
              </p>
            </div>
            <ChevronRight size={16} />
          </button>
        </>
      ) : (
        <>
          <div className="th5-daynav">
            <div>
              <p className="th5-kicker">{yearWeekdayKicker(selectedDate)}</p>
              <h1>{dateHeadline(selectedDate)}</h1>
            </div>
            <button
              type="button"
              className="th5-outline"
              onClick={() => {
                setCalendarMonth(selectedDate.slice(0, 7));
                setMode("month");
              }}
            >
              <CalendarDays size={16} />
              <span>{t("monthView")}</span>
            </button>
          </div>

          <div className="th5-week">
            {stripDays.map((dateStr) => {
              const active = dateStr === selectedDate;
              return (
                <button
                  key={dateStr}
                  type="button"
                  className={active ? "on" : ""}
                  onClick={() => setSelectedDate(dateStr)}
                >
                  <small>{shortWeekday(dateStr)}</small>
                  {Number(dateStr.slice(8, 10))}
                </button>
              );
            })}
          </div>

          <div className="th5-sectionhead">
            <h2>{t("scheduleLessonsHeading")}</h2>
            <small>{formatLessonsCount(dayLessons.length)}</small>
          </div>

          <LessonTimeline
            items={dayLessons}
            dayList
            emptyTitle={t("noClassesOnDay")}
            emptyHint={t("noClassesOnDayHint")}
          />
        </>
      )}
    </TabShell>
  );
}
