import { useState } from "react";
import { useParams } from "react-router-dom";
import { ArrowRight, ChevronRight, Users } from "lucide-react";
import {
  DEMO_TODAY,
  feedbackPeriodForDate,
  formatCutoffOption,
  formatDate,
  formatFeedbackCycleTitle,
  formatFeedbackDateShort,
  formatFeedbackDeadlineShort,
  formatStudentProgress,
  isTeacherStudentAbsent,
  requiresPostClassPhoto,
  type Lesson,
  type Student,
} from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SheetDetailShell } from "../layouts/H5Layouts";
import { H5SheetModal } from "../components/H5SheetModal";
import { ImageLightbox } from "../components/ImageLightbox";

type ProfileModal = "feedbackHistory" | "allLessons" | "allPhotos" | null;

const STUDENT_STATUS_META = {
  在读: { key: "statusActive", cls: "good" },
  待排课: { key: "statusPendingSchedule", cls: "warn" },
  停课: { key: "statusPaused", cls: "" },
  结课: { key: "statusGraduated", cls: "" },
  退费: { key: "statusRefunded", cls: "" },
} as const satisfies Record<Student["status"], { key: string; cls: string }>;

function cleanField(value?: string | null): string {
  const trimmed = value?.trim() || "";
  if (!trimmed || trimmed === "/" || trimmed === "-" || trimmed === "—") {
    return "";
  }
  return trimmed;
}

function shortMonthDay(dateStr: string): string {
  return dateStr.length >= 10 ? dateStr.slice(5).replace("-", "/") : dateStr;
}

function shortWeekday(dateStr: string, language: "zh" | "en"): string {
  return new Intl.DateTimeFormat(language === "zh" ? "zh-CN" : "en-US", {
    weekday: "short",
  }).format(new Date(`${dateStr}T12:00:00`));
}

function formatForeignExperience(
  raw: string,
  t: ReturnType<typeof useTeacherPortal>["t"],
): string {
  if (raw === "有") return t("profileExperienceYes");
  if (raw === "没有" || raw === "无") return t("profileExperienceNo");
  return raw;
}

export function StudentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const {
    teacher,
    students,
    lessons,
    reports,
    feedback,
    studentFeedbacks,
    studentCancelMinutes,
    lessonEndClock,
    language,
    go,
    t,
  } = useTeacherPortal();
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [activeModal, setActiveModal] = useState<ProfileModal>(null);

  const student = students.find((item) => item.id === id);
  if (!student) {
    return (
      <SheetDetailShell title={t("studentDetailTitle")} fallback="/students">
        <div className="th5-empty">
          <Users size={28} />
          <h3>{t("noStudentsFound")}</h3>
        </div>
      </SheetDetailShell>
    );
  }

  const currentPeriod = feedbackPeriodForDate(DEMO_TODAY);
  const currentCycleTitle = formatFeedbackCycleTitle(currentPeriod, language);
  const studentBiFeedbacks = studentFeedbacks.filter(
    (item) => item.studentId === student.id,
  );
  const currentBiFeedback = studentBiFeedbacks.find(
    (item) => item.period === currentPeriod,
  );
  const currentFeedbackMeta = currentBiFeedback
    ? formatFeedbackDateShort(currentBiFeedback.updatedAt, language)
    : formatFeedbackDeadlineShort(currentPeriod, language);
  const currentFeedbackDesc = currentBiFeedback
    ? currentBiFeedback.content.replace(/\s+/g, " ").trim()
    : t("studentFeedbackShortRule");

  const studentLessons = lessons.filter((item) => item.studentId === student.id);
  const upcomingLessons = studentLessons.filter((l) => l.status === "未开始");
  const pastLessons = studentLessons
    .filter((l) => l.status !== "未开始")
    .slice()
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  const orderedLessons = [...upcomingLessons, ...pastLessons];
  const visibleLessons = orderedLessons.slice(0, 3);
  const nextLesson = upcomingLessons[0];

  const studentReports = reports
    .filter((item) => item.studentId === student.id)
    .slice()
    .sort((a, b) => {
      const aLesson = lessons.find((l) => l.id === a.lessonId);
      const bLesson = lessons.find((l) => l.id === b.lessonId);
      return `${bLesson?.date || b.date} ${bLesson?.time || ""}`.localeCompare(
        `${aLesson?.date || a.date} ${aLesson?.time || ""}`,
      );
    });

  const photoReports = studentReports.filter((r) => Boolean(r.screenshot));
  const lightboxImages = photoReports.map((r) => r.screenshot!);
  const latestWithPhoto = photoReports[0];
  const studentFeedback = feedback.filter(
    (item) => item.studentId === student.id,
  );

  const actionLesson =
    orderedLessons.find((l) => {
      const report = reports.find((r) => r.lessonId === l.id);
      return (
        requiresPostClassPhoto(l, studentCancelMinutes) &&
        !report?.screenshot &&
        (l.status === "待确认" || l.status === "已完成")
      );
    }) ||
    pastLessons[0] ||
    orderedLessons[0];

  const formatShortDate = (dateStr: string) =>
    language === "zh" ? formatDate(dateStr) : dateStr;

  const primaryName =
    language === "en"
      ? student.englishName || student.name
      : student.chineseName || student.name;
  const rawSecondaryName =
    language === "en" ? student.chineseName || student.name : student.englishName;
  const secondaryName =
    rawSecondaryName && rawSecondaryName !== primaryName ? rawSecondaryName : "";

  const genderLabel =
    student.gender === "男"
      ? t("genderMale")
      : student.gender === "女"
        ? t("genderFemale")
        : cleanField(student.gender);

  const idLine = [
    student.id,
    genderLabel,
    student.age ? `${student.age}${t("ageUnit")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  const taughtCount = Math.max(
    studentLessons.filter((l) => l.status === "已完成" || l.status === "待确认")
      .length,
    studentReports.length,
  );
  const currentMaterial =
    cleanField(student.material) ||
    cleanField(studentReports[0]?.material) ||
    cleanField(orderedLessons[0]?.material) ||
    t("notRecorded");

  const statusMeta = STUDENT_STATUS_META[student.status];

  const experienceVal = formatForeignExperience(
    cleanField(student.foreignTeacherExperience),
    t,
  );
  const listeningVal = cleanField(student.listeningHours);
  const membershipVal = cleanField(student.membershipDuration);

  const detailItems = [
    { label: t("profileExperienceLabel"), value: experienceVal },
    { label: t("profileListeningPrefix"), value: listeningVal },
    { label: t("profileMembershipPrefix"), value: membershipVal },
    { label: t("profilePersonalityLabel"), value: cleanField(student.personality) },
    { label: t("profileInterestsLabel"), value: cleanField(student.interests) },
    { label: t("profilePreferencesLabel"), value: cleanField(student.preferences) },
    { label: t("profileGoalLabel"), value: cleanField(student.goal) },
    { label: t("profileNotesLabel"), value: cleanField(student.learningNotes) },
  ].filter((item) => Boolean(item.value));

  function lessonStatusTag(lesson: Lesson) {
    if (isTeacherStudentAbsent(lesson, studentCancelMinutes)) {
      return <span className="th5-tag warn">{t("studentAbsent")}</span>;
    }
    if (lesson.status === "已取消") {
      return <span className="th5-tag">{t("cancelled")}</span>;
    }
    if (lesson.status === "缺席") {
      return <span className="th5-tag bad">{t("teacherAbsent")}</span>;
    }
    const report = reports.find((r) => r.lessonId === lesson.id);
    if (requiresPostClassPhoto(lesson, studentCancelMinutes)) {
      if (report?.screenshot) {
        return <span className="th5-tag good">{t("photoUploaded")}</span>;
      }
      if (lesson.status === "待确认" || lesson.status === "已完成") {
        return <span className="th5-tag warn">{t("needsPhoto")}</span>;
      }
    }
    if (lesson.status === "已完成") {
      return <span className="th5-tag good">{t("completed")}</span>;
    }
    if (lesson.status === "待确认") {
      return <span className="th5-tag warn">{t("pendingBadge")}</span>;
    }
    return <span className="th5-tag info">{t("upcoming")}</span>;
  }

  function renderLessonRow(lesson: Lesson, closeModalOnSelect = false) {
    return (
      <button
        key={lesson.id}
        type="button"
        className="th5-profile-list-row"
        onClick={() => {
          if (closeModalOnSelect) setActiveModal(null);
          go(`/lessons/${lesson.id}`);
        }}
      >
        <div className="th5-profile-row-when">
          <span className="th5-profile-row-date">
            {shortMonthDay(lesson.date)}
          </span>
          <span className="th5-profile-row-day">
            {shortWeekday(lesson.date, language)}
          </span>
          <span className="th5-profile-row-time">
            {lesson.time} – {lessonEndClock(lesson.time, lesson.duration)}
          </span>
        </div>
        {lessonStatusTag(lesson)}
        <ChevronRight size={15} aria-hidden="true" />
      </button>
    );
  }

  const latestPhotoLesson = latestWithPhoto
    ? lessons.find((l) => l.id === latestWithPhoto.lessonId)
    : undefined;

  return (
    <SheetDetailShell title={t("studentDetailTitle")} fallback="/students">
      {/* 1. Profile Hero Card */}
      <div className="th5-profile-card th5-profile-hero">
        <div className="th5-profile-top">
          <Avatar name={primaryName} size={54} />
          <div className="th5-grow">
            <div className="th5-profile-name-row">
              <div className="th5-profile-name">
                <h2>{primaryName}</h2>
                {secondaryName ? (
                  <span className="th5-profile-subname">{secondaryName}</span>
                ) : null}
              </div>
              <span className={`th5-tag ${statusMeta.cls}`}>
                {t(statusMeta.key)}
              </span>
            </div>
            {idLine ? <p className="th5-profile-idline">{idLine}</p> : null}
          </div>
        </div>
      </div>

      <div className="th5-profile-metrics">
        <div className="th5-profile-metric">
          <span>{t("profileTextbookLabel")}</span>
          <strong>{currentMaterial}</strong>
        </div>
        <div className="th5-profile-metric">
          <span>{t("profileTaughtLabel")}</span>
          <strong>
            {taughtCount}
            {t("lessonsShortUnit")}
          </strong>
        </div>
        {nextLesson ? (
          <button
            type="button"
            className="th5-profile-metric th5-profile-metric-btn"
            onClick={() => go(`/lessons/${nextLesson.id}`)}
          >
            <span>{t("profileNextLessonLabel")}</span>
            <strong>
              {shortMonthDay(nextLesson.date)} {nextLesson.time} ›
            </strong>
          </button>
        ) : (
          <div className="th5-profile-metric">
            <span>{t("profileNextLessonLabel")}</span>
            <strong>{t("profileScheduleTbd")}</strong>
          </div>
        )}
      </div>

      {/* 2. Bi-monthly Student Feedback Section */}
      <div className="th5-sectionhead">
        <h2>{t("studentFeedbackSectionTitle")}</h2>
        <button
          type="button"
          className="th5-profile-sec-link"
          onClick={() => setActiveModal("feedbackHistory")}
        >
          {t("profileHistoryLabel")}
          {studentBiFeedbacks.length > 0 ? ` (${studentBiFeedbacks.length})` : ""} ›
        </button>
      </div>

      <div
        className={`th5-profile-fb-card ${currentBiFeedback ? "is-submitted" : ""}`}
      >
        <div className="th5-profile-fb-top">
          <span className="th5-profile-fb-status">
            <i className="th5-profile-fb-dot" aria-hidden="true" />
            {currentBiFeedback
              ? t("studentFeedbackCardSubmitted")
              : t("studentFeedbackCardPending")}
          </span>
          <span className="th5-profile-fb-meta">{currentFeedbackMeta}</span>
        </div>
        <h3 className="th5-profile-fb-title">{currentCycleTitle}</h3>
        <p
          className={`th5-profile-fb-desc ${currentBiFeedback ? "is-preview" : ""}`}
        >
          {currentFeedbackDesc}
        </p>
        <button
          type="button"
          className={`th5-profile-fb-cta ${currentBiFeedback ? "is-submitted" : ""}`}
          onClick={() =>
            go(`/students/${student.id}/feedback?period=${currentPeriod}`)
          }
        >
          <span>
            {currentBiFeedback
              ? t("viewStudentFeedbackBtn")
              : t("fillStudentFeedbackBtn")}
          </span>
          <ArrowRight size={14} />
        </button>
      </div>

      {/* 3. Recent & Upcoming Lessons */}
      <div className="th5-sectionhead">
        <h2>{t("profileRecentLessonsTitle")}</h2>
        {orderedLessons.length > 3 ? (
          <button
            type="button"
            className="th5-profile-sec-link"
            onClick={() => setActiveModal("allLessons")}
          >
            {t("viewAll")} ({orderedLessons.length}) ›
          </button>
        ) : orderedLessons.length > 0 ? (
          <span className="th5-profile-sec-meta">
            {orderedLessons.length}
            {t("lessonsShortUnit")}
          </span>
        ) : null}
      </div>

      {visibleLessons.length > 0 ? (
        <div className="th5-profile-list-card">
          {visibleLessons.map((lesson) => renderLessonRow(lesson))}
        </div>
      ) : (
        <div className="th5-profile-card">
          <p className="th5-sub">{t("profileNoRecentLessons")}</p>
        </div>
      )}

      {/* 4. Latest Textbook Progress (Text on Top, Single Photo Below) */}
      <div className="th5-sectionhead">
        <h2>{t("latestTextbookProgress")}</h2>
        {studentReports.length > 0 ? (
          <button
            type="button"
            className="th5-profile-sec-link"
            onClick={() => setActiveModal("allPhotos")}
          >
            {t("viewAll")} ({studentReports.length}) ›
          </button>
        ) : null}
      </div>

      {latestWithPhoto?.screenshot ? (
        <div className="th5-profile-card th5-profile-progress-card">
          <div className="th5-profile-progress-head">
            <div>
              <h3>
                {latestWithPhoto.material}
                {latestWithPhoto.to
                  ? ` · ${formatStudentProgress(latestWithPhoto.to)}`
                  : ""}
              </h3>
              <p className="th5-caption">
                {formatShortDate(
                  latestPhotoLesson?.date || latestWithPhoto.date,
                )}
                {latestPhotoLesson?.time ? ` ${latestPhotoLesson.time}` : ""}
                {teacher?.name ? ` · ${teacher.name}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="th5-profile-photo-clean"
            aria-label={t("tapToZoom")}
            onClick={() => setLightboxIndex(0)}
          >
            <img
              src={latestWithPhoto.screenshot}
              alt={t("latestTextbookProgress")}
            />
          </button>
        </div>
      ) : (
        <div className="th5-profile-card th5-profile-progress-card">
          <div className="th5-profile-progress-head">
            <div>
              <h3>
                {studentReports[0]
                  ? `${studentReports[0].material}${
                      studentReports[0].to
                        ? ` · ${formatStudentProgress(studentReports[0].to)}`
                        : ""
                    }`
                  : currentMaterial}
              </h3>
              <p className="th5-sub">
                {studentReports[0]
                  ? formatShortDate(studentReports[0].date)
                  : t("profileNoProgressPhotoHint")}
              </p>
            </div>
          </div>
          {actionLesson ? (
            <button
              type="button"
              className="th5-plainlink th5-profile-inline-link"
              onClick={() => go(`/lessons/${actionLesson.id}`)}
            >
              {t("profileGoLatestLesson")} ›
            </button>
          ) : null}
        </div>
      )}

      {/* 5. Learning Profile & Preferences */}
      {detailItems.length > 0 ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("learningTraitsTitle")}</h2>
          </div>
          <div className="th5-profile-card">
            <div className="th5-profile-detail-list">
              {detailItems.map((item) => (
                <div key={item.label} className="th5-profile-detail-item">
                  <span>{item.label}</span>
                  <p>{item.value}</p>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}

      {/* 6. Parent Teaching Reviews */}
      <div className="th5-sectionhead">
        <h2>{t("learningFeedbackHeading")}</h2>
      </div>
      {studentFeedback.length > 0 ? (
        <div className="th5-profile-card th5-profile-review-card">
          {studentFeedback.map((fb) => (
            <div key={fb.id} className="th5-profile-review-row">
              <div className="th5-spread">
                <span
                  className={`th5-tag ${
                    fb.rating === "好评" ? "good" : "warn"
                  }`}
                >
                  {fb.rating}
                </span>
                <small className="th5-muted">{fb.date}</small>
              </div>
              <p className="th5-quote">{fb.content}</p>
            </div>
          ))}
        </div>
      ) : (
        <div className="th5-profile-card">
          <p className="th5-sub">{t("noReviewedFeedbackYet")}</p>
        </div>
      )}

      {/* Feedback History Sheet Modal */}
      <H5SheetModal
        open={activeModal === "feedbackHistory"}
        title={t("profileFeedbackHistoryTitle")}
        onClose={() => setActiveModal(null)}
      >
        {studentBiFeedbacks.length > 0 ? (
          <div className="th5-stack">
            {studentBiFeedbacks.map((sf) => (
              <article key={sf.id} className="th5-profile-modal-card">
                <div className="th5-spread">
                  <strong>{formatCutoffOption(sf.period, language)}</strong>
                  <span className="th5-tag good">
                    {sf.wordCount} {t("studentFeedbackWordsUnit")}
                  </span>
                </div>
                <small className="th5-caption">
                  {sf.tutorName}
                  {sf.office ? ` · ${sf.office}` : ""} ·{" "}
                  {sf.updatedAt.slice(0, 10)}
                </small>
                <p className="th5-profile-modal-text">{sf.content}</p>
                <button
                  type="button"
                  className="th5-plainlink th5-profile-inline-link"
                  onClick={() => {
                    setActiveModal(null);
                    go(`/students/${student.id}/feedback?period=${sf.period}`);
                  }}
                >
                  {t("viewStudentFeedbackBtn")} ›
                </button>
              </article>
            ))}
          </div>
        ) : (
          <p className="th5-sub">{t("studentFeedbackHistoryEmpty")}</p>
        )}
      </H5SheetModal>

      {/* All Lessons Sheet Modal */}
      <H5SheetModal
        open={activeModal === "allLessons"}
        title={t("profileAllLessonsTitle")}
        onClose={() => setActiveModal(null)}
      >
        {orderedLessons.length > 0 ? (
          <div className="th5-profile-list-card">
            {orderedLessons.map((lesson) => renderLessonRow(lesson, true))}
          </div>
        ) : (
          <p className="th5-sub">{t("profileNoRecentLessons")}</p>
        )}
      </H5SheetModal>

      {/* All Textbook Progress Sheet Modal */}
      <H5SheetModal
        open={activeModal === "allPhotos"}
        title={t("profileAllProgressTitle")}
        onClose={() => setActiveModal(null)}
      >
        {studentReports.length > 0 ? (
          <div className="th5-stack">
            {studentReports.map((report) => {
              const lesson = lessons.find((item) => item.id === report.lessonId);
              const photoIdx = report.screenshot
                ? lightboxImages.indexOf(report.screenshot)
                : -1;
              return (
                <article key={report.id} className="th5-profile-modal-card">
                  <div className="th5-profile-progress-head">
                    <div>
                      <h3>
                        {report.material}
                        {report.to
                          ? ` · ${formatStudentProgress(report.to)}`
                          : ""}
                      </h3>
                      <p className="th5-caption">
                        {formatShortDate(lesson?.date || report.date)}
                        {lesson?.time ? ` ${lesson.time}` : ""}
                        {teacher?.name ? ` · ${teacher.name}` : ""}
                      </p>
                    </div>
                  </div>
                  {report.screenshot ? (
                    <button
                      type="button"
                      className="th5-profile-photo-clean"
                      aria-label={t("tapToZoom")}
                      onClick={() =>
                        setLightboxIndex(photoIdx >= 0 ? photoIdx : 0)
                      }
                    >
                      <img src={report.screenshot} alt={report.material} />
                    </button>
                  ) : null}
                  {lesson ? (
                    <button
                      type="button"
                      className="th5-plainlink th5-profile-inline-link"
                      onClick={() => {
                        setActiveModal(null);
                        go(`/lessons/${lesson.id}`);
                      }}
                    >
                      {t("view")} ›
                    </button>
                  ) : null}
                </article>
              );
            })}
          </div>
        ) : (
          <p className="th5-sub">{t("noProgressYet")}</p>
        )}
      </H5SheetModal>

      {/* Lightbox rendered last so z-index: 60 overlays any active sheet modal */}
      <ImageLightbox
        images={lightboxIndex !== null ? lightboxImages : undefined}
        initialIndex={lightboxIndex ?? 0}
        src={lightboxIndex !== null ? lightboxImages[lightboxIndex] : null}
        alt={t("latestTextbookProgress")}
        onClose={() => setLightboxIndex(null)}
      />
    </SheetDetailShell>
  );
}
