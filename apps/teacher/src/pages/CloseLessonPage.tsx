import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { ArrowRight, Coffee, Star } from "lucide-react";
import {
  canEditReportInPayPeriod,
  formatDate,
  isTeacherStudentAbsent,
  requiresPostClassPhoto,
} from "@crazytalk/shared";
import { Select, useToast } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { PhotoUploader } from "../components/PhotoUploader";
import { readString, writeString } from "../utils";

const LEVEL_VALUES = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;

function splitUnitAndPage(raw?: string): { unit: string; pg: string } {
  if (!raw) return { unit: "", pg: "" };
  const unitMatch = raw.match(/Unit\s*([^\s·/,]+)/i);
  const pageMatch = raw.match(/(?:Page|P)\s*([^\s·/,]+)/i);
  return {
    unit: unitMatch?.[1] ?? "",
    pg: pageMatch?.[1] ?? "",
  };
}

export function CloseLessonPage() {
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
  } = useTeacherPortal();
  const toast = useToast();

  const lesson = lessons.find((item) => item.id === id);
  const existing = reports.find((item) => item.lessonId === id);
  const student = students.find((item) => item.id === lesson?.studentId);

  const draftKey = id ? `ct-teacher-close-draft:${id}` : "";
  const savedDraft = useMemo(() => {
    if (!draftKey || existing) return null;
    try {
      const raw = readString(draftKey, "");
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, [draftKey, existing]);

  const initialParts = splitUnitAndPage(existing?.to);

  const [screenshot, setScreenshot] = useState(
    existing?.screenshot ?? savedDraft?.screenshot ?? "",
  );
  const [material, setMaterial] = useState(
    existing?.material ?? savedDraft?.material ?? lesson?.material ?? "",
  );
  const [unit, setUnit] = useState<string>(
    savedDraft?.unit ?? initialParts.unit,
  );
  const [pg, setPg] = useState<string>(savedDraft?.pg ?? initialParts.pg);
  const [rating, setRating] = useState<number>(
    existing?.rating ?? savedDraft?.rating ?? 0,
  );
  const [comment, setComment] = useState(
    existing?.comment ?? savedDraft?.comment ?? "",
  );
  const [adjustLevel, setAdjustLevel] = useState<boolean>(
    Boolean(existing?.suggestedLevel || savedDraft?.adjustLevel),
  );
  const [suggestedLevel, setSuggestedLevel] = useState<string>(
    existing?.suggestedLevel || savedDraft?.suggestedLevel || "A2",
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!draftKey || existing) return;
    writeString(
      draftKey,
      JSON.stringify({
        screenshot,
        material,
        unit,
        pg,
        rating,
        comment,
        adjustLevel,
        suggestedLevel,
      }),
    );
  }, [
    draftKey,
    existing,
    screenshot,
    material,
    unit,
    pg,
    rating,
    comment,
    adjustLevel,
    suggestedLevel,
  ]);

  if (!lesson) {
    return (
      <SubpageShell title={t("closeLessonTitle")} fallback="/">
        <div className="th5-empty">
          <Coffee size={28} />
          <h3>{t("noClassesOnDay")}</h3>
        </div>
      </SubpageShell>
    );
  }

  const locked =
    !canEditReportInPayPeriod(data, lesson) ||
    isTeacherStudentAbsent(lesson, studentCancelMinutes);
  const photoRequired = requiresPostClassPhoto(lesson, studentCancelMinutes);
  const wordCount = comment.trim()
    ? comment.trim().split(/\s+/).filter(Boolean).length
    : 0;

  function buildToProgress() {
    const u = unit.trim();
    const p = pg.trim();
    if (!u && !p) return existing?.to ?? "";
    return [u ? `Unit ${u}` : "", p ? `Page ${p}` : ""]
      .filter(Boolean)
      .join(" · ");
  }

  async function submit() {
    if (!lesson || locked || saving) return;
    if (photoRequired && !screenshot) {
      toast(t("checkOutPhotoRequired"));
      return;
    }
    if (!material.trim()) {
      toast(t("checkOutMaterialRequired"));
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
          material: material.trim(),
          from: existing?.from ?? "",
          to: buildToProgress(),
          rating: rating || 5,
          comment: comment.trim(),
          suggestedLevel: adjustLevel ? suggestedLevel : "",
          ...(screenshot ? { screenshot } : {}),
        },
      });
      if (draftKey) writeString(draftKey, "");
      toast(t("checkOutSuccess"));
      go(`/lessons/${lesson.id}`, { replace: true });
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("retry"));
    } finally {
      setSaving(false);
    }
  }

  const dateText =
    language === "zh" ? formatDate(lesson.date) : lesson.date;

  const stickyCta = locked ? undefined : (
    <button
      type="button"
      className="th5-primary"
      disabled={saving}
      onClick={submit}
    >
      <span>
        {saving
          ? t("saving")
          : existing
            ? t("updateCheckOut")
            : t("submitCheckOut")}
      </span>
      <ArrowRight size={16} />
    </button>
  );

  return (
    <SubpageShell
      title={t("closeLessonTitle")}
      fallback={`/lessons/${lesson.id}`}
      stickyCta={stickyCta}
    >
      {locked ? (
        <div className="th5-notice th5-spaced">{t("payrollLockedNotice")}</div>
      ) : null}

      <div className="th5-titleblock">
        <p className="th5-kicker">
          {student?.name || lesson.studentId}　·　{dateText}　{lesson.time}
        </p>
        <h1>{lesson.material}</h1>
      </div>

      <div className="th5-block">
        <div className="th5-field">
          <span>
            {photoRequired
              ? t("uploadPhotoRequiredLabel")
              : t("uploadPhotoOptionalLabel")}
          </span>
          <PhotoUploader
            value={screenshot}
            onChange={setScreenshot}
            disabled={locked || saving}
          />
        </div>
      </div>

      <div className="th5-block th5-spaced">
        <label className="th5-field">
          <span>{t("materialLabel")}</span>
          <input
            className="th5-input"
            value={material}
            disabled={locked || saving}
            onChange={(e) => setMaterial(e.target.value)}
            placeholder={t("materialRequiredHint")}
          />
        </label>

        <div className="th5-pair">
          <label className="th5-field">
            <span>{t("unitFieldLabel")}</span>
            <input
              type="text"
              className="th5-input"
              value={unit}
              disabled={locked || saving}
              onChange={(e) => setUnit(e.target.value)}
              placeholder="Unit"
            />
          </label>
          <label className="th5-field">
            <span>{t("pageFieldLabel")}</span>
            <input
              type="text"
              className="th5-input"
              value={pg}
              disabled={locked || saving}
              onChange={(e) => setPg(e.target.value)}
              placeholder="Page"
            />
          </label>
        </div>

        <p className="th5-flabel">{t("ratingLabel")}</p>
        <div className="th5-stars">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              key={value}
              type="button"
              disabled={locked || saving}
              aria-label={`${value}${t("starUnit")}`}
              className={value <= rating ? "on" : ""}
              onClick={() => setRating(value)}
            >
              <Star size={23} />
            </button>
          ))}
        </div>

        <label className="th5-field">
          <span>{t("commentLabel")}</span>
          <textarea
            className="th5-textarea"
            value={comment}
            disabled={locked || saving}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t("commentPlaceholder")}
          />
        </label>
        <p className="th5-formhint">
          {wordCount}
          {t("wordsCount")}
        </p>

        <label className="th5-checkline">
          <input
            type="checkbox"
            checked={adjustLevel}
            disabled={locked || saving}
            onChange={(e) => setAdjustLevel(e.target.checked)}
          />
          <span>{t("suggestLevelCheck")}</span>
        </label>

        {adjustLevel ? (
          <div className="th5-field th5-select-wrap">
            <span>{t("suggestedLevelLabel")}</span>
            <Select
              value={suggestedLevel}
              onValueChange={setSuggestedLevel}
              disabled={locked || saving}
              aria-label={t("suggestedLevelLabel")}
            >
              {LEVEL_VALUES.map((lv) => (
                <option key={lv} value={lv}>
                  {lv}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>
    </SubpageShell>
  );
}
