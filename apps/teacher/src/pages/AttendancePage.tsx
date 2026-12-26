import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CalendarDays, CircleAlert } from "lucide-react";
import { DatePicker, TimePicker, useToast } from "@crazytalk/ui";
import {
  DEMO_TODAY,
  deriveLeaveWindowFromLessons,
  estimateTeacherLeaveImpact,
  formatBeijingClock,
  formatBeijingDateTime,
  formatDate,
  isEffectiveLeave,
  isTeacherAbsent,
  parseLeaveBoundMs,
  personAttendance,
  schedulingNow,
  type Leave,
  type TeacherLeaveImpactTier,
} from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { H5SheetModal } from "../components/H5SheetModal";
import { MonthSwitcher } from "../components/MonthSwitcher";

type AttendanceTab = "lessons" | "clockin" | "leave";

function normalizeTimeClock(value: string, fallback: string): string {
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  if (/^\d{2}:\d{2}:\d{2}$/.test(trimmed)) return trimmed;
  if (/^\d{2}:\d{2}$/.test(trimmed)) return `${trimmed}:00`;
  return fallback;
}

export function AttendancePage() {
  const {
    data,
    act,
    teacher,
    lessons,
    students,
    checkIns,
    language,
    go,
    t,
    lessonEndClock,
  } = useTeacherPortal();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const routeTab = searchParams.get("tab");
  const resolvedRouteTab: AttendanceTab | null =
    routeTab === "leave" || routeTab === "clockin" || routeTab === "lessons"
      ? routeTab
      : null;
  const [month, setMonth] = useState(DEMO_TODAY.slice(0, 7));
  const [tab, setTab] = useState<AttendanceTab>(resolvedRouteTab ?? "lessons");
  const [exceptionsOnly, setExceptionsOnly] = useState(false);

  const [requestOpen, setRequestOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [leaveMode, setLeaveMode] = useState<"time_range" | "lessons">("time_range");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [startTime, setStartTime] = useState("00:00:00");
  const [endTime, setEndTime] = useState("23:59:59");
  const [selectedLessonIds, setSelectedLessonIds] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);

  useEffect(() => {
    if (resolvedRouteTab) {
      setTab(resolvedRouteTab);
    }
  }, [resolvedRouteTab]);

  const monthLessons = lessons
    .filter(
      (l) =>
        l.date.startsWith(month) &&
        l.status !== "未开始" &&
        l.status !== "已取消",
    )
    .slice()
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

  const teacherResult = (lesson: (typeof lessons)[number]) => {
    const tags = personAttendance(lesson, "老师");
    const isAbsent = isTeacherAbsent(lesson);
    const isLate =
      lesson.outcome?.code === "completed_teacher_late" ||
      lesson.attendance === "老师迟到" ||
      tags.includes("迟到");
    const isEarly =
      lesson.outcome?.code === "completed_teacher_early" ||
      lesson.outcome?.code === "in_teacher_early" ||
      lesson.attendance === "老师早退" ||
      tags.includes("早退");
    return { isAbsent, isLate, isEarly };
  };

  const lateEarlyCount = monthLessons.filter((l) => {
    const r = teacherResult(l);
    return r.isLate || r.isEarly;
  }).length;
  const absentCount = monthLessons.filter(
    (l) => teacherResult(l).isAbsent,
  ).length;

  const teacherLeaves = data.leaves
    .filter((lv) => lv.teacherId === teacher?.id)
    .slice()
    .sort((a, b) =>
      (b.submittedAt || b.start).localeCompare(a.submittedAt || a.start),
    );
  const pendingLeaves = teacherLeaves.filter((lv) => lv.status === "待审批");
  const pendingLeaveIds = new Set(pendingLeaves.map((lv) => lv.id));
  const leaveOverlapsMonth = (lv: Leave, ym: string) => {
    const [y, m] = ym.split("-").map(Number);
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    const monthStartMs = Date.parse(`${ym}-01T00:00:00+08:00`);
    const monthEndMs = Date.parse(
      `${String(nextY).padStart(4, "0")}-${String(nextM).padStart(2, "0")}-01T00:00:00+08:00`,
    );
    const startMs = parseLeaveBoundMs(lv.start, false);
    const trimmedEnd = lv.end.trim().replace(" ", "T");
    const endMs =
      trimmedEnd.length === 10
        ? Date.parse(`${trimmedEnd}T23:59:59.999+08:00`) + 1
        : parseLeaveBoundMs(trimmedEnd, true);
    if (
      !Number.isFinite(monthStartMs) ||
      !Number.isFinite(monthEndMs) ||
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs)
    ) {
      return lv.start.slice(0, 7) <= ym && lv.end.slice(0, 7) >= ym;
    }
    return startMs < monthEndMs && endMs > monthStartMs;
  };
  const monthLeaves = teacherLeaves.filter(
    (lv) => !pendingLeaveIds.has(lv.id) && leaveOverlapsMonth(lv, month),
  );
  const effectiveMonthLeaveCount = teacherLeaves.filter(
    (lv) => isEffectiveLeave(lv) && leaveOverlapsMonth(lv, month),
  ).length;
  const nowMs = schedulingNow();
  const upcomingLessons = lessons.filter(
    (l) =>
      l.date >= DEMO_TODAY &&
      l.status === "未开始" &&
      !l.leaveFlag &&
      Date.parse(`${l.date}T${l.time}:00+08:00`) > nowMs,
  );
  const startBound = startDate
    ? `${startDate}T${normalizeTimeClock(startTime, "00:00:00")}`
    : "";
  const endBound = endDate
    ? `${endDate}T${normalizeTimeClock(endTime, "23:59:59")}`
    : "";
  const leaveEstimate = estimateTeacherLeaveImpact(
    data,
    teacher,
    leaveMode === "lessons"
      ? { mode: "lessons", lessonIds: selectedLessonIds }
      : { mode: "time_range", start: startBound, end: endBound },
    nowMs,
  );

  function formatLeaveUnits(units: number): string {
    return `${units}${units === 1 ? t("leaveUnitSingularSuffix") : t("leaveUnitsSuffix")}`;
  }

  function formatLeaveLessonsParens(count: number): string {
    return `${t("leaveLessonsParensPre")}${count}${count === 1 ? t("leaveLessonSingularParensPost") : t("leaveLessonsParensPost")}`;
  }

  function formatPayPeriodLabel(period: string): string {
    const ym = period.slice(0, 7);
    const half = period.endsWith("-1")
      ? t("leavePeriodFirstHalf")
      : t("leavePeriodSecondHalf");
    return `${ym} ${half}`;
  }

  function formatTierDetail(tier: TeacherLeaveImpactTier): string {
    const tierName =
      tier.code === "pre_teacher_cancel_24h"
        ? t("leaveTier24h")
        : tier.code === "pre_teacher_cancel_1_5d"
          ? t("leaveTier1To5d")
          : t("leaveTierGt5d");
    if (tier.unitFine <= 0) {
      return `${tierName} ${formatLeaveUnits(tier.units)}${language === "zh" ? "（" : " ("}${t("leaveTierNoFine")}${language === "zh" ? "）" : ")"}`;
    }
    return `${tierName} ${formatLeaveUnits(tier.units)} × ₱${tier.unitFine}`;
  }

  const affectedPeriodsLabel = leaveEstimate.affectedPeriods
    .map(formatPayPeriodLabel)
    .join(language === "zh" ? "、" : ", ");

  const confirmScopeLabel = (() => {
    if (leaveMode === "lessons") {
      const picked = upcomingLessons.filter((l) =>
        selectedLessonIds.includes(l.id),
      );
      const win = deriveLeaveWindowFromLessons(picked);
      const range =
        win.start && win.end
          ? ` · ${win.start.replace("T", " ").slice(0, 16)} → ${win.end.replace("T", " ").slice(0, 16)}`
          : "";
      return `${t("leaveModeLessons")} (${picked.length})${range}`;
    }
    return `${startBound.replace("T", " ").slice(0, 16)} → ${endBound.replace("T", " ").slice(0, 16)}`;
  })();

  function openLeaveModal() {
    setLeaveMode("time_range");
    setStartDate("");
    setEndDate("");
    setStartTime("00:00:00");
    setEndTime("23:59:59");
    setSelectedLessonIds([]);
    setReason("");
    setFormError("");
    setConfirmOpen(false);
    setRequestOpen(true);
  }

  function validateLeaveForm(): boolean {
    setFormError("");
    if (leaveMode === "lessons") {
      if (!selectedLessonIds.length) {
        setFormError(t("leaveValidationLessons"));
        return false;
      }
    } else if (!startDate || !endDate || endBound < startBound) {
      setFormError(t("leaveValidationTime"));
      return false;
    }
    if (!reason.trim()) {
      setFormError(t("leaveValidationReason"));
      return false;
    }
    return true;
  }

  function openConfirmLeaveModal() {
    if (!teacher || submitting) return;
    if (!validateLeaveForm()) return;
    setConfirmOpen(true);
  }

  async function submitLeaveRequest() {
    if (!teacher || submitting) return;
    if (!validateLeaveForm()) {
      setConfirmOpen(false);
      return;
    }
    setSubmitting(true);
    try {
      await act({
        type: "leave.request",
        leave: {
          teacherId: teacher.id,
          mode: leaveMode,
          ...(leaveMode === "lessons"
            ? { lessonIds: selectedLessonIds }
            : { start: startBound, end: endBound }),
          reason: reason.trim(),
        },
      });
      setConfirmOpen(false);
      setRequestOpen(false);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : t("leaveValidationTime"));
    } finally {
      setSubmitting(false);
    }
  }

  async function withdrawLeave(id: string) {
    if (withdrawingId) return;
    setWithdrawingId(id);
    try {
      await act({ type: "leave.withdraw", id });
    } catch (error) {
      toast(error instanceof Error ? error.message : t("retry"), {
        tone: "error",
      });
    } finally {
      setWithdrawingId(null);
    }
  }

  function leaveStatusDisplay(lv: Leave): { label: string; cls: string } {
    switch (lv.status) {
      case "已通过":
        return { label: t("leaveStatusApproved"), cls: "good" };
      case "已登记":
        return { label: t("leaveStatusRegistered"), cls: "good" };
      case "已驳回":
        return { label: t("leaveStatusRejected"), cls: "bad" };
      case "已撤回":
        return { label: t("leaveStatusWithdrawn"), cls: "info" };
      case "已取消":
        return { label: t("leaveStatusCancelled"), cls: "info" };
      default:
        return { label: t("leaveStatusPending"), cls: "warn" };
    }
  }

  function renderLeaveCard(lv: Leave) {
    const statusInfo = leaveStatusDisplay(lv);
    const isLessons = (lv.mode ?? "time_range") === "lessons";
    const lessonCount = lv.lessonIds?.length ?? lv.affectedLessonIds?.length ?? 0;
    const rangeLabel = `${formatBeijingDateTime(lv.start).slice(0, 16)} → ${formatBeijingDateTime(lv.end).slice(0, 16)}`;
    return (
      <div key={lv.id} className="th5-block">
        <div className="th5-spread">
          <h3>
            {isLessons
              ? `${t("leaveModeLessons")} · ${t("leaveLessonsCountPre")}${lessonCount}${t("leaveLessonsCountPost")}`
              : rangeLabel}
          </h3>
          <span className={`th5-tag ${statusInfo.cls}`}>{statusInfo.label}</span>
        </div>
        {isLessons && (
          <p className="th5-caption">
            {rangeLabel}
          </p>
        )}
        <p className="th5-sub th5-spaced">{lv.reason}</p>
        {lv.originalEnd && (
          <p className="th5-caption th5-spaced">
            {t("leaveShortenedTag")} · {t("leaveOriginalEndLabel")}:{" "}
            {formatBeijingDateTime(lv.originalEnd).slice(0, 16)}
          </p>
        )}
        {lv.cancelReason && (
          <p className="th5-caption th5-spaced">
            {t("leaveCancelReasonLabel")}: {lv.cancelReason}
          </p>
        )}
        {lv.reviewNote && (
          <p className="th5-caption th5-spaced">
            {t("leaveReviewNoteLabel")}: {lv.reviewNote}
          </p>
        )}
        {lv.status === "待审批" && (
          <div className="th5-spaced">
            <button
              type="button"
              className="th5-outline"
              disabled={withdrawingId === lv.id}
              onClick={() => void withdrawLeave(lv.id)}
            >
              {t("leaveWithdrawBtn")}
            </button>
          </div>
        )}
      </div>
    );
  }

  const monthCheckIns = checkIns.filter((c) => c.date.startsWith(month));
  const missedCheckInCount = monthCheckIns.filter(
    (c) => c.status === "missed",
  ).length;

  const filteredLessons = exceptionsOnly
    ? monthLessons.filter((l) => {
        const r = teacherResult(l);
        return r.isAbsent || r.isLate || r.isEarly;
      })
    : monthLessons;

  const stickyCta =
    tab === "leave" && teacher?.status !== "已离职" ? (
      <button
        type="button"
        className="th5-primary th5-wide"
        onClick={openLeaveModal}
      >
        {t("leaveRequestBtn")}
      </button>
    ) : undefined;

  return (
    <SubpageShell
      title={t("attendanceTitle")}
      fallback="/me"
      stickyCta={stickyCta}
    >
      <MonthSwitcher month={month} onChange={setMonth} />

      <div className="th5-stats">
        <div className="th5-peach">
          <strong>{lateEarlyCount}</strong>
          <span>{t("statLateEarly")}</span>
        </div>
        <div className="th5-lav">
          <strong>{absentCount}</strong>
          <span>{t("statAbsent")}</span>
        </div>
        <div className="th5-mint">
          <strong>{effectiveMonthLeaveCount}</strong>
          <span>{t("statLeave")}</span>
        </div>
        <div className="th5-sand">
          <strong>{missedCheckInCount}</strong>
          <span>{t("statMissedClockIn")}</span>
        </div>
      </div>

      <div className="th5-seg" role="tablist">
        {(
          [
            ["lessons", t("tabCourseAttendance")],
            ["clockin", t("tabClockInRecords")],
            ["leave", t("tabLeaveRecords")],
          ] as [AttendanceTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={tab === key ? "on" : ""}
            onClick={() => {
              setTab(key);
              if (searchParams.get("tab")) {
                const next = new URLSearchParams(searchParams);
                next.set("tab", key);
                setSearchParams(next, { replace: true });
              }
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "lessons" ? (
        <>
          <label className="th5-checkline">
            <input
              type="checkbox"
              checked={exceptionsOnly}
              onChange={(e) => setExceptionsOnly(e.target.checked)}
            />
            <span>{t("exceptionsOnly")}</span>
          </label>
          <div className="th5-stack">
            {filteredLessons.length ? (
              filteredLessons.map((lesson) => {
                const student = students.find(
                  (s) => s.id === lesson.studentId,
                );
                const { isAbsent, isLate, isEarly } = teacherResult(lesson);
                const badges: { text: string; cls: string }[] = [];
                if (isAbsent)
                  badges.push({ text: t("teacherAbsent"), cls: "bad" });
                if (isLate)
                  badges.push({ text: t("lateBadge"), cls: "warn" });
                if (isEarly)
                  badges.push({ text: t("earlyLeaveBadge"), cls: "warn" });
                if (!badges.length)
                  badges.push({ text: t("normalBadge"), cls: "good" });

                const dateLabel =
                  language === "zh" ? formatDate(lesson.date) : lesson.date;
                const end = lessonEndClock(lesson.time, lesson.duration);

                return (
                  <button
                    key={lesson.id}
                    type="button"
                    className="th5-record th5-card"
                    onClick={() => go(`/lessons/${lesson.id}`)}
                  >
                    <p className="th5-caption">
                      {dateLabel} · {lesson.time} – {end}
                    </p>
                    <div className="th5-spread">
                      <h3>{student?.name || lesson.studentId}</h3>
                      <div className="th5-row" style={{ gap: 4 }}>
                        {badges.map((b) => (
                          <span key={b.text} className={`th5-tag ${b.cls}`}>
                            {b.text}
                          </span>
                        ))}
                      </div>
                    </div>
                    <p className="th5-sub">
                      {t("inOutLabel")}　{lesson.teacherIn || "—"} →{" "}
                      {lesson.teacherOut || "—"}
                    </p>
                  </button>
                );
              })
            ) : (
              <div className="th5-empty">
                <CalendarDays size={28} />
                <h3>{t("noAttendanceRecords")}</h3>
              </div>
            )}
          </div>
        </>
      ) : null}

      {tab === "clockin" ? (
        <div className="th5-stack">
          {monthCheckIns.length ? (
            monthCheckIns.map((chk) => {
              const cls =
                chk.status === "on_time"
                  ? "good"
                  : chk.status === "late"
                    ? "warn"
                    : "bad";
              const label =
                chk.status === "on_time"
                  ? t("normalBadge")
                  : chk.status === "late"
                    ? t("checkInLateBadge")
                    : t("checkInMissedFlag");
              return (
                <div key={chk.id} className="th5-record th5-card">
                  <div className="th5-spread">
                    <h3>
                      {chk.date.slice(5).replace("-", "/")} ·{" "}
                      {t("firstLessonLabel")}
                      {chk.firstLessonStart}
                    </h3>
                    <span className={`th5-tag ${cls}`}>{label}</span>
                  </div>
                  <p className="th5-sub">
                    {chk.checkedInAt
                      ? formatBeijingClock(chk.checkedInAt)
                      : t("notRecorded")}
                  </p>
                </div>
              );
            })
          ) : (
            <div className="th5-empty">
              <CalendarDays size={28} />
              <h3>{t("noAttendanceRecords")}</h3>
            </div>
          )}
        </div>
      ) : null}

      {tab === "leave" ? (
        <div className="th5-stack">
          {teacher?.status === "已离职" ? (
            <div className="th5-notice th5-withicon">
              <CircleAlert size={17} />
              <span>{t("leaveOffboardDisabledNotice")}</span>
            </div>
          ) : null}
          {pendingLeaves.length > 0 && (
            <>
              <p className="th5-caption">{t("leavePendingSection")}</p>
              {pendingLeaves.map(renderLeaveCard)}
            </>
          )}
          {monthLeaves.length > 0 && (
            <>
              {pendingLeaves.length > 0 && (
                <p className="th5-caption">{t("leaveMonthSection")}</p>
              )}
              {monthLeaves.map(renderLeaveCard)}
            </>
          )}
          {!pendingLeaves.length && !monthLeaves.length && (
            <div className="th5-empty">
              <CalendarDays size={28} />
              <h3>{t("noAttendanceRecords")}</h3>
            </div>
          )}
        </div>
      ) : null}

      <H5SheetModal
        open={requestOpen}
        title={t("leaveModalTitle")}
        onClose={() => {
          if (!submitting && !confirmOpen) setRequestOpen(false);
        }}
      >
        <div className="th5-stack">
          <div className="th5-seg" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={leaveMode === "time_range"}
              className={leaveMode === "time_range" ? "on" : ""}
              onClick={() => {
                setLeaveMode("time_range");
                setFormError("");
              }}
            >
              {t("leaveModeTimeRange")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={leaveMode === "lessons"}
              className={leaveMode === "lessons" ? "on" : ""}
              onClick={() => {
                setLeaveMode("lessons");
                setFormError("");
              }}
            >
              {t("leaveModeLessons")}
            </button>
          </div>

          {leaveMode === "time_range" ? (
            <>
              <div className="th5-field th5-dt-group">
                <span>
                  {t("leaveStartDateTime")}
                  <span className="th5-required" aria-hidden="true">
                    *
                  </span>
                </span>
                <div className="th5-dt-row">
                  <DatePicker
                    mode="date"
                    aria-label={t("leaveStartDate")}
                    placeholder={t("leaveDatePlaceholder")}
                    min={DEMO_TODAY}
                    language={language}
                    value={startDate}
                    onValueChange={(next) => {
                      setStartDate(next);
                      if (next && (!endDate || endDate < next)) {
                        setEndDate(next);
                      }
                    }}
                  />
                  <TimePicker
                    label={t("leaveStartTime")}
                    showSeconds
                    english={language === "en"}
                    value={startTime}
                    onChange={setStartTime}
                  />
                </div>
              </div>
              <div className="th5-field th5-dt-group">
                <span>
                  {t("leaveEndDateTime")}
                  <span className="th5-required" aria-hidden="true">
                    *
                  </span>
                </span>
                <div className="th5-dt-row">
                  <DatePicker
                    mode="date"
                    aria-label={t("leaveEndDate")}
                    placeholder={t("leaveDatePlaceholder")}
                    min={startDate || DEMO_TODAY}
                    language={language}
                    value={endDate}
                    onValueChange={setEndDate}
                  />
                  <TimePicker
                    label={t("leaveEndTime")}
                    showSeconds
                    english={language === "en"}
                    value={endTime}
                    onChange={setEndTime}
                  />
                </div>
              </div>
            </>
          ) : (
            <div className="th5-field">
              <span>
                {t("leaveSelectLessons")}
                <span className="th5-required" aria-hidden="true">
                  *
                </span>
              </span>
              {upcomingLessons.length ? (
                <div className="th5-stack">
                  {upcomingLessons.map((lesson) => {
                    const student = students.find(
                      (s) => s.id === lesson.studentId,
                    );
                    const checked = selectedLessonIds.includes(lesson.id);
                    const end = lessonEndClock(lesson.time, lesson.duration);
                    return (
                      <label key={lesson.id} className="th5-checkline">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setSelectedLessonIds((prev) =>
                              e.target.checked
                                ? [...prev, lesson.id]
                                : prev.filter((id) => id !== lesson.id),
                            )
                          }
                        />
                        <span>
                          {language === "zh"
                            ? formatDate(lesson.date)
                            : lesson.date}{" "}
                          {lesson.time}–{end} ·{" "}
                          {student?.name || lesson.studentId}
                        </span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="th5-formhint">{t("leaveNoUpcomingLessons")}</p>
              )}
            </div>
          )}

          <label className="th5-field">
            <span>
              {t("leaveReasonLabel")}
              <span className="th5-required" aria-hidden="true">
                *
              </span>
            </span>
            <textarea
              className="th5-textarea"
              placeholder={t("leaveReasonPlaceholder")}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>

          {leaveEstimate.ready ? (
            <div className="th5-leave-estimate" role="status">
              <div className="th5-leave-estimate-head">
                <CircleAlert size={16} aria-hidden="true" />
                <strong>
                  {t("leaveEstimateHeadlinePrefix")}
                  {formatLeaveUnits(leaveEstimate.totalUnits)}
                  {formatLeaveLessonsParens(leaveEstimate.lessonCount)}
                  {t("leaveEstimateHeadlineFine")}
                  <span
                    className={
                      leaveEstimate.totalFine > 0 ? "th5-leave-amount-warn" : ""
                    }
                  >
                    {leaveEstimate.totalFine} PHP
                  </span>
                </strong>
              </div>
              {leaveEstimate.tiers.length > 0 && (
                <p className="th5-leave-estimate-tiers">
                  {leaveEstimate.tiers.map(formatTierDetail).join(" · ")}
                </p>
              )}
              {leaveEstimate.affectedPeriods.length > 0 && (
                <p className="th5-leave-estimate-pab">
                  {t("leaveEstimatePabLosePrefix")}
                  <strong>{affectedPeriodsLabel}</strong>
                  {t("leaveEstimatePabLoseMid")}
                  {leaveEstimate.totalPabAtRisk}
                  {t("leaveEstimatePabLoseSuffix")}
                </p>
              )}
              {leaveEstimate.isOpTeacher && (
                <p className="th5-leave-estimate-note">
                  {t("leaveEstimateOpNote")}
                </p>
              )}
              <p className="th5-leave-estimate-note">
                {t("leaveEstimateDisclaimer")}
              </p>
            </div>
          ) : (
            <p className="th5-formhint">{t("leaveEstimateEmptyHint")}</p>
          )}

          {formError && <p className="th5-error">{formError}</p>}

          <div className="th5-buttons">
            <button
              type="button"
              className="th5-secondary"
              disabled={submitting}
              onClick={() => setRequestOpen(false)}
            >
              {t("cancel")}
            </button>
            <button
              type="button"
              className="th5-primary"
              disabled={submitting}
              onClick={openConfirmLeaveModal}
            >
              {submitting ? t("leaveSubmittingBtn") : t("leaveSubmitBtn")}
            </button>
          </div>
        </div>
      </H5SheetModal>

      <H5SheetModal
        open={confirmOpen}
        title={t("leaveConfirmTitle")}
        onClose={() => {
          if (!submitting) setConfirmOpen(false);
        }}
      >
        <div className="th5-stack">
          <div className="th5-leave-confirm-card">
            <div className="th5-leave-confirm-row">
              <span>{t("leaveConfirmRangeLabel")}</span>
              <strong>{confirmScopeLabel}</strong>
            </div>
            <div className="th5-leave-confirm-row">
              <span>{t("leaveEstimateUnitsLabel")}</span>
              <strong>
                {formatLeaveUnits(leaveEstimate.totalUnits)}
                {formatLeaveLessonsParens(leaveEstimate.lessonCount)}
              </strong>
            </div>
            <div className="th5-leave-confirm-row">
              <span>{t("leaveEstimateFineLabel")}</span>
              <strong
                className={
                  leaveEstimate.totalFine > 0 ? "th5-leave-amount-warn" : ""
                }
              >
                {leaveEstimate.totalFine} PHP
              </strong>
            </div>
            {leaveEstimate.tiers.length > 0 && (
              <p className="th5-leave-estimate-tiers">
                {leaveEstimate.tiers.map(formatTierDetail).join(" · ")}
              </p>
            )}
            {leaveEstimate.affectedPeriods.length > 0 && (
              <div className="th5-leave-confirm-row th5-leave-confirm-pab">
                <span>{t("leaveEstimatePabLabel")}</span>
                <strong className="th5-leave-amount-warn">
                  {t("leaveEstimatePabLosePrefix")}
                  {affectedPeriodsLabel}
                  {t("leaveEstimatePabLoseMid")}
                  {leaveEstimate.totalPabAtRisk}
                  {t("leaveEstimatePabLoseSuffix")}
                </strong>
              </div>
            )}
          </div>

          {leaveEstimate.isOpTeacher && (
            <p className="th5-formhint">{t("leaveEstimateOpNote")}</p>
          )}
          <p className="th5-formhint">{t("leaveEstimateDisclaimer")}</p>

          {formError && <p className="th5-error">{formError}</p>}

          <div className="th5-buttons">
            <button
              type="button"
              className="th5-secondary"
              disabled={submitting}
              onClick={() => setConfirmOpen(false)}
            >
              {t("leaveConfirmBackBtn")}
            </button>
            <button
              type="button"
              className="th5-primary"
              disabled={submitting}
              onClick={() => void submitLeaveRequest()}
            >
              {submitting ? t("leaveSubmittingBtn") : t("leaveConfirmSubmitBtn")}
            </button>
          </div>
        </div>
      </H5SheetModal>
    </SubpageShell>
  );
}
