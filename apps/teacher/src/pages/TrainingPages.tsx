import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  CirclePlay,
  ClipboardList,
  ExternalLink,
  FileText,
  GraduationCap,
  Headphones,
  Maximize2,
  Mic,
} from "lucide-react";
import { useToast } from "@crazytalk/ui";
import type { TrainingMaterial } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { SheetDetailShell, SubpageShell } from "../layouts/H5Layouts";
import { TrainingMaterialViewer } from "../components/TrainingMaterialViewer";
import { formatCountUnit } from "../utils";

export function TrainingListPage() {
  const { trainingCourses, trainingAttempts, language, go, t } =
    useTeacherPortal();

  const requiredCourses = trainingCourses.filter((c) => c.required);
  const optionalCourses = trainingCourses.filter((c) => !c.required);
  const completedRequired = requiredCourses.filter((c) =>
    trainingAttempts.some((a) => a.courseId === c.id && a.passed),
  ).length;
  const pct = requiredCourses.length
    ? Math.round((completedRequired / requiredCourses.length) * 100)
    : 100;

  const courseIcon = (idx: number) =>
    idx % 2 === 0 ? <Mic size={28} /> : <Headphones size={28} />;

  return (
    <SubpageShell title={t("trainingTitle")} fallback="/me">
      <div className="th5-block th5-peach">
        <div className="th5-spread">
          <h3>{t("trainingProgressLabel")}</h3>
          <span className="th5-tag warn">{pct}%</span>
        </div>
        <div className="th5-big th5-spaced">
          {completedRequired}{" "}
          <small>
            / {requiredCourses.length}　{t("passedWord")}
          </small>
        </div>
        <div className="th5-progress">
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("requiredCoursesHeading")}</h2>
      </div>

      <div className="th5-stack">
        {requiredCourses.map((course, idx) => {
          const attempts = trainingAttempts.filter(
            (a) => a.courseId === course.id,
          );
          const passed = attempts.some((a) => a.passed);
          const bestScore = attempts.length
            ? Math.max(...attempts.map((a) => a.score))
            : null;

          return (
            <button
              key={course.id}
              type="button"
              className={`th5-kitcard ${passed ? "th5-mint" : "th5-lav"}`}
              onClick={() => go(`/me/training/${course.id}`)}
            >
              <span className="th5-iconbox">{courseIcon(idx)}</span>
              <div className="th5-grow">
                <span className={`th5-tag ${passed ? "good" : "warn"}`}>
                  {passed
                    ? `${t("trainingPassedBadge")}${bestScore !== null ? ` · ${bestScore}` : ""}`
                    : t("trainingPendingBadge")}
                </span>
                <h3>{course.title}</h3>
                <small className="th5-muted">
                  {formatCountUnit(
                    course.questions.length,
                    language,
                    t("questionsUnit"),
                    "question",
                    "questions",
                  )}
                </small>
              </div>
              <ChevronRight size={16} />
            </button>
          );
        })}
      </div>

      {optionalCourses.length > 0 ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("optionalCoursesHeading")}</h2>
          </div>
          <div className="th5-stack">
            {optionalCourses.map((course) => {
              const attempts = trainingAttempts.filter(
                (a) => a.courseId === course.id,
              );
              const passed = attempts.some((a) => a.passed);
              const bestScore = attempts.length
                ? Math.max(...attempts.map((a) => a.score))
                : null;

              return (
                <button
                  key={course.id}
                  type="button"
                  className={`th5-kitcard ${passed ? "th5-mint" : "th5-sand"}`}
                  onClick={() => go(`/me/training/${course.id}`)}
                >
                  <span className="th5-iconbox">
                    <GraduationCap size={26} />
                  </span>
                  <div className="th5-grow">
                    <span className={`th5-tag ${passed ? "good" : ""}`}>
                      {passed
                        ? `${t("trainingPassedBadge")}${bestScore !== null ? ` · ${bestScore}` : ""}`
                        : t("trainingOptionalBadge")}
                    </span>
                    <h3>{course.title}</h3>
                    <small className="th5-muted">
                      {formatCountUnit(
                        course.questions.length,
                        language,
                        t("questionsUnit"),
                        "question",
                        "questions",
                      )}
                    </small>
                  </div>
                  <ChevronRight size={16} />
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </SubpageShell>
  );
}

export function TrainingDetailPage() {
  const { courseId } = useParams<{ courseId: string }>();
  const {
    teacher,
    trainingCourses,
    trainingAttempts,
    language,
    act,
    t,
  } = useTeacherPortal();
  const toast = useToast();

  const course = trainingCourses.find((c) => c.id === courseId);
  const [answers, setAnswers] = useState<Record<string, number[]>>({});
  const [submitting, setSubmitting] = useState(false);
  const [retaking, setRetaking] = useState(false);
  const [previewMaterial, setPreviewMaterial] =
    useState<TrainingMaterial | null>(null);

  useEffect(() => {
    setAnswers({});
    setRetaking(false);
    setPreviewMaterial(null);
  }, [courseId]);

  if (!course) {
    return (
      <SheetDetailShell title={t("trainingDetailTitle")} fallback="/me/training">
        <div className="th5-empty">
          <GraduationCap size={28} />
          <h3>{t("trainingPendingBadge")}</h3>
        </div>
      </SheetDetailShell>
    );
  }

  const courseAttempts = trainingAttempts.filter(
    (a) => a.courseId === course.id,
  );
  const latestAttempt = courseAttempts[0];
  const showingResult = Boolean(latestAttempt) && !retaking;

  function selectOption(questionId: string, idx: number, multi: boolean) {
    setAnswers((prev) => {
      const current = prev[questionId] ?? [];
      if (!multi) return { ...prev, [questionId]: [idx] };
      const exists = current.includes(idx);
      return {
        ...prev,
        [questionId]: exists
          ? current.filter((v) => v !== idx)
          : [...current, idx],
      };
    });
  }

  async function submitOrRetake() {
    if (!course || submitting) return;
    if (showingResult) {
      setAnswers({});
      setRetaking(true);
      return;
    }
    if (!teacher) return;
    if (course.questions.some((q) => !(answers[q.id]?.length > 0))) {
      toast(t("quizAnswerAllPrompt"));
      return;
    }
    setSubmitting(true);
    try {
      await act({
        type: "training.attempt.submit",
        courseId: course.id,
        teacherId: teacher.id,
        answers,
      });
      setRetaking(false);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("retry"));
    } finally {
      setSubmitting(false);
    }
  }

  function openMaterial(mat: TrainingMaterial) {
    setPreviewMaterial(mat);
  }

  const stickyCta =
    course.questions.length > 0 ? (
      <button
        type="button"
        className="th5-primary"
        disabled={submitting}
        onClick={submitOrRetake}
      >
        <span>
          {submitting
            ? t("saving")
            : showingResult
              ? t("retakeQuizBtn")
              : t("submitQuizBtn")}
        </span>
        <ArrowRight size={16} />
      </button>
    ) : undefined;

  return (
    <SheetDetailShell
      title={t("trainingDetailTitle")}
      fallback="/me/training"
      stickyCta={stickyCta}
    >
      <div className="th5-titleblock">
        <p className="th5-kicker">
          {course.required
            ? t("trainingRequiredBadge")
            : t("trainingOptionalBadge")}
        </p>
        <h1>{course.title}</h1>
      </div>
      <p className="th5-sub">
        {course.summary}　·　{t("passScoreWord")}
        {course.passScore}
      </p>

      {course.materials.length > 0 ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("trainingMaterialsTitle")}</h2>
          </div>
          <div className="th5-stack">
            {course.materials.map((mat) => (
              <button
                key={mat.id}
                type="button"
                className="th5-file"
                onClick={() => openMaterial(mat)}
              >
                <span
                  className={`th5-sheeticon ${
                    mat.kind === "video" ? "lav" : ""
                  }`}
                >
                  {mat.kind === "video" ? (
                    <CirclePlay size={18} />
                  ) : mat.kind === "doc" ? (
                    <ClipboardList size={18} />
                  ) : (
                    <FileText size={18} />
                  )}
                </span>
                <div className="th5-grow">
                  <strong>{mat.title}</strong>
                  <small>
                    {mat.kind.toUpperCase()}
                    {mat.sizeText ? ` · ${mat.sizeText}` : ""}
                  </small>
                </div>
                <span className="th5-fileact" aria-hidden="true">
                  {mat.kind === "video" ? (
                    <CirclePlay size={16} />
                  ) : mat.kind === "pdf" ? (
                    <Maximize2 size={16} />
                  ) : mat.kind === "doc" ? (
                    <BookOpen size={16} />
                  ) : (
                    <ExternalLink size={16} />
                  )}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}

      {course.questions.length > 0 ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("trainingQuizTitle")}</h2>
            <small>
              {formatCountUnit(
                course.questions.length,
                language,
                t("questionsShort"),
                "question",
                "questions",
              )}
            </small>
          </div>

          {showingResult && latestAttempt ? (
            <div
              className={`th5-block ${
                latestAttempt.passed ? "th5-mint" : "th5-sand"
              }`}
            >
              <p className="th5-kicker">{t("quizResultLabel")}</p>
              <div className="th5-big">
                {latestAttempt.score} <small>/ 100</small>
              </div>
              <span
                className={`th5-tag ${latestAttempt.passed ? "good" : "warn"}`}
              >
                {latestAttempt.passed
                  ? t("quizResultPassed")
                  : t("quizResultFailed")}
              </span>
            </div>
          ) : (
            course.questions.map((q, qIdx) => {
              const selected = answers[q.id] ?? [];
              return (
                <div key={q.id} className="th5-question">
                  <div className="th5-question-head">
                    <span
                      className={`th5-q-type ${q.multi ? "multi" : "single"}`}
                    >
                      {q.multi
                        ? t("quizMultiChoiceBadge")
                        : t("quizSingleChoiceBadge")}
                    </span>
                    <h3>
                      {qIdx + 1}. {q.prompt}
                    </h3>
                  </div>
                  {q.options.map((opt, optIdx) => (
                    <button
                      key={`${q.id}-${optIdx}`}
                      type="button"
                      className={`th5-answer ${q.multi ? "multi" : ""} ${
                        selected.includes(optIdx) ? "on" : ""
                      }`}
                      onClick={() => selectOption(q.id, optIdx, q.multi)}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              );
            })
          )}
        </>
      ) : null}

      <TrainingMaterialViewer
        material={previewMaterial}
        courseSummary={course.summary}
        onClose={() => setPreviewMaterial(null)}
      />
    </SheetDetailShell>
  );
}
