import { useState } from "react";
import { useParams } from "react-router-dom";
import { ArrowRight, Users } from "lucide-react";
import {
  DEMO_TODAY,
  feedbackPeriodForDate,
  formatFeedbackCycleTitle,
  formatFeedbackDateShort,
  formatFeedbackDeadlineShort,
  requiresPostClassPhoto,
  studentSurveyDetails,
  type Student,
} from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SheetDetailShell } from "../layouts/H5Layouts";
import { ImageLightbox } from "../components/ImageLightbox";
import {
  ProgressWhenHeader,
  shortMonthDay,
  StudentLessonRow,
} from "./StudentSubpages";
import { formatCountUnit, localizeFeedbackRating } from "../utils";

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

  const ageGroupText = studentSurveyDetails(student).ageGroup;
  const ageLabel = ageGroupText
    ? language === "en"
      ? ageGroupText
          .replace(/幼儿/g, "Young child")
          .replace(/少儿/g, "Child")
          .replace(/大童/g, "Older child")
          .replace(/岁/g, " yrs")
      : ageGroupText
    : student.age
      ? `${student.age}${t("ageUnit")}`
      : "";

  const idLine = [
    student.id,
    genderLabel,
    ageLabel,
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
            {formatCountUnit(
              taughtCount,
              language,
              t("lessonsShortUnit"),
              "lesson",
              "lessons",
            )}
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
          onClick={() => go(`/students/${student.id}/feedbacks`)}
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
            onClick={() => go(`/students/${student.id}/lessons`)}
          >
            {t("viewAll")} ({orderedLessons.length}) ›
          </button>
        ) : orderedLessons.length > 0 ? (
          <span className="th5-profile-sec-meta">
            {formatCountUnit(
              orderedLessons.length,
              language,
              t("lessonsShortUnit"),
              "lesson",
              "lessons",
            )}
          </span>
        ) : null}
      </div>

      {visibleLessons.length > 0 ? (
        <div className="th5-profile-list-card">
          {visibleLessons.map((lesson) => (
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
      ) : (
        <div className="th5-profile-card">
          <p className="th5-sub">{t("profileNoRecentLessons")}</p>
        </div>
      )}

      {/* 4. Latest Textbook Progress (Text on Top, Single Photo Below) */}
      <div className="th5-sectionhead">
        <h2>{t("latestTextbookProgress")}</h2>
        {photoReports.length > 0 ? (
          <button
            type="button"
            className="th5-profile-sec-link"
            onClick={() => go(`/students/${student.id}/progress`)}
          >
            {t("viewAll")} ({photoReports.length}) ›
          </button>
        ) : null}
      </div>

      {latestWithPhoto?.screenshot ? (
        <div className="th5-profile-card th5-profile-progress-card">
          <ProgressWhenHeader
            dateStr={latestPhotoLesson?.date || latestWithPhoto.date}
            lesson={latestPhotoLesson}
            language={language}
            lessonEndClock={lessonEndClock}
          />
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
          <p className="th5-sub">{t("profileNoProgressPhotoHint")}</p>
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
                    fb.rating === "好评"
                      ? "good"
                      : fb.rating === "差评"
                        ? "warn"
                        : "info"
                  }`}
                >
                  {localizeFeedbackRating(fb.rating, language)}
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

      {/* Lightbox rendered last so z-index: 60 overlays content cleanly */}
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
