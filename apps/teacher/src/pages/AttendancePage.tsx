import { useState } from "react";
import { CalendarDays, CircleAlert } from "lucide-react";
import { DEMO_TODAY, formatBeijingClock, formatDate, personAttendance } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { MonthSwitcher } from "../components/MonthSwitcher";

type AttendanceTab = "lessons" | "clockin" | "leave";

export function AttendancePage() {
  const {
    data,
    teacher,
    lessons,
    students,
    checkIns,
    language,
    go,
    t,
    lessonEndClock,
  } = useTeacherPortal();
  const [month, setMonth] = useState(DEMO_TODAY.slice(0, 7));
  const [tab, setTab] = useState<AttendanceTab>("lessons");
  const [exceptionsOnly, setExceptionsOnly] = useState(false);

  const monthLessons = lessons
    .filter(
      (l) =>
        l.date.startsWith(month) &&
        l.status !== "未开始" &&
        l.status !== "已取消",
    )
    .slice()
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

  const teacherResult = (lesson: (typeof lessons)[number]) => {
    const tags = personAttendance(lesson, "老师");
    const isAbsent =
      lesson.attendance === "老师缺席" || tags.includes("缺席");
    const isLate = lesson.attendance === "老师迟到" || tags.includes("迟到");
    const isEarly = lesson.attendance === "老师早退" || tags.includes("早退");
    return { isAbsent, isLate, isEarly };
  };

  const lateEarlyCount = monthLessons.filter((l) => {
    const r = teacherResult(l);
    return r.isLate || r.isEarly;
  }).length;
  const absentCount = monthLessons.filter(
    (l) => teacherResult(l).isAbsent,
  ).length;

  const monthLeaves = data.leaves
    .filter(
      (lv) =>
        lv.teacherId === teacher?.id &&
        (lv.start.startsWith(month) || lv.end.startsWith(month)),
    )
    .slice()
    .sort((a, b) => b.start.localeCompare(a.start));

  const monthCheckIns = checkIns.filter((c) => c.date.startsWith(month));
  const missedCheckInCount = monthCheckIns.filter(
    (c) => c.status === "missed",
  ).length;

  const filteredLessons = exceptionsOnly
    ? monthLessons.filter((l) => {
        const r = teacherResult(l);
        return r.isAbsent || r.isLate || r.isEarly;
      })
    : monthLessons;

  return (
    <SubpageShell title={t("attendanceTitle")} fallback="/me">
      <MonthSwitcher month={month} onChange={setMonth} />

      <div className="th5-stats">
        <div className="th5-peach">
          <strong>{lateEarlyCount}</strong>
          <span>{t("statLateEarly")}</span>
        </div>
        <div className="th5-lav">
          <strong>{absentCount}</strong>
          <span>{t("statAbsent")}</span>
        </div>
        <div className="th5-mint">
          <strong>{monthLeaves.length}</strong>
          <span>{t("statLeave")}</span>
        </div>
        <div className="th5-sand">
          <strong>{missedCheckInCount}</strong>
          <span>{t("statMissedClockIn")}</span>
        </div>
      </div>

      <div className="th5-seg" role="tablist">
        {(
          [
            ["lessons", t("tabCourseAttendance")],
            ["clockin", t("tabClockInRecords")],
            ["leave", t("tabLeaveRecords")],
          ] as [AttendanceTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "on" : ""}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "lessons" ? (
        <>
          <label className="th5-checkline">
            <input
              type="checkbox"
              checked={exceptionsOnly}
              onChange={(e) => setExceptionsOnly(e.target.checked)}
            />
            <span>{t("exceptionsOnly")}</span>
          </label>
          <div className="th5-stack">
            {filteredLessons.length ? (
              filteredLessons.map((lesson) => {
                const student = students.find(
                  (s) => s.id === lesson.studentId,
                );
                const { isAbsent, isLate, isEarly } = teacherResult(lesson);
                const badges: { text: string; cls: string }[] = [];
                if (isAbsent)
                  badges.push({ text: t("absentBadge"), cls: "bad" });
                if (isLate)
                  badges.push({ text: t("lateBadge"), cls: "warn" });
                if (isEarly)
                  badges.push({ text: t("earlyLeaveBadge"), cls: "warn" });
                if (!badges.length)
                  badges.push({ text: t("normalBadge"), cls: "good" });

                const dateLabel =
                  language === "zh" ? formatDate(lesson.date) : lesson.date;
                const end = lessonEndClock(lesson.time, lesson.duration);

                return (
                  <button
                    key={lesson.id}
                    type="button"
                    className="th5-record th5-card"
                    onClick={() => go(`/lessons/${lesson.id}`)}
                  >
                    <p className="th5-caption">
                      {dateLabel} · {lesson.time} – {end}
                    </p>
                    <div className="th5-spread">
                      <h3>{student?.name || lesson.studentId}</h3>
                      <div className="th5-row" style={{ gap: 4 }}>
                        {badges.map((b) => (
                          <span key={b.text} className={`th5-tag ${b.cls}`}>
                            {b.text}
                          </span>
                        ))}
                      </div>
                    </div>
                    <p className="th5-sub">
                      {t("inOutLabel")}　{lesson.teacherIn || "—"} →{" "}
                      {lesson.teacherOut || "—"}
                    </p>
                  </button>
                );
              })
            ) : (
              <div className="th5-empty">
                <CalendarDays size={28} />
                <h3>{t("noAttendanceRecords")}</h3>
              </div>
            )}
          </div>
        </>
      ) : null}

      {tab === "clockin" ? (
        <div className="th5-stack">
          {monthCheckIns.length ? (
            monthCheckIns.map((chk) => {
              const cls =
                chk.status === "on_time"
                  ? "good"
                  : chk.status === "late"
                    ? "warn"
                    : "bad";
              const label =
                chk.status === "on_time"
                  ? t("normalBadge")
                  : chk.status === "late"
                    ? t("checkInLateBadge")
                    : t("checkInMissedFlag");
              return (
                <div key={chk.id} className="th5-record th5-card">
                  <div className="th5-spread">
                    <h3>
                      {chk.date.slice(5).replace("-", "/")} ·{" "}
                      {t("firstLessonLabel")}
                      {chk.firstLessonStart}
                    </h3>
                    <span className={`th5-tag ${cls}`}>{label}</span>
                  </div>
                  <p className="th5-sub">
                    {chk.checkedInAt
                      ? formatBeijingClock(chk.checkedInAt)
                      : t("notRecorded")}
                  </p>
                </div>
              );
            })
          ) : (
            <div className="th5-empty">
              <CalendarDays size={28} />
              <h3>{t("noAttendanceRecords")}</h3>
            </div>
          )}
        </div>
      ) : null}

      {tab === "leave" ? (
        <div className="th5-stack">
          <div className="th5-notice th5-withicon">
            <CircleAlert size={17} />
            <span>{t("leaveReadOnlyNotice")}</span>
          </div>
          {monthLeaves.length ? (
            monthLeaves.map((lv) => (
              <div key={lv.id} className="th5-block">
                <div className="th5-spread">
                  <h3>
                    {lv.start} → {lv.end}
                  </h3>
                  <span
                    className={`th5-tag ${
                      lv.status === "已通过" || lv.status === "已登记"
                        ? "good"
                        : lv.status === "已驳回"
                          ? "bad"
                          : "warn"
                    }`}
                  >
                    {lv.status}
                  </span>
                </div>
                <p className="th5-sub th5-spaced">{lv.reason}</p>
              </div>
            ))
          ) : (
            <div className="th5-empty">
              <CalendarDays size={28} />
              <h3>{t("noAttendanceRecords")}</h3>
            </div>
          )}
        </div>
      ) : null}
    </SubpageShell>
  );
}
