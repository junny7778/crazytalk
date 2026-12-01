import { useState } from "react";
import { ArrowRight, BookOpen, Fingerprint } from "lucide-react";
import { useToast } from "@crazytalk/ui";
import { addDays, DEMO_TODAY } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";

export function CheckInCard() {
  const {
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

  const firstLesson =
    checkInStatus.firstLesson ??
    lessons.find((item) => item.date === DEMO_TODAY && item.status !== "已取消");

  const nextTodayLesson = lessons.find(
    (item) => item.date === DEMO_TODAY && item.status === "未开始",
  );
  const nextUpcomingLesson =
    nextTodayLesson ??
    lessons.find((item) => item.date >= DEMO_TODAY && item.status === "未开始");

  async function handleCheckIn() {
    if (!teacher || busy) return;
    setBusy(true);
    try {
      await act({
        type: "checkin.submit",
        teacherId: teacher.id,
        date: checkInStatus.date,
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
  let headIcon = <Fingerprint size={17} />;
  let headTitle = t("checkInHeader");
  let flagText = t("checkInOpenFlag");
  let mainDisplay = firstLesson?.time || t("checkInDayOffFlag");
  let subTitle = "";
  let noteText = "";
  let ctaLabel = t("checkInBtn");
  let ctaActionClass = "";
  let ctaDisabled = false;
  let onCtaClick: () => void = () => go("/schedule");

  if (checkInStatus.phase === "no_lesson") {
    variantClass = "quiet";
    flagText = t("checkInDayOffFlag");
    mainDisplay = t("checkInNoLessonTitle");
    noteText = t("checkInNoLessonDesc");
    ctaLabel = t("viewScheduleBtn");
    onCtaClick = () => {
      void addDays;
      go("/schedule");
    };
  } else if (checkInStatus.phase === "not_open") {
    variantClass = "";
    flagText = t("checkInNotOpenFlag");
    noteText = checkInStatus.remainingMinutes
      ? `${t("checkInOpensInPre")}${checkInStatus.remainingMinutes}${t("checkInOpensInPost")}`
      : t("checkInNotOpenDesc");
    ctaLabel = `${openClockText(firstLesson?.time)}${t("opensAtSuffix")}`;
    ctaDisabled = true;
  } else if (
    checkInStatus.phase === "open" ||
    checkInStatus.phase === "overdue_open"
  ) {
    const isOverdue = checkInStatus.phase === "overdue_open";
    variantClass = isOverdue ? "warnhero" : "";
    headTitle = isOverdue ? t("checkInOverdueHeader") : t("checkInHeader");
    flagText = isOverdue ? t("checkInOverdueFlag") : t("checkInOpenFlag");
    noteText = isOverdue ? t("checkInOverdueDesc") : t("checkInOpenDesc");
    ctaLabel = busy
      ? t("checkInSubmitting")
      : isOverdue
        ? t("checkInLateBtn")
        : t("checkInBtn");
    ctaActionClass = "checkAction";
    ctaDisabled = busy;
    onCtaClick = () => {
      void handleCheckIn();
    };
  } else if (checkInStatus.phase === "checked_in") {
    headIcon = <BookOpen size={17} />;
    headTitle = t("nextLessonHeader");
    const isLate = checkInStatus.record?.status === "late";
    flagText = isLate ? t("checkInLateBadge") : t("checkInDoneBadge");
    const targetLesson = nextUpcomingLesson ?? firstLesson;
    mainDisplay = targetLesson?.time || mainDisplay;
    const studentName = targetLesson
      ? students.find((s) => s.id === targetLesson.studentId)?.name || ""
      : "";
    subTitle = targetLesson
      ? `${studentName} · ${targetLesson.material}`
      : "";
    const clockTime = checkInStatus.record?.checkedInAt?.slice(11, 16) || "";
    noteText = isLate
      ? `${clockTime ? `${clockTime} ` : ""}${t("checkInCheckedLateDesc")}${firstLesson?.time || ""}`
      : `${clockTime ? `${clockTime} ` : ""}${t("checkInCheckedOnTimeDesc")}`;
    ctaLabel = t("viewLessonBtn");
    onCtaClick = () => {
      if (targetLesson) go(`/lessons/${targetLesson.id}`);
      else go("/schedule");
    };
  } else {
    variantClass = "closedhero";
    headTitle = t("checkInMissedHeader");
    flagText = t("checkInMissedFlag");
    noteText = t("checkInMissedDesc");
    ctaLabel = t("viewAttendanceBtn");
    onCtaClick = () => go("/me/attendance");
  }

  if (!subTitle && firstLesson && checkInStatus.phase !== "no_lesson") {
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

      <div className="th5-clockart" aria-hidden="true">
        <i />
        <b />
      </div>

      <button
        type="button"
        className={`th5-heroaction ${ctaActionClass}`}
        disabled={ctaDisabled}
        onClick={onCtaClick}
      >
        <span>{ctaLabel}</span>
        <ArrowRight size={17} />
      </button>
    </section>
  );
}
