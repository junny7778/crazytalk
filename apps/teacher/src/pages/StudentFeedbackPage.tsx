import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ArrowRight, CheckCircle2, CircleAlert, Users } from "lucide-react";
import {
  buildCutoffOptions,
  countFeedbackWords,
  DEMO_TODAY,
  feedbackPeriodForDate,
  formatBeijingDateTime,
  formatCutoffOption,
  isFutureFeedbackPeriod,
  STUDENT_FEEDBACK_MIN_WORDS,
} from "@crazytalk/shared";
import { useToast } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { readString, writeString } from "../utils";

export function StudentFeedbackPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();
  const { teacher, students, studentFeedbacks, language, act, go, t } =
    useTeacherPortal();
  const toast = useToast();
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const student = students.find((item) => item.id === id);
  const currentPeriod = feedbackPeriodForDate(DEMO_TODAY);
  const recentCutoffOptions = useMemo(() => buildCutoffOptions(DEMO_TODAY), []);
  const defaultPeriod = useMemo(() => {
    const param = searchParams.get("period");
    if (
      param &&
      /^\d{4}-(0[1-9]|1[0-2])-[12]$/.test(param) &&
      !isFutureFeedbackPeriod(param, DEMO_TODAY)
    ) {
      return param;
    }
    return currentPeriod;
  }, [searchParams, currentPeriod]);

  const [period, setPeriod] = useState(defaultPeriod);
  useEffect(() => {
    setPeriod(defaultPeriod);
  }, [id, defaultPeriod]);
  const existingRecord = studentFeedbacks.find(
    (item) => item.studentId === id && item.period === period,
  );
  const cutoffOptions = useMemo(() => {
    if (
      existingRecord &&
      !recentCutoffOptions.some((opt) => opt.period === existingRecord.period)
    ) {
      return [
        {
          period: existingRecord.period,
          zhLabel: formatCutoffOption(existingRecord.period, "zh"),
          enLabel: formatCutoffOption(existingRecord.period, "en"),
        },
        ...recentCutoffOptions,
      ];
    }
    return recentCutoffOptions;
  }, [recentCutoffOptions, existingRecord]);

  const draftKey =
    teacher && id ? `ct-teacher-sf-draft:${teacher.id}:${id}:${period}` : "";

  const [content, setContent] = useState(() => {
    if (existingRecord) return existingRecord.content;
    return draftKey ? readString(draftKey, "") : "";
  });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setFormError("");
    if (existingRecord) {
      setContent(existingRecord.content);
      return;
    }
    setContent(draftKey ? readString(draftKey, "") : "");
  }, [period, existingRecord?.id, existingRecord?.updatedAt, draftKey]);

  if (!student) {
    return (
      <SubpageShell title={t("studentFeedbackPageTitle")} fallback="/students">
        <div className="th5-empty">
          <Users size={28} />
          <h3>{t("noStudentsFound")}</h3>
        </div>
      </SubpageShell>
    );
  }

  const wordCount = countFeedbackWords(content);
  const remainingWords = Math.max(0, STUDENT_FEEDBACK_MIN_WORDS - wordCount);
  const meetsMinimum = wordCount >= STUDENT_FEEDBACK_MIN_WORDS;
  const wordProgressPct = Math.min(
    100,
    Math.round((wordCount / STUDENT_FEEDBACK_MIN_WORDS) * 100),
  );

  async function handleSubmit() {
    if (!teacher || !student || saving || existingRecord) return;
    setFormError("");
    if (!meetsMinimum) {
      const msg = `${t("studentFeedbackMinWordsErrorPre")}${remainingWords}${t("studentFeedbackMinWordsErrorPost")}`;
      setFormError(msg);
      toast(msg, { tone: "error" });
      textareaRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      await act({
        type: "studentFeedback.save",
        feedback: {
          studentId: student.id,
          teacherId: teacher.id,
          period,
          content: content.trim(),
        },
      });
      if (draftKey) writeString(draftKey, "");
      toast(t("studentFeedbackSaveSuccess"));
      go(`/students/${student.id}`, { replace: true });
    } catch (cause) {
      const msg = cause instanceof Error ? cause.message : t("retry");
      setFormError(msg);
      toast(msg, { tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  const stickyCta = (
    <button
      type="button"
      className="th5-primary"
      disabled={saving}
      onClick={handleSubmit}
    >
      <span>
        {saving
          ? t("saving")
          : existingRecord
            ? t("studentFeedbackUpdateBtn")
            : t("studentFeedbackSubmitBtn")}
      </span>
      <ArrowRight size={16} />
    </button>
  );

  const guideItems = [
    { num: 1, title: t("studentFeedbackGuide1Title"), desc: t("studentFeedbackGuide1Desc") },
    { num: 2, title: t("studentFeedbackGuide2Title"), desc: t("studentFeedbackGuide2Desc") },
    { num: 3, title: t("studentFeedbackGuide3Title"), desc: t("studentFeedbackGuide3Desc") },
    { num: 4, title: t("studentFeedbackGuide4Title"), desc: t("studentFeedbackGuide4Desc") },
  ];

  return (
    <SubpageShell
      title={t("studentFeedbackPageTitle")}
      fallback={`/students/${student.id}`}
      stickyCta={existingRecord ? undefined : stickyCta}
    >
      {/* Informational deadline banner (or read-only notice once submitted) */}
      {existingRecord ? (
        <div className="th5-fb-locked-banner th5-notice-inline">
          <CheckCircle2 size={15} className="th5-notice-inline-icon" aria-hidden="true" />
          {t("studentFeedbackLockedNotice")}
        </div>
      ) : (
        <div className="th5-notice th5-notice-inline">
          <CircleAlert size={15} className="th5-notice-inline-icon" aria-hidden="true" />
          {t("studentFeedbackBannerRule")}
        </div>
      )}

      {/* Read-only Student / Tutor Name / Office */}
      <div className="th5-sectionhead">
        <h2>{t("studentFeedbackReadonlyTitle")}</h2>
      </div>
      <div className="th5-kv">
        <div>
          <span>{t("studentFeedbackStudentLabel")}</span>
          <b>
            {student.name} ({student.id})
          </b>
        </div>
        <div>
          <span>{t("studentFeedbackTutorLabel")}</span>
          <b>{teacher?.name || "—"}</b>
        </div>
        <div>
          <span>{t("studentFeedbackOfficeLabel")}</span>
          <b>{teacher?.so || "—"}</b>
        </div>
      </div>

      {/* Cutoff Date Selection matching Google Form options */}
      <div className="th5-sectionhead">
        <h2>
          {t("studentFeedbackCutoffTitle")}
          {!existingRecord ? (
            <span className="th5-req-mark" aria-hidden="true">
              *
            </span>
          ) : null}
        </h2>
      </div>
      <div className="th5-cutoff-grid" role="radiogroup" aria-label={t("studentFeedbackCutoffTitle")}>
        {cutoffOptions.map((opt) => {
          const active = opt.period === period;
          const label = language === "zh" ? opt.zhLabel : opt.enLabel;
          return (
            <button
              key={opt.period}
              type="button"
              role="radio"
              aria-checked={active}
              className={`th5-cutoff-opt ${active ? "on" : ""}`}
              onClick={() => setPeriod(opt.period)}
            >
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {existingRecord ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("studentFeedbackSectionTitle")}</h2>
          </div>
          <div className="th5-block th5-stack th5-fb-readonly-card">
            <div className="th5-spread">
              <span className="th5-tag good">
                {t("studentFeedbackCardSubmitted")}
              </span>
              <small className="th5-caption">
                {t("studentFeedbackSubmittedAtLabel")} ·{" "}
                {formatBeijingDateTime(existingRecord.updatedAt).slice(0, 10)}
              </small>
            </div>
            <p className="th5-fb-readonly-text">{existingRecord.content}</p>
          </div>
        </>
      ) : (
        <>
          <div className="th5-sectionhead">
            <h2>
              {t("studentFeedbackSectionTitle")}
              <span className="th5-req-mark" aria-hidden="true">
                *
              </span>
            </h2>
          </div>
          <div className="th5-block th5-fb-form-card">
            <div className="th5-fb-guide">
              <div className="th5-fb-guide-head">
                <strong className="th5-fb-guide-heading">
                  {t("studentFeedbackGuideHeading")}
                </strong>
                <p className="th5-fb-guide-lead">
                  {t("studentFeedbackGuideIntro")}
                </p>
              </div>
              <div className="th5-fb-guide-list">
                {guideItems.map((item) => (
                  <div key={item.num} className="th5-fb-guide-item">
                    <strong>{item.title}</strong>
                    <p>{item.desc}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="th5-fb-input-wrap">
              <textarea
                ref={textareaRef}
                aria-label={t("studentFeedbackSectionTitle")}
                className="th5-textarea large"
                value={content}
                disabled={saving}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  setContent(nextValue);
                  if (draftKey && !existingRecord) {
                    writeString(draftKey, nextValue);
                  }
                  if (formError) setFormError("");
                }}
                placeholder={t("studentFeedbackTextareaPlaceholder")}
              />

              <div className="th5-wc-bar">
                <div className="th5-progress" style={{ flex: 1, marginTop: 0 }}>
                  <i
                    className={meetsMinimum ? "good" : ""}
                    style={{ width: `${wordProgressPct}%` }}
                  />
                </div>
                <span className={`th5-tag ${meetsMinimum ? "good" : "warn"}`}>
                  {meetsMinimum ? <CheckCircle2 size={12} /> : null}
                  <span>
                    {wordCount} / {STUDENT_FEEDBACK_MIN_WORDS}{" "}
                    {t("studentFeedbackWordsUnit")}
                  </span>
                </span>
              </div>

              {formError ? (
                <p role="alert" className="th5-error">
                  {formError}
                </p>
              ) : null}
            </div>
          </div>
        </>
      )}
    </SubpageShell>
  );
}
