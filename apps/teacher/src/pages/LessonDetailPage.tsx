import { useState } from "react";
import { useParams } from "react-router-dom";
import {
  ArrowRight,
  ChevronRight,
  Coffee,
  Expand,
  Image as ImageIcon,
  ImagePlus,
} from "lucide-react";
import {
  canEditReportInPayPeriod,
  formatDate,
  isTeacherStudentAbsent,
  requiresPostClassPhoto,
} from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SheetDetailShell } from "../layouts/H5Layouts";
import { ImageLightbox } from "../components/ImageLightbox";

export function LessonDetailPage() {
  const { id } = useParams<{ id: string }>();
  const {
    data,
    lessons,
    students,
    reports,
    studentCancelMinutes,
    language,
    go,
    t,
    lessonEndClock,
  } = useTeacherPortal();

  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);
  const lesson = lessons.find((item) => item.id === id);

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
  const report = reports.find((item) => item.lessonId === lesson.id);
  const studentAbsent = isTeacherStudentAbsent(lesson, studentCancelMinutes);
  const needPhoto = requiresPostClassPhoto(lesson, studentCancelMinutes);
  const canEdit =
    canEditReportInPayPeriod(data, lesson) &&
    !studentAbsent &&
    lesson.status !== "已取消" &&
    lesson.status !== "缺席";
  const periodLocked = !canEditReportInPayPeriod(data, lesson);

  const statusTagInfo: { label: string; cls: string } = studentAbsent
    ? { label: t("studentAbsent"), cls: "warn" }
    : lesson.status === "已取消"
      ? { label: t("cancelled"), cls: "" }
      : lesson.status === "缺席"
        ? { label: t("teacherAbsent"), cls: "bad" }
        : needPhoto
          ? report?.screenshot
            ? { label: t("completed"), cls: "good" }
            : { label: t("needsPhoto"), cls: "warn" }
          : lesson.status === "已完成"
            ? { label: t("completed"), cls: "good" }
            : lesson.status === "待确认"
              ? { label: t("pendingBadge"), cls: "warn" }
              : { label: t("upcoming"), cls: "info" };

  const endTime = lessonEndClock(lesson.time, lesson.duration);
  const dateLabel =
    language === "zh"
      ? `${formatDate(lesson.date)}　·　${lesson.time} – ${endTime}`
      : `${lesson.date}　·　${lesson.time} – ${endTime}`;

  const stickyCta = canEdit ? (
    <button
      type="button"
      className="th5-primary"
      onClick={() => go(`/lessons/${lesson.id}/close`)}
    >
      <span>
        {report
          ? t("editPostClassReport")
          : needPhoto
            ? t("checkOutAndUpload")
            : t("fillPostClassReport")}
      </span>
      <ArrowRight size={16} />
    </button>
  ) : undefined;

  let photoBlock: JSX.Element;
  if (report?.screenshot) {
    photoBlock = (
      <>
        <button
          type="button"
          className="th5-photo"
          onClick={() => setLightboxSrc(report.screenshot!)}
        >
          <img src={report.screenshot} alt={t("textbookProgressPhoto")} />
          <span className="th5-enlarge" aria-hidden="true">
            <Expand size={16} />
          </span>
        </button>
        {periodLocked ? (
          <p className="th5-formhint">{t("payrollLockedNotice")}</p>
        ) : null}
      </>
    );
  } else if (needPhoto && canEdit) {
    photoBlock = (
      <button
        type="button"
        className="th5-upload"
        onClick={() => go(`/lessons/${lesson.id}/close`)}
      >
        <ImagePlus size={28} />
        <b>{t("photoUploadPromptTitle")}</b>
        <small>{t("photoUploadPromptDesc")}</small>
      </button>
    );
  } else if (canEdit) {
    photoBlock = (
      <button
        type="button"
        className="th5-upload"
        onClick={() => go(`/lessons/${lesson.id}/close`)}
      >
        <ImagePlus size={28} />
        <b>{t("photoOptionalPromptTitle")}</b>
        <small>{t("photoOptionalPromptDesc")}</small>
      </button>
    );
  } else {
    const isUpcoming = lesson.status === "未开始";
    photoBlock = (
      <div className="th5-empty">
        <ImageIcon size={28} />
        <h3>
          {isUpcoming ? t("photoNotStartedTitle") : t("photoExemptTitle")}
        </h3>
        <p className="th5-sub">
          {isUpcoming ? t("photoNotStartedDesc") : t("photoExemptDesc")}
        </p>
      </div>
    );
  }

  return (
    <SheetDetailShell
      title={t("lessonDetailTitle")}
      fallback="/schedule"
      stickyCta={stickyCta}
    >
      <div className="th5-summarytitle">
        <p className="th5-kicker">{dateLabel}</p>
        <h1>{report?.material || lesson.material}</h1>
        <span className={`th5-tag ${statusTagInfo.cls}`}>
          {statusTagInfo.label}
        </span>
      </div>

      {student ? (
        <button
          type="button"
          className="th5-studentLine"
          onClick={() => go(`/students/${student.id}`)}
        >
          <Avatar name={student.name} size={38} />
          <strong>{student.name}</strong>
          <ChevronRight size={17} />
        </button>
      ) : null}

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
