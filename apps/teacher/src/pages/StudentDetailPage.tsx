import { useState } from "react";
import { useParams } from "react-router-dom";
import { Expand, Image as ImageIcon, Users } from "lucide-react";
import { formatDate, formatStudentProgress } from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SheetDetailShell } from "../layouts/H5Layouts";
import { ImageLightbox } from "../components/ImageLightbox";

export function StudentDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { teacher, students, lessons, reports, feedback, language, go, t } =
    useTeacherPortal();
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

  const formatShortDate = (dateStr: string) =>
    language === "zh" ? formatDate(dateStr) : dateStr;

  const traits = [
    student.preferences,
    student.interests,
    student.goal,
  ].filter(Boolean);

  return (
    <SheetDetailShell title={t("studentDetailTitle")} fallback="/students">
      <div className="th5-profilecard th5-peach">
        <Avatar name={student.name} size={54} />
        <div>
          <h2>{student.name}</h2>
          <p className="th5-sub">
            {student.id}
            {student.age ? `　·　${student.age}${t("ageUnit")}` : ""}
            {student.level ? `　·　${student.level}` : ""}
          </p>
        </div>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("latestTextbookProgress")}</h2>
        {latestWithPhoto ? (
          <span className="th5-tag good">{t("latestTag")}</span>
        ) : null}
      </div>

      {latestWithPhoto?.screenshot ? (
        <>
          <button
            type="button"
            className="th5-photo"
            onClick={() => setLightboxIndex(0)}
          >
            <img
              src={latestWithPhoto.screenshot}
              alt={t("latestTextbookProgress")}
            />
            <span className="th5-enlarge" aria-hidden="true">
              <Expand size={16} />
            </span>
          </button>
          <h3 className="th5-spaced">
            {latestWithPhoto.material}
            {latestWithPhoto.to
              ? ` · ${formatStudentProgress(latestWithPhoto.to)}`
              : ""}
          </h3>
          <p className="th5-sub">
            {teacher?.name || ""}　·　{formatShortDate(latestWithPhoto.date)}
          </p>
          {latestWithPhoto.comment ? (
            <p className="th5-sub">{latestWithPhoto.comment}</p>
          ) : null}
        </>
      ) : studentReports[0] ? (
        <div className="th5-block th5-peach">
          <h3>
            {studentReports[0].material}
            {studentReports[0].to
              ? ` · ${formatStudentProgress(studentReports[0].to)}`
              : ""}
          </h3>
          <p className="th5-sub">
            {formatShortDate(studentReports[0].date)}
            {studentReports[0].comment ? ` · ${studentReports[0].comment}` : ""}
          </p>
        </div>
      ) : (
        <div className="th5-empty">
          <ImageIcon size={28} />
          <p className="th5-sub">{t("noProgressYet")}</p>
        </div>
      )}

      {studentReports.length > 0 ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("lessonJournalTitle")}</h2>
          </div>

          <div className="th5-story">
            {studentReports.map((report) => {
              const l = lessons.find((item) => item.id === report.lessonId);
              const photoIdx = report.screenshot
                ? lightboxImages.indexOf(report.screenshot)
                : -1;
              return (
                <article key={report.id}>
                  <header className="th5-spread">
                    <span>
                      {formatShortDate(l?.date || report.date)}
                      {l?.time ? ` · ${l.time}` : ""}
                      {teacher?.name ? ` · ${teacher.name}` : ""}
                    </span>
                    {l ? (
                      <button
                        type="button"
                        className="th5-plainlink"
                        style={{ minHeight: 24 }}
                        onClick={() => go(`/lessons/${l.id}`)}
                      >
                        {t("view")} ›
                      </button>
                    ) : null}
                  </header>

                  {report.screenshot ? (
                    <button
                      type="button"
                      className="th5-photo"
                      onClick={() =>
                        setLightboxIndex(photoIdx >= 0 ? photoIdx : 0)
                      }
                    >
                      <img src={report.screenshot} alt={report.material} />
                      <span className="th5-enlarge" aria-hidden="true">
                        <Expand size={16} />
                      </span>
                    </button>
                  ) : null}

                  <p className="th5-sub" style={{ marginTop: 6 }}>
                    {report.rating
                      ? `${"★".repeat(report.rating)}${"☆".repeat(Math.max(0, 5 - report.rating))}　`
                      : ""}
                    {report.to ? `${formatStudentProgress(report.to)}　` : ""}
                    {report.comment || report.material}
                  </p>
                </article>
              );
            })}
          </div>
        </>
      ) : null}

      {traits.length > 0 ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("learningTraitsTitle")}</h2>
          </div>
          <div className="th5-block th5-peach th5-stack">
            {traits.map((line, i) => (
              <p key={i} className="th5-sub">
                {line}
              </p>
            ))}
          </div>
        </>
      ) : null}

      <div className="th5-sectionhead">
        <h2>{t("learningFeedbackHeading")}</h2>
      </div>
      {studentFeedback.length > 0 ? (
        <div className="th5-stack">
          {studentFeedback.map((fb) => (
            <div key={fb.id} className="th5-block th5-peach">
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
        <p className="th5-sub">{t("noReviewedFeedbackYet")}</p>
      )}

      <ImageLightbox
        images={lightboxImages}
        initialIndex={lightboxIndex ?? 0}
        src={lightboxIndex !== null ? lightboxImages[lightboxIndex] : null}
        alt={t("latestTextbookProgress")}
        onClose={() => setLightboxIndex(null)}
      />
    </SheetDetailShell>
  );
}
