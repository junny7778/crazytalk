import { useState } from "react";
import { ChevronRight, Search } from "lucide-react";
import { formatDate } from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";

const rowTones = ["th5-peach", "th5-lav", "th5-mint", "th5-sand"] as const;

export function StudentsPage() {
  const { students, lessons, language, go, t } = useTeacherPortal();
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const visible = students.filter((s) =>
    !q
      ? true
      : `${s.name} ${s.englishName || ""} ${s.material} ${s.level}`
          .toLowerCase()
          .includes(q),
  );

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

      <label className="th5-search">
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

            return (
              <button
                key={student.id}
                type="button"
                className={`th5-studentrow ${rowTones[idx % rowTones.length]}`}
                onClick={() => go(`/students/${student.id}`)}
              >
                <Avatar name={student.name} size={47} />
                <div className="th5-grow">
                  <h3>{student.name}</h3>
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
