import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { CalendarDays, ChevronRight, FileText, Image as ImageIcon, Users } from "lucide-react";
import {
  formatFeedbackCycleTitle,
  formatFeedbackDateShort,
  isTeacherAbsent,
  isTeacherStudentAbsent,
  operationsNow,
  requiresPostClassPhoto,
  type Lesson,
  type Report,
} from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import type { Language, TextKey } from "../locales";
import { SubpageShell } from "../layouts/H5Layouts";
import { ImageLightbox } from "../components/ImageLightbox";
import { unstartedLessonStatusMeta } from "../utils";

export function shortMonthDay(dateStr: string): string {
  return dateStr.length >= 10 ? dateStr.slice(5).replace("-", "/") : dateStr;
}

export function shortWeekday(dateStr: string, language: Language): string {
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", {
    weekday: "short",
    timeZone: "UTC",
  }).format(new Date(`${dateStr}T12:00:00Z`));
}

function getLessonStatusMeta(
  lesson: Lesson,
  reports: Report[],
  studentCancelMinutes: number,
  nowMs: number,
): { key: TextKey; cls: string } {
  if (isTeacherStudentAbsent(lesson, studentCancelMinutes)) {
    return { key: "studentAbsent", cls: "warn" };
  }
  if (lesson.status === "已取消") {
    return { key: "cancelled", cls: "" };
  }
  if (isTeacherAbsent(lesson)) {
    return { key: "teacherAbsent", cls: "bad" };
  }
  if (lesson.outcome?.code === "in_teacher_early") {
    return { key: "earlyLeaveBadge", cls: "bad" };
  }
  if (lesson.outcome?.code === "in_teacher_network") {
    return { key: "teacherNetworkBadge", cls: "bad" };
  }
  if (lesson.outcome?.code === "in_teacher_material") {
    return { key: "teacherMaterialBadge", cls: "warn" };
  }
  const report = reports.find((r) => r.lessonId === lesson.id);
  if (requiresPostClassPhoto(lesson, studentCancelMinutes)) {
    if (report?.screenshot) {
      return { key: "photoUploaded", cls: "good" };
    }
    if (lesson.status === "待确认" || lesson.status === "已完成") {
      return { key: "needsPhoto", cls: "warn" };
    }
  }
  if (lesson.status === "已完成") {
    return { key: "completed", cls: "good" };
  }
  if (lesson.status === "待确认") {
    return { key: "pendingBadge", cls: "warn" };
  }
  if (lesson.leaveFlag) {
    return { key: "teacherLeaveBadge", cls: "warn" };
  }
  return unstartedLessonStatusMeta(lesson, nowMs);
}

export function StudentLessonRow({
  lesson,
  language,
  reports,
  studentCancelMinutes,
  lessonEndClock,
  t,
  onSelect,
}: {
  lesson: Lesson;
  language: Language;
  reports: Report[];
  studentCancelMinutes: number;
  lessonEndClock: (time: string, duration: number) => string;
  t: (key: TextKey) => string;
  onSelect: () => void;
}) {
  const [nowTick, setNowTick] = useState(0);

  useEffect(() => {
    if (lesson.status !== "未开始" || lesson.leaveFlag) return;
    const nowMs = operationsNow();
    const startMs = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
    if (!Number.isFinite(startMs)) return;
    const endMs = startMs + lesson.duration * 60_000;
    const nextBoundary =
      nowMs < startMs ? startMs : nowMs < endMs ? endMs : null;
    if (nextBoundary === null) return;
    const delay = nextBoundary - nowMs;
    if (!Number.isFinite(delay) || delay <= 0 || delay > 86_400_000) return;
    const timer = window.setTimeout(() => setNowTick((n) => n + 1), delay + 500);
    return () => window.clearTimeout(timer);
  }, [lesson.id, lesson.status, lesson.leaveFlag, lesson.date, lesson.time, lesson.duration, nowTick]);

  const meta = getLessonStatusMeta(
    lesson,
    reports,
    studentCancelMinutes,
    operationsNow(),
  );
  return (
    <button
      type="button"
      className="th5-profile-list-row"
      onClick={onSelect}
    >
      <div className="th5-profile-row-when">
        <span className="th5-profile-row-date">{shortMonthDay(lesson.date)}</span>
        <span className="th5-profile-row-day">
          {shortWeekday(lesson.date, language)}
        </span>
        <span className="th5-profile-row-time">
          {lesson.time} – {lessonEndClock(lesson.time, lesson.duration)}
        </span>
      </div>
      <span className={`th5-tag ${meta.cls}`}>{t(meta.key)}</span>
      <ChevronRight size={15} aria-hidden="true" />
    </button>
  );
}

export function ProgressWhenHeader({
  dateStr,
  lesson,
  language,
  lessonEndClock,
  action,
}: {
  dateStr: string;
  lesson?: Lesson;
  language: Language;
  lessonEndClock: (time: string, duration: number) => string;
  action?: React.ReactNode;
}) {
  return (
    <div className="th5-profile-progress-head">
      <div className="th5-profile-row-when">
        <span className="th5-profile-row-date">{shortMonthDay(dateStr)}</span>
        <span className="th5-profile-row-day">
          {shortWeekday(dateStr, language)}
        </span>
        {lesson?.time ? (
          <span className="th5-profile-row-time">
            {lesson.time} – {lessonEndClock(lesson.time, lesson.duration)}
          </span>
        ) : null}
      </div>
      {action}
    </div>
  );
}

function MissingStudentFallback({ title }: { title: string }) {
  const { t } = useTeacherPortal();
  return (
    <SubpageShell title={title} fallback="/students">
      <div className="th5-empty">
        <Users size={28} />
        <h3>{t("noStudentsFound")}</h3>
      </div>
    </SubpageShell>
  );
}

function thumbnailUrl(url: string): string {
  if (!url.startsWith("/api/files/")) return url;
  return url.includes("?") ? `${url}&thumb=1` : `${url}?thumb=1`;
}

export function StudentFeedbackHistoryPage() {
  const { id } = useParams<{ id: string }>();
  const { students, studentFeedbacks, language, go, t } = useTeacherPortal();
  const [limit, setLimit] = useState(20);
  const student = students.find((item) => item.id === id);

  if (!student) {
    return <MissingStudentFallback title={t("profileFeedbackHistoryTitle")} />;
  }

  const list = studentFeedbacks.filter((item) => item.studentId === student.id);

  return (
    <SubpageShell
      title={t("profileFeedbackHistoryTitle")}
      fallback={`/students/${student.id}`}
    >
      {list.length > 0 ? (
        <div className="th5-stack">
          {list.slice(0, limit).map((sf) => (
            <button
              key={sf.id}
              type="button"
              className="th5-profile-card th5-fb-history-card"
              onClick={() =>
                go(`/students/${student.id}/feedback?period=${sf.period}`)
              }
            >
              <div className="th5-fb-history-top">
                <strong className="th5-fb-history-title">
                  {formatFeedbackCycleTitle(sf.period, language)}
                </strong>
                <span className="th5-fb-history-meta">
                  {formatFeedbackDateShort(sf.updatedAt, language)}
                  <ChevronRight size={15} aria-hidden="true" />
                </span>
              </div>
              <p className="th5-fb-history-excerpt">
                {sf.content.replace(/\s+/g, " ").trim()}
              </p>
            </button>
          ))}
          {list.length > limit && (
            <button
              type="button"
              className="th5-chip"
              onClick={() => setLimit((n) => n + 20)}
            >
              {language === "zh"
                ? `显示更多（剩余 ${list.length - limit}）`
                : `Show more (${list.length - limit} remaining)`}
            </button>
          )}
        </div>
      ) : (
        <div className="th5-empty">
          <FileText size={28} />
          <h3>{t("studentFeedbackHistoryEmpty")}</h3>
        </div>
      )}
    </SubpageShell>
  );
}

type LessonFilter = "all" | "upcoming" | "past";

export function StudentLessonsPage() {
  const { id } = useParams<{ id: string }>();
  const {
    students,
    lessons,
    reports,
    studentCancelMinutes,
    lessonEndClock,
    language,
    go,
    t,
  } = useTeacherPortal();
  const [filter, setFilter] = useState<LessonFilter>("all");
  const [limit, setLimit] = useState(20);

  const student = students.find((item) => item.id === id);
  if (!student) {
    return <MissingStudentFallback title={t("profileAllLessonsTitle")} />;
  }

  const studentLessons = lessons.filter((item) => item.studentId === student.id);
  const upcomingLessons = studentLessons.filter((l) => l.status === "未开始");
  const pastLessons = studentLessons
    .filter((l) => l.status !== "未开始")
    .slice()
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  const orderedLessons = [...upcomingLessons, ...pastLessons];

  const visible =
    filter === "upcoming"
      ? upcomingLessons
      : filter === "past"
        ? pastLessons
        : orderedLessons;

  const chips: { id: LessonFilter; label: string }[] = [
    { id: "all", label: `${t("filterAll")} (${orderedLessons.length})` },
    { id: "upcoming", label: `${t("upcoming")} (${upcomingLessons.length})` },
    { id: "past", label: `${t("filterLessonsPast")} (${pastLessons.length})` },
  ];

  return (
    <SubpageShell
      title={t("profileAllLessonsTitle")}
      fallback={`/students/${student.id}`}
    >
      <div className="th5-chips">
        {chips.map((chip) => (
          <button
            key={chip.id}
            type="button"
            className={`th5-chip ${filter === chip.id ? "on" : ""}`}
            onClick={() => setFilter(chip.id)}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {visible.length > 0 ? (
        <>
          <div className="th5-profile-list-card th5-spaced">
            {visible.slice(0, limit).map((lesson) => (
              <StudentLessonRow
                key={lesson.id}
                lesson={lesson}
                language={language}
                reports={reports}
                studentCancelMinutes={studentCancelMinutes}
                lessonEndClock={lessonEndClock}
                t={t}
                onSelect={() => go(`/lessons/${lesson.id}`)}
              />
            ))}
          </div>
          {visible.length > limit && (
            <button
              type="button"
              className="th5-chip th5-spaced"
              onClick={() => setLimit((n) => n + 20)}
            >
              {language === "zh"
                ? `显示更多（剩余 ${visible.length - limit}）`
                : `Show more (${visible.length - limit} remaining)`}
            </button>
          )}
        </>
      ) : (
        <div className="th5-empty th5-spaced">
          <CalendarDays size={28} />
          <h3>{t("profileNoRecentLessons")}</h3>
        </div>
      )}
    </SubpageShell>
  );
}

export function StudentProgressPage() {
  const { id } = useParams<{ id: string }>();
  const { students, lessons, reports, lessonEndClock, language, go, t } =
    useTeacherPortal();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [limit, setLimit] = useState(20);

  const student = students.find((item) => item.id === id);
  if (!student) {
    return <MissingStudentFallback title={t("profileAllProgressTitle")} />;
  }

  const lessonsById = new Map(lessons.map((l) => [l.id, l]));
  const photoReports = reports
    .filter((item) => item.studentId === student.id && Boolean(item.screenshot))
    .slice()
    .sort((a, b) => {
      const aLesson = lessonsById.get(a.lessonId);
      const bLesson = lessonsById.get(b.lessonId);
      return `${bLesson?.date || b.date} ${bLesson?.time || ""}`.localeCompare(
        `${aLesson?.date || a.date} ${aLesson?.time || ""}`,
      );
    });

  const lightboxImages = photoReports.map((r) => r.screenshot!);

  return (
    <SubpageShell
      title={t("profileAllProgressTitle")}
      fallback={`/students/${student.id}`}
    >
      {photoReports.length > 0 ? (
        <div className="th5-stack">
          {photoReports.slice(0, limit).map((report, index) => {
            const lesson = lessonsById.get(report.lessonId);
            return (
              <article
                key={report.id}
                className="th5-profile-card th5-profile-progress-card"
              >
                <ProgressWhenHeader
                  dateStr={lesson?.date || report.date}
                  lesson={lesson}
                  language={language}
                  lessonEndClock={lessonEndClock}
                  action={
                    lesson ? (
                      <button
                        type="button"
                        className="th5-profile-sec-link"
                        onClick={() => go(`/lessons/${lesson.id}`)}
                      >
                        {t("profileViewLessonLink")} ›
                      </button>
                    ) : null
                  }
                />
                <button
                  type="button"
                  className="th5-profile-photo-clean"
                  aria-label={t("tapToZoom")}
                  onClick={() => setLightboxIndex(index)}
                >
                  <img
                    src={thumbnailUrl(report.screenshot!)}
                    alt={t("textbookProgressPhoto")}
                    loading="lazy"
                  />
                </button>
              </article>
            );
          })}
          {photoReports.length > limit && (
            <button
              type="button"
              className="th5-chip"
              onClick={() => setLimit((n) => n + 20)}
            >
              {language === "zh"
                ? `显示更多（剩余 ${photoReports.length - limit}）`
                : `Show more (${photoReports.length - limit} remaining)`}
            </button>
          )}
        </div>
      ) : (
        <div className="th5-empty">
          <ImageIcon size={28} />
          <h3>{t("noProgressYet")}</h3>
        </div>
      )}

      <ImageLightbox
        images={lightboxIndex !== null ? lightboxImages : undefined}
        initialIndex={lightboxIndex ?? 0}
        src={lightboxIndex !== null ? lightboxImages[lightboxIndex] : null}
        alt={t("profileAllProgressTitle")}
        onClose={() => setLightboxIndex(null)}
      />
    </SubpageShell>
  );
}
