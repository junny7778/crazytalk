import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  CalendarClock,
  ChevronRight,
  Coffee,
  Image as ImageIcon,
  RefreshCw,
} from "lucide-react";
import {
  canEditReportInPayPeriod,
  formatDate,
  isTeacherAbsent,
  isTeacherStudentAbsent,
  normalizeStudentLevel,
  operationsNow,
  requiresPostClassPhoto,
} from "@crazytalk/shared";
import { Avatar, useToast } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SheetDetailShell } from "../layouts/H5Layouts";
import { ImageLightbox } from "../components/ImageLightbox";
import { PhotoUploader } from "../components/PhotoUploader";
import { lessonTimePhase, unstartedLessonStatusMeta } from "../utils";

export function LessonDetailPage() {
  const { id } = useParams<{ id: string }>();
  const {
    data,
    lessons,
    students,
    reports,
    studentCancelMinutes,
    language,
    act,
    go,
    t,
    lessonEndClock,
  } = useTeacherPortal();
  const toast = useToast();

  const lesson = lessons.find((item) => item.id === id);
  const report = reports.find((item) => item.lessonId === lesson?.id);

  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const [draftPhoto, setDraftPhoto] = useState<string>(report?.screenshot ?? "");
  const [replacing, setReplacing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nowTick, setNowTick] = useState(0);

  useEffect(() => {
    setDraftPhoto(report?.screenshot ?? "");
    setReplacing(false);
  }, [lesson?.id, report?.screenshot]);

  useEffect(() => {
    if (!lesson || lesson.status !== "未开始") return;
    const nowMs = operationsNow();
    const startMs = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
    const endMs = startMs + lesson.duration * 60_000;
    const nextBoundary =
      nowMs < startMs ? startMs : nowMs < endMs ? endMs : null;
    if (nextBoundary === null) return;
    const delay = nextBoundary - nowMs;
    if (!Number.isFinite(delay) || delay <= 0 || delay > 86_400_000) return;
    const timer = window.setTimeout(() => setNowTick((n) => n + 1), delay + 500);
    return () => window.clearTimeout(timer);
  }, [lesson?.id, lesson?.status, lesson?.date, lesson?.time, lesson?.duration, nowTick]);

  if (!lesson) {
    return (
      <SheetDetailShell title={t("lessonDetailTitle")} fallback="/schedule">
        <div className="th5-empty">
          <Coffee size={28} />
          <h3>{t("noClassesOnDay")}</h3>
        </div>
      </SheetDetailShell>
    );
  }

  const student = students.find((item) => item.id === lesson.studentId);
  const studentAbsent = isTeacherStudentAbsent(lesson, studentCancelMinutes);
  const teacherAbsent = isTeacherAbsent(lesson);
  const needPhoto = requiresPostClassPhoto(lesson, studentCancelMinutes);
  const nonTaughtAnomaly =
    lesson.outcome?.code === "in_teacher_early" ||
    lesson.outcome?.code === "in_teacher_network" ||
    lesson.outcome?.code === "in_teacher_material" ||
    lesson.outcome?.code === "in_both_absent" ||
    lesson.outcome?.code === "post_error_student_notified" ||
    lesson.outcome?.code === "post_error_teacher_notified";
  const canEdit =
    canEditReportInPayPeriod(data, lesson) &&
    !studentAbsent &&
    !teacherAbsent &&
    !nonTaughtAnomaly &&
    lesson.status !== "已取消";
  const periodLocked = !canEditReportInPayPeriod(data, lesson);

  const nowMs = operationsNow();
  const timePhase = lessonTimePhase(lesson, nowMs);
  const unstartedStatus = unstartedLessonStatusMeta(lesson, nowMs);

  const statusTagInfo: { label: string; cls: string } = studentAbsent
    ? { label: t("studentAbsent"), cls: "warn" }
    : lesson.status === "已取消"
      ? { label: t("cancelled"), cls: "" }
      : teacherAbsent
        ? { label: t("teacherAbsent"), cls: "bad" }
        : lesson.outcome?.code === "in_teacher_early"
          ? { label: t("earlyLeaveBadge"), cls: "bad" }
          : lesson.outcome?.code === "in_teacher_network"
            ? { label: t("teacherNetworkBadge"), cls: "bad" }
            : lesson.outcome?.code === "in_teacher_material"
              ? { label: t("teacherMaterialBadge"), cls: "warn" }
              : needPhoto
          ? report?.screenshot
            ? { label: t("completed"), cls: "good" }
            : { label: t("needsPhoto"), cls: "warn" }
          : lesson.status === "已完成"
            ? { label: t("completed"), cls: "good" }
            : lesson.status === "待确认"
              ? { label: t("pendingBadge"), cls: "warn" }
              : lesson.leaveFlag
                ? { label: t("teacherLeaveBadge"), cls: "warn" }
                : { label: t(unstartedStatus.key), cls: unstartedStatus.cls };

  const endTime = lessonEndClock(lesson.time, lesson.duration);
  const dateLabel =
    language === "zh"
      ? `${formatDate(lesson.date)} · ${lesson.time} – ${endTime}`
      : `${lesson.date} · ${lesson.time} – ${endTime}`;

  const hasSavedPhoto = Boolean(report?.screenshot);
  const inUploadMode = canEdit && (!hasSavedPhoto || replacing);

  async function handleSubmitPhotoCheckOut() {
    if (!lesson || !canEdit || saving) return;
    if (!draftPhoto) {
      toast(t("checkOutPhotoRequired"), { tone: "error" });
      return;
    }
    setSaving(true);
    try {
      await act({
        type: "report.save",
        report: {
          lessonId: lesson.id,
          studentId: lesson.studentId,
          teacherId: lesson.teacherId,
          date: lesson.date,
          material: report?.material || lesson.material,
          from: report?.from ?? "",
          to: report?.to ?? "",
          rating: report?.rating ?? 0,
          comment: report?.comment ?? "",
          suggestedLevel: report?.suggestedLevel ?? "",
          screenshot: draftPhoto,
        },
      });
      setReplacing(false);
      toast(t("checkOutSuccess"));
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("retry"), { tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  const stickyCta = inUploadMode ? (
    <button
      type="button"
      className="th5-primary"
      disabled={saving}
      onClick={handleSubmitPhotoCheckOut}
    >
      <span>
        {saving
          ? t("saving")
          : hasSavedPhoto
            ? t("saveNewPhotoBtn")
            : t("checkOutAndUpload")}
      </span>
      <ArrowRight size={16} />
    </button>
  ) : undefined;

  let photoBlock: JSX.Element;
  if (inUploadMode) {
    photoBlock = (
      <>
        <PhotoUploader
          value={draftPhoto}
          onChange={setDraftPhoto}
          disabled={saving}
        />
        {replacing ? (
          <button
            type="button"
            className="th5-plainlink"
            onClick={() => {
              setDraftPhoto(report?.screenshot ?? "");
              setReplacing(false);
            }}
          >
            {t("cancelReplacePhoto")}
          </button>
        ) : null}
      </>
    );
  } else if (report?.screenshot) {
    photoBlock = (
      <>
        <button
          type="button"
          className="th5-photo"
          aria-label={t("tapToZoom")}
          onClick={() => setLightboxSrc(report.screenshot!)}
        >
          <img src={report.screenshot} alt={t("textbookProgressPhoto")} />
        </button>
        <p className="th5-formhint">{t("tapImageToPreviewHint")}</p>
        {canEdit ? (
          <button
            type="button"
            className="th5-outline th5-spaced"
            onClick={() => {
              setDraftPhoto(report.screenshot ?? "");
              setReplacing(true);
            }}
          >
            <RefreshCw size={15} />
            <span>{t("editPostClassReport")}</span>
          </button>
        ) : periodLocked ? (
          <p className="th5-formhint">{t("payrollLockedNotice")}</p>
        ) : null}
      </>
    );
  } else {
    const isUnstartedStatus =
      lesson.status === "未开始" &&
      !studentAbsent &&
      !teacherAbsent &&
      !nonTaughtAnomaly;
    const emptyTitle = !isUnstartedStatus
      ? t("photoExemptTitle")
      : timePhase === "in_progress"
        ? t("photoInProgressTitle")
        : timePhase === "ended"
          ? t("photoEndedWaitingTitle")
          : t("photoNotStartedTitle");
    const emptyDesc = !isUnstartedStatus
      ? t("photoExemptDesc")
      : timePhase === "in_progress"
        ? t("photoInProgressDesc")
        : timePhase === "ended"
          ? t("photoEndedWaitingDesc")
          : t("photoNotStartedDesc");
    photoBlock = (
      <div className="th5-empty">
        <ImageIcon size={28} />
        <h3>{emptyTitle}</h3>
        <p className="th5-sub">{emptyDesc}</p>
      </div>
    );
  }

  return (
    <SheetDetailShell
      title={t("lessonDetailTitle")}
      fallback="/schedule"
      stickyCta={stickyCta}
    >
      {/* 1st priority: Student Card (Avatar + Name + Status -> Student Detail) */}
      {student ? (
        <button
          type="button"
          className="th5-lesson-hero th5-peach"
          onClick={() => go(`/students/${student.id}`)}
        >
          <Avatar name={student.name} size={46} />
          <div className="th5-grow">
            <div className="th5-spread">
              <h2>{student.name}</h2>
              <span className={`th5-tag ${statusTagInfo.cls}`}>
                {statusTagInfo.label}
              </span>
            </div>
            <p className="th5-sub">
              {normalizeStudentLevel(student.level) ? `${normalizeStudentLevel(student.level)} · ` : ""}
              {student.id}
            </p>
          </div>
          <ChevronRight size={18} />
        </button>
      ) : (
        <div className="th5-spread">
          <h2>{lesson.studentId}</h2>
          <span className={`th5-tag ${statusTagInfo.cls}`}>
            {statusTagInfo.label}
          </span>
        </div>
      )}

      {/* 2nd priority: Date/Time + Textbook */}
      <div className="th5-lesson-meta">
        <div className="th5-withicon">
          <CalendarClock size={15} />
          <span>{dateLabel}</span>
        </div>
        <div className="th5-withicon">
          <BookOpen size={15} />
          <strong>{report?.material || lesson.material}</strong>
        </div>
      </div>

      {/* 3rd block: Classroom Time */}
      <div className="th5-sectionhead">
        <h2>{t("classroomTimeTitle")}</h2>
      </div>

      <div className="th5-kv">
        <div>
          <span>{t("scheduledTimeLabel")}</span>
          <b>
            {lesson.time} – {endTime}
          </b>
        </div>
        <div>
          <span>{t("enterTimeLabel")}</span>
          <b>{lesson.teacherIn || t("notRecorded")}</b>
        </div>
        <div>
          <span>{t("exitTimeLabel")}</span>
          <b>{lesson.teacherOut || t("notRecorded")}</b>
        </div>
      </div>

      {/* 4th block: Single Integrated Post-Class Photo Check-Out */}
      <div className="th5-sectionhead">
        <h2>{t("textbookProgressPhoto")}</h2>
      </div>

      {photoBlock}

      <ImageLightbox
        src={lightboxSrc}
        alt={t("textbookProgressPhoto")}
        onClose={() => setLightboxSrc(null)}
      />
    </SheetDetailShell>
  );
}
