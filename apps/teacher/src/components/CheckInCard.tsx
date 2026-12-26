import { useEffect, useState } from "react";
import { ArrowRight, BookOpen, Clock3, Fingerprint } from "lucide-react";
import { useToast } from "@crazytalk/ui";
import {
  checkInWindowStatus,
  DEMO_TODAY,
  formatBeijingClock,
  isClassInCreateFailed,
  operationsNow,
  type Lesson,
} from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { lessonTimePhase } from "../utils";

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
}

export function CheckInCard() {
  const {
    data,
    teacher,
    lessons,
    students,
    checkInStatus,
    act,
    go,
    t,
  } = useTeacherPortal();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [, setTick] = useState(0);

  const nowMs = operationsNow();
  const liveStatus = teacher
    ? checkInWindowStatus(data, teacher.id, nowMs)
    : checkInStatus;

  useEffect(() => {
    if (liveStatus.phase === "not_open") {
      const timer = window.setInterval(() => {
        setTick((value) => value + 1);
      }, 1000);
      return () => window.clearInterval(timer);
    }
    const nextBoundary =
      liveStatus.phase === "open"
        ? liveStatus.alertAtMs
        : liveStatus.phase === "overdue_open"
          ? liveStatus.closeAtMs
          : undefined;
    if (!nextBoundary) return;
    const delay = nextBoundary - operationsNow();
    if (!Number.isFinite(delay) || delay > 86_400_000) return;
    const timer = window.setTimeout(
      () => setTick((value) => value + 1),
      Math.max(0, delay) + 500,
    );
    return () => window.clearTimeout(timer);
  }, [liveStatus.phase, liveStatus.alertAtMs, liveStatus.closeAtMs]);

  const firstLesson =
    liveStatus.firstLesson ??
    lessons.find(
      (item) =>
        item.date === DEMO_TODAY &&
        item.status !== "已取消" &&
        !isClassInCreateFailed(item),
    );

  const isUpcomingActiveLesson = (item: Lesson) =>
    item.status === "未开始" &&
    !isClassInCreateFailed(item) &&
    lessonTimePhase(item, nowMs) !== "ended";

  const nextTodayLesson = lessons.find(
    (item) => item.date === DEMO_TODAY && isUpcomingActiveLesson(item),
  );
  const nextUpcomingLesson =
    nextTodayLesson ??
    lessons.find(
      (item) => item.date >= DEMO_TODAY && isUpcomingActiveLesson(item),
    );

  async function handleCheckIn() {
    if (!teacher || busy) return;
    setBusy(true);
    try {
      await act({
        type: "checkin.submit",
        teacherId: teacher.id,
        date: liveStatus.date,
      });
      toast(t("checkInSuccess"));
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("retry"));
    } finally {
      setBusy(false);
    }
  }

  function openClockText(startClock?: string) {
    if (!startClock) return "13:00";
    const [h, m] = startClock.split(":").map(Number);
    const total = Math.max(0, h * 60 + m - 60);
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  }

  let variantClass = "";
  let showClockArt = true;
  let headIcon = <Fingerprint size={17} />;
  let headTitle = t("checkInHeader");
  let flagText = t("checkInOpenFlag");
  let mainDisplay = firstLesson?.time || t("checkInDayOffFlag");
  let subTitle = "";
  let noteText = "";
  let waitBarText = "";
  let ctaLabel = t("checkInBtn");
  let ctaActionClass = "";
  let ctaDisabled = false;
  let onCtaClick: () => void = () => go("/schedule");

  if (liveStatus.phase === "no_lesson") {
    variantClass = "quiet";
    showClockArt = false;
    flagText = t("checkInDayOffFlag");
    mainDisplay = t("checkInNoLessonTitle");
    noteText = t("checkInNoLessonDesc");
    ctaLabel = t("viewScheduleBtn");
    onCtaClick = () => {
      go("/schedule");
    };
  } else if (liveStatus.phase === "not_open") {
    variantClass = "waitinghero";
    showClockArt = true;
    flagText = t("checkInNotOpenFlag");
    noteText = `${t("checkInOpensAtPre")}${openClockText(firstLesson?.time)}${t("checkInOpensAtPost")}`;
    const remainingMs = liveStatus.openAtMs
      ? Math.max(0, liveStatus.openAtMs - nowMs)
      : (liveStatus.remainingMinutes ?? 0) * 60_000;
    waitBarText = `${t("checkInCountdownPre")}${formatCountdown(remainingMs)}${t("checkInCountdownPost")}`;
  } else if (
    liveStatus.phase === "open" ||
    liveStatus.phase === "overdue_open"
  ) {
    const isOverdue = liveStatus.phase === "overdue_open";
    variantClass = isOverdue ? "warnhero" : "";
    showClockArt = true;
    headTitle = isOverdue ? t("checkInOverdueHeader") : t("checkInHeader");
    flagText = isOverdue ? t("checkInOverdueFlag") : t("checkInOpenFlag");
    noteText = isOverdue ? t("checkInOverdueDesc") : t("checkInOpenDesc");
    ctaLabel = busy
      ? t("checkInSubmitting")
      : isOverdue
        ? t("checkInLateBtn")
        : t("checkInBtn");
    ctaActionClass = isOverdue ? "warnAction" : "";
    ctaDisabled = busy;
    onCtaClick = () => {
      void handleCheckIn();
    };
  } else if (liveStatus.phase === "checked_in") {
    variantClass = "donehero";
    showClockArt = false;
    headIcon = <BookOpen size={17} />;
    const isLate = liveStatus.record?.status === "late";
    flagText = isLate ? t("checkInLateBadge") : t("checkInDoneBadge");
    const clockTime = formatBeijingClock(liveStatus.record?.checkedInAt);
    noteText = isLate
      ? `${clockTime ? `${clockTime} ` : ""}${t("checkInCheckedLateDesc")}${firstLesson?.time || ""}`
      : `${clockTime ? `${clockTime} ` : ""}${t("checkInCheckedOnTimeDesc")}`;

    if (nextTodayLesson) {
      headTitle = t("nextLessonHeader");
      mainDisplay = nextTodayLesson.time;
      const studentName =
        students.find((s) => s.id === nextTodayLesson.studentId)?.name || "";
      subTitle = `${studentName} · ${nextTodayLesson.material}`;
      ctaLabel = t("viewLessonBtn");
      onCtaClick = () => go(`/lessons/${nextTodayLesson.id}`);
    } else if (nextUpcomingLesson) {
      headTitle = t("nextLessonHeader");
      mainDisplay = `${nextUpcomingLesson.date.slice(5).replace("-", "/")} ${nextUpcomingLesson.time}`;
      const studentName =
        students.find((s) => s.id === nextUpcomingLesson.studentId)?.name || "";
      subTitle = `${t("noLessonsToday")} · ${studentName} · ${nextUpcomingLesson.material}`;
      ctaLabel = t("viewLessonBtn");
      onCtaClick = () => go(`/lessons/${nextUpcomingLesson.id}`);
    } else {
      headTitle = t("checkInHeader");
      mainDisplay = t("noLessonsToday");
      subTitle = t("noLessonsTodayHint");
      ctaLabel = t("viewScheduleBtn");
      onCtaClick = () => go("/schedule");
    }
  } else {
    variantClass = "closedhero";
    showClockArt = true;
    headTitle = t("checkInMissedHeader");
    flagText = t("checkInMissedFlag");
    noteText = t("checkInMissedDesc");
    ctaLabel = t("viewAttendanceBtn");
    onCtaClick = () => go("/me/attendance");
  }

  if (
    !subTitle &&
    firstLesson &&
    liveStatus.phase !== "no_lesson" &&
    !(liveStatus.phase === "checked_in" && !nextTodayLesson)
  ) {
    const firstStudent =
      students.find((s) => s.id === firstLesson.studentId)?.name || "";
    subTitle = `${t("firstLessonLabel")}${firstStudent} · ${firstLesson.material}`;
  }

  return (
    <section
      className={`th5-hero th5-arc ${variantClass}`}
      aria-label={headTitle}
    >
      <div className="th5-herohead">
        <span className="th5-withicon">
          {headIcon}
          <span>{headTitle}</span>
        </span>
        <span className="th5-tag">{flagText}</span>
      </div>

      <h2>{mainDisplay}</h2>

      {subTitle ? <div className="th5-infoText">{subTitle}</div> : null}
      {noteText ? (
        <p className="th5-infoText th5-heroNote">{noteText}</p>
      ) : null}

      {showClockArt ? (
        <div className="th5-clockart" aria-hidden="true">
          <i />
          <b />
        </div>
      ) : null}

      {waitBarText ? (
        <div className="th5-hero-waitbar" role="status" aria-live="off">
          <Clock3 size={16} aria-hidden="true" />
          <span>{waitBarText}</span>
        </div>
      ) : (
        <button
          type="button"
          className={`th5-heroaction ${ctaActionClass}`}
          disabled={ctaDisabled}
          onClick={onCtaClick}
        >
          <span>{ctaLabel}</span>
          <span className="th5-heroaction-arrow" aria-hidden="true">
            <ArrowRight size={12} strokeWidth={2.2} />
          </span>
        </button>
      )}
    </section>
  );
}
