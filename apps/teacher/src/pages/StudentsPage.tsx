import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import {
  DEMO_TODAY,
  feedbackPeriodForDate,
  formatCutoffOption,
  formatDate,
  normalizeStudentLevel,
} from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";

const rowTones = ["th5-peach", "th5-lav", "th5-mint", "th5-sand"] as const;

export function StudentsPage() {
  const { students, lessons, studentFeedbacks, language, go, t } =
    useTeacherPortal();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "pending">("all");

  const currentPeriod = feedbackPeriodForDate(DEMO_TODAY);
  const currentPeriodLabel = formatCutoffOption(currentPeriod, language);
  const submittedIds = new Set(
    studentFeedbacks
      .filter((sf) => sf.period === currentPeriod)
      .map((sf) => sf.studentId),
  );
  const submittedCount = students.filter((s) => submittedIds.has(s.id)).length;
  const pct = students.length
    ? Math.round((submittedCount / students.length) * 100)
    : 100;

  const q = query.trim().toLowerCase();
  const visible = students.filter((s) => {
    if (filter === "pending" && submittedIds.has(s.id)) return false;
    if (!q) return true;
    return `${s.name} ${s.englishName || ""} ${s.material} ${normalizeStudentLevel(s.level)}`
      .toLowerCase()
      .includes(q);
  });

  return (
    <TabShell title={t("studentsTitle")}>
      <div className="th5-titleblock">
        <p className="th5-kicker">
          {t("studentsSummaryPre")}
          {students.length}
          {t("studentsSummaryPost")}
        </p>
        <h1>{t("myStudentsHeading")}</h1>
      </div>

      <div className="th5-block th5-peach">
        <div className="th5-spread">
          <div>
            <h3>{t("studentFeedbackProgressTitle")}</h3>
            <small className="th5-muted">{currentPeriodLabel}</small>
          </div>
          <span
            className={`th5-tag ${
              submittedCount === students.length ? "good" : "warn"
            }`}
          >
            {t("studentFeedbackSubmittedRatioPre")}
            {submittedCount} / {students.length}
          </span>
        </div>
        <div className="th5-progress">
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="th5-chips th5-spaced">
        <button
          type="button"
          className={`th5-chip ${filter === "all" ? "on" : ""}`}
          onClick={() => setFilter("all")}
        >
          {t("filterStudentsAll")} ({students.length})
        </button>
        <button
          type="button"
          className={`th5-chip ${filter === "pending" ? "on" : ""}`}
          onClick={() => setFilter("pending")}
        >
          {t("filterStudentsPendingFeedback")} (
          {Math.max(0, students.length - submittedCount)})
        </button>
      </div>

      <label className="th5-search th5-spaced">
        <Search size={18} />
        <input
          type="search"
          aria-label={t("searchStudents")}
          placeholder={t("searchStudents")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      <div className="th5-stack th5-spaced">
        {visible.length ? (
          visible.map((student, idx) => {
            const completedLessons = lessons
              .filter(
                (l) => l.studentId === student.id && l.status === "已完成",
              )
              .sort((a, b) => b.date.localeCompare(a.date));
            const lastLessonDate = completedLessons[0]?.date;
            const lastDateText = lastLessonDate
              ? language === "zh"
                ? formatDate(lastLessonDate)
                : lastLessonDate
              : "";
            const hasSubmittedCurrent = submittedIds.has(student.id);

            return (
              <button
                key={student.id}
                type="button"
                className={`th5-studentrow ${rowTones[idx % rowTones.length]}`}
                onClick={() => go(`/students/${student.id}`)}
              >
                <Avatar name={student.name} size={47} />
                <div className="th5-grow">
                  <div className="th5-spread">
                    <h3>{student.name}</h3>
                    <span
                      className={`th5-tag ${
                        hasSubmittedCurrent ? "good" : "warn"
                      }`}
                    >
                      {hasSubmittedCurrent
                        ? t("studentFeedbackCardSubmitted")
                        : t("studentFeedbackCardPending")}
                    </span>
                  </div>
                  <p className="th5-sub">{student.material}</p>
                  <p className="th5-caption">
                    {completedLessons.length}
                    {t("lessonsCompletedCount")}
                    {lastDateText
                      ? ` · ${t("lastLessonPrefix")}${lastDateText}`
                      : ""}
                  </p>
                </div>
                <ChevronRight size={16} />
              </button>
            );
          })
        ) : (
          <div className="th5-empty">
            <Search size={28} />
            <h3>{t("noStudentsFound")}</h3>
            <p className="th5-sub">{t("noStudentsHint")}</p>
          </div>
        )}
      </div>
    </TabShell>
  );
}
