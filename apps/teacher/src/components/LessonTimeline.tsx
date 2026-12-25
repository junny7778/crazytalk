import { useEffect, useState } from "react";
import { BookOpen, Coffee, Headphones, Lightbulb } from "lucide-react";
import {
  isTeacherAbsent,
  isTeacherStudentAbsent,
  operationsNow,
  requiresPostClassPhoto,
  type Lesson,
} from "@crazytalk/shared";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { unstartedLessonStatusMeta } from "../utils";

const pastelClasses = ["th5-lav", "th5-mint", "th5-sand"] as const;
const waterIcons = [BookOpen, Lightbulb, Headphones] as const;

export function LessonTimeline({
  items,
  dayList = false,
  emptyTitle,
  emptyHint,
}: {
  items: Lesson[];
  dayList?: boolean;
  emptyTitle?: string;
  emptyHint?: string;
}) {
  const {
    students,
    reports,
    studentCancelMinutes,
    go,
    t,
    lessonEndClock,
  } = useTeacherPortal();
  const [nowTick, setNowTick] = useState(0);

  useEffect(() => {
    const nowMs = operationsNow();
    let nextBoundary = Number.POSITIVE_INFINITY;
    for (const lesson of items) {
      if (lesson.status !== "未开始" || lesson.leaveFlag) continue;
      const startMs = Date.parse(`${lesson.date}T${lesson.time}:00+08:00`);
      if (!Number.isFinite(startMs)) continue;
      const endMs = startMs + lesson.duration * 60_000;
      const candidate =
        nowMs < startMs ? startMs : nowMs < endMs ? endMs : Number.POSITIVE_INFINITY;
      if (candidate < nextBoundary) nextBoundary = candidate;
    }
    if (!Number.isFinite(nextBoundary)) return;
    const delay = nextBoundary - nowMs;
    if (delay <= 0 || delay > 86_400_000) return;
    const timer = window.setTimeout(() => setNowTick((n) => n + 1), delay + 500);
    return () => window.clearTimeout(timer);
  }, [items, nowTick]);

  const nowMs = operationsNow();

  if (!items.length) {
    return (
      <div className="th5-empty">
        <Coffee size={28} />
        <h3>{emptyTitle || t("noClassesScheduled")}</h3>
        {emptyHint ? <p className="th5-sub">{emptyHint}</p> : null}
      </div>
    );
  }

  function statusTag(lesson: Lesson) {
    if (isTeacherStudentAbsent(lesson, studentCancelMinutes)) {
      return <span className="th5-tag warn">{t("studentAbsent")}</span>;
    }
    if (lesson.status === "已取消") {
      return <span className="th5-tag">{t("cancelled")}</span>;
    }
    if (isTeacherAbsent(lesson)) {
      return <span className="th5-tag bad">{t("teacherAbsent")}</span>;
    }
    if (lesson.outcome?.code === "in_teacher_early") {
      return <span className="th5-tag bad">{t("earlyLeaveBadge")}</span>;
    }
    if (lesson.outcome?.code === "in_teacher_network") {
      return <span className="th5-tag bad">{t("teacherNetworkBadge")}</span>;
    }
    if (lesson.outcome?.code === "in_teacher_material") {
      return <span className="th5-tag warn">{t("teacherMaterialBadge")}</span>;
    }
    const report = reports.find((r) => r.lessonId === lesson.id);
    if (requiresPostClassPhoto(lesson, studentCancelMinutes)) {
      if (report?.screenshot) {
        return <span className="th5-tag good">{t("photoUploaded")}</span>;
      }
      if (lesson.status === "待确认" || lesson.status === "已完成") {
        return <span className="th5-tag warn">{t("needsPhoto")}</span>;
      }
    }
    if (lesson.status === "已完成") {
      return <span className="th5-tag good">{t("completed")}</span>;
    }
    if (lesson.status === "待确认") {
      return <span className="th5-tag warn">{t("pendingBadge")}</span>;
    }
    if (lesson.leaveFlag) {
      return <span className="th5-tag warn">{t("teacherLeaveBadge")}</span>;
    }
    const meta = unstartedLessonStatusMeta(lesson, nowMs);
    return <span className={`th5-tag ${meta.cls}`.trim()}>{t(meta.key)}</span>;
  }

  function cardSurfaceClass(lesson: Lesson, index: number) {
    if (dayList && index === 0) return "focus";
    const needPhoto = requiresPostClassPhoto(lesson, studentCancelMinutes);
    const report = reports.find((r) => r.lessonId === lesson.id);
    if (
      needPhoto &&
      !report?.screenshot &&
      (lesson.status === "待确认" || lesson.status === "已完成")
    ) {
      return "th5-peach";
    }
    if (lesson.status === "已完成" || report?.screenshot) {
      return "th5-mint";
    }
    return pastelClasses[index % pastelClasses.length];
  }

  return (
    <div className={`th5-timeline ${dayList ? "daylist" : ""}`}>
      {items.map((lesson, idx) => {
        const student = students.find((s) => s.id === lesson.studentId);
        const report = reports.find((r) => r.lessonId === lesson.id);
        const WaterIcon = waterIcons[idx % waterIcons.length];
        const end = lessonEndClock(lesson.time, lesson.duration);

        return (
          <div key={lesson.id} className="th5-slot">
            <div className="th5-timecol">
              <span className="th5-time-value">{lesson.time}</span>
              <span className="th5-time-line" aria-hidden="true" />
              <span className="th5-time-value">{end}</span>
            </div>
            <div className="th5-rail">
              <i />
            </div>
            <button
              type="button"
              className={`th5-lessoncard ${cardSurfaceClass(lesson, idx)}`}
              onClick={() => go(`/lessons/${lesson.id}`)}
            >
              <div className="th5-spread">
                <div className="th5-identity">
                  <Avatar
                    name={student?.name || lesson.studentId}
                    size={dayList ? 28 : 26}
                  />
                  <h3>{student?.name || lesson.studentId}</h3>
                </div>
                {statusTag(lesson)}
              </div>
              <div className="th5-material">
                <BookOpen size={14} aria-hidden="true" />
                <span>{report?.material || lesson.material}</span>
              </div>
              <span className="th5-iconwater" aria-hidden="true">
                <WaterIcon size={dayList ? 62 : 44} />
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}
