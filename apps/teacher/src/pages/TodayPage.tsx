import { useState } from "react";
import {
  Camera,
  CheckCheck,
  ChevronRight,
  Megaphone,
  Sun,
} from "lucide-react";
import {
  DEMO_TODAY,
  formatDate,
  requiresPostClassPhoto,
} from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";
import { CheckInCard } from "../components/CheckInCard";
import { LessonTimeline } from "../components/LessonTimeline";
import { H5SheetModal } from "../components/H5SheetModal";

export function TodayPage() {
  const {
    teacher,
    lessons,
    students,
    announcements,
    pendingLessons,
    studentCancelMinutes,
    language,
    go,
    t,
  } = useTeacherPortal();

  const [pendingOpen, setPendingOpen] = useState(false);
  const [noticeOpen, setNoticeOpen] = useState(false);

  const todayLessons = lessons.filter(
    (item) => item.date === DEMO_TODAY && item.status !== "已取消",
  );
  const photoPendingLessons = pendingLessons.filter((lesson) =>
    requiresPostClassPhoto(lesson, studentCancelMinutes),
  );
  const quickPendingList = photoPendingLessons.length
    ? photoPendingLessons
    : pendingLessons;
  const hasPhotoPending = photoPendingLessons.length > 0;

  return (
    <TabShell title={t("tabToday")}>
      <div className="th5-todayLead">
        <div>
          <p className="th5-greet">
            {t("greetingPrefix")}
            {teacher?.name || "Teacher"}
          </p>
          <div className="th5-big">
            {t("todayLessonsPre")}
            <em>{todayLessons.length}</em>
            {todayLessons.length === 1
              ? t("todayLessonsSingularPost")
              : t("todayLessonsPost")}
          </div>
        </div>
        <span className="th5-sunmark" aria-hidden="true">
          <Sun size={24} />
        </span>
      </div>

      <CheckInCard />

      <div className="th5-quick">
        {quickPendingList.length > 0 && (
          <button
            type="button"
            className="th5-peach"
            onClick={() => setPendingOpen(true)}
          >
            <span className="th5-sheeticon">
              <Camera size={18} />
            </span>
            <span>
              {hasPhotoPending
                ? t("quickPendingClose")
                : t("quickPendingReport")}
            </span>
            <strong>{quickPendingList.length}</strong>
          </button>
        )}

        <button
          type="button"
          className="th5-lav"
          onClick={() => setNoticeOpen(true)}
        >
          <span className="th5-sheeticon">
            <Megaphone size={18} />
          </span>
          <span>{t("quickNotices")}</span>
          <strong>{announcements.length}</strong>
        </button>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("todayLessonsHeading")}</h2>
        <button
          type="button"
          className="th5-section-action"
          onClick={() => go("/schedule")}
        >
          <span>{t("fullScheduleBtn")}</span>
          <ChevronRight size={15} />
        </button>
      </div>

      <LessonTimeline
        items={todayLessons}
        emptyTitle={t("noClassesScheduled")}
      />

      {/* Pending Post-Class Check-Outs / Reports Bottom Sheet */}
      <H5SheetModal
        open={pendingOpen}
        title={
          hasPhotoPending
            ? t("pendingModalTitle")
            : t("pendingReportModalTitle")
        }
        onClose={() => setPendingOpen(false)}
      >
        <div className="th5-stack">
          {quickPendingList.length ? (
            quickPendingList.map((lesson) => {
              const student = students.find((s) => s.id === lesson.studentId);
              const dateLabel =
                language === "zh" ? formatDate(lesson.date) : lesson.date;
              return (
                <button
                  key={lesson.id}
                  type="button"
                  className="th5-studentLine"
                  onClick={() => {
                    setPendingOpen(false);
                    go(`/lessons/${lesson.id}/close`);
                  }}
                >
                  <Avatar name={student?.name || lesson.studentId} size={36} />
                  <div className="th5-grow">
                    <h3>{lesson.material}</h3>
                    <small className="th5-muted">
                      {student?.name || lesson.studentId} · {dateLabel}{" "}
                      {lesson.time}
                    </small>
                  </div>
                  <ChevronRight size={16} />
                </button>
              );
            })
          ) : (
            <div className="th5-empty">
              <CheckCheck size={28} />
              <h3>{t("allLessonsClosed")}</h3>
            </div>
          )}
        </div>
      </H5SheetModal>

      {/* Announcements Bottom Sheet */}
      <H5SheetModal
        open={noticeOpen}
        title={t("systemAnnouncements")}
        onClose={() => setNoticeOpen(false)}
      >
        <div className="th5-stack">
          {announcements.length ? (
            announcements.map((item) => (
              <article key={item.id} className="th5-block th5-peach">
                <small className="th5-muted">
                  {item.publishedAt.slice(0, 10)} · {item.createdBy}
                </small>
                <h3 className="th5-spaced">{item.title}</h3>
                <p className="th5-sub th5-spaced">{item.body}</p>
              </article>
            ))
          ) : (
            <div className="th5-empty">
              <Megaphone size={28} />
              <h3>{t("noAnnouncementsYet")}</h3>
            </div>
          )}
        </div>
      </H5SheetModal>
    </TabShell>
  );
}
