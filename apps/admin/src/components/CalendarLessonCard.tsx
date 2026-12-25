import type { CSSProperties } from "react";
import {
  operationsNow,
  resolveLessonOutcome,
  type Lesson,
  type ResolvedLessonOutcome,
  type ServiceTask,
} from "@crazytalk/shared";
import { Badge, Tooltip } from "@crazytalk/ui";
import { lessonCharge, lessonEnd } from "./StudentLessonDrawer";

/** 1 hour = 160px (80px per 30m slot, 63px for 25m lesson, 129px for 50m lesson). */
export const CALENDAR_PIXELS_PER_HOUR = 160;
export const CALENDAR_HALF_HOUR_HEIGHT = CALENDAR_PIXELS_PER_HOUR / 2;

export function calendarMinuteOffset(minutes: number): number {
  return Math.round((minutes / 60) * CALENDAR_PIXELS_PER_HOUR);
}

export function calendarCardHeight(duration: number): number {
  return Math.max(
    Math.round((duration / 60) * CALENDAR_PIXELS_PER_HOUR) - 4,
    62,
  );
}

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function formatWeekday(date: string): string {
  const day = new Date(`${date}T12:00:00Z`).getUTCDay();
  return WEEKDAY_LABELS[day] ?? "";
}

function resolvedMinutes(
  lesson: Lesson,
  resolved: ResolvedLessonOutcome,
): number | undefined {
  if (
    resolved.code === "completed_teacher_late" ||
    resolved.code === "completed_teacher_early" ||
    resolved.code === "in_teacher_early"
  ) {
    return (
      lesson.outcome?.minutes ??
      lesson.incident?.minutes ??
      lesson.classInTeacherExceptionMinutes
    );
  }
  return lesson.outcome?.minutes;
}

export function formatCalendarSubLabel(
  lesson: Lesson,
  resolved: ResolvedLessonOutcome,
): string {
  if (!resolved.subLabel) return "";
  const minutes = resolvedMinutes(lesson, resolved);
  return minutes ? `${resolved.subLabel}(${minutes}分)` : resolved.subLabel;
}

export function formatCalendarStatusLine(
  lesson: Lesson,
  resolved: ResolvedLessonOutcome,
): string {
  const parts: string[] = [resolved.primary];
  const subLabelText = formatCalendarSubLabel(lesson, resolved);
  if (subLabelText && resolved.code !== "completed") {
    parts.push(subLabelText);
  }
  if (resolved.categoryLabel) {
    parts.push(resolved.categoryLabel);
  }
  return parts.join("-");
}

export function CalendarLessonCard({
  lesson,
  personLabel,
  studentName,
  teacherName,
  ariaLabel,
  conflictLabel,
  tasks,
  now = operationsNow(),
  top,
  left,
  width,
  onOpen,
}: {
  lesson: Lesson;
  personLabel: string;
  studentName?: string;
  teacherName?: string;
  ariaLabel: string;
  conflictLabel?: string;
  tasks?: Pick<ServiceTask, "sourceType" | "sourceId" | "lessonIds" | "status">[];
  now?: number;
  top: number;
  left: string;
  width: string;
  onOpen: (lessonId: string) => void;
}) {
  const resolved = resolveLessonOutcome(lesson, now, tasks);
  const endTime = lessonEnd(lesson.time, lesson.duration);
  const subLabelText = formatCalendarSubLabel(lesson, resolved);
  const categoryLabel = resolved.categoryLabel;
  const statusLine = formatCalendarStatusLine(lesson, resolved);
  const compUnits = resolved.compensatedUnits ?? lesson.outcome?.compensatedUnits;
  const showConflict = lesson.status !== "已取消" && Boolean(lesson.conflict);
  const showLeaveFlag =
    lesson.status === "未开始" && !showConflict && Boolean(lesson.leaveFlag);
  const alertText = showConflict
    ? conflictLabel || "存在冲突"
    : showLeaveFlag
      ? "老师请假"
      : "";

  const extraItems = [
    resolved.waived ? (
      <span key="waived" className="cal-card-tag is-info">
        已豁免
      </span>
    ) : null,
    compUnits ? (
      <span key="comp" className="cal-card-tag is-success">
        补偿 +{compUnits}
      </span>
    ) : null,
    alertText ? (
      <span key="alert" className="cal-card-tag is-danger">
        {alertText}
      </span>
    ) : null,
  ].filter(Boolean);
  const hasExtraRow = extraItems.length > 0;
  const isCompact = lesson.duration < 35;
  const cardHeight = calendarCardHeight(lesson.duration);
  const anchorStyle: CSSProperties = {
    top,
    left,
    width,
    height: cardHeight,
  };

  const weekday = formatWeekday(lesson.date);
  const chargeText = lessonCharge(lesson);

  const tooltipContent = (
    <div className="cal-hover-card">
      <div className="cal-hover-head">
        <strong>
          {lesson.date}（{weekday}）{lesson.time}–{endTime}
        </strong>
        <span className="cal-hover-duration">
          {lesson.duration} 分钟 · {lesson.kind}
        </span>
      </div>

      <div className="cal-hover-status-block">
        <div className="cal-hover-status-row">
          <span className="cal-hover-label">一级状态</span>
          <span
            className="cal-hover-primary-pill"
            data-status={resolved.primary}
          >
            {resolved.primary}
          </span>
        </div>
        {subLabelText && (
          <div className="cal-hover-status-row">
            <span className="cal-hover-label">二级状态</span>
            <span className="cal-hover-value-row">
              <strong>{subLabelText}</strong>
              {resolved.waived && <Badge tone="info">已豁免</Badge>}
            </span>
          </div>
        )}
        {categoryLabel && (
          <div className="cal-hover-status-row">
            <span className="cal-hover-label">业务分类</span>
            <Badge tone="neutral">{categoryLabel}</Badge>
          </div>
        )}
      </div>

      <dl className="cal-hover-meta">
        {studentName && (
          <div>
            <dt>学员</dt>
            <dd>{studentName}</dd>
          </div>
        )}
        {teacherName && (
          <div>
            <dt>老师</dt>
            <dd>{teacherName}</dd>
          </div>
        )}
        <div>
          <dt>教材</dt>
          <dd>{lesson.material || "未填写"}</dd>
        </div>
        <div>
          <dt>课时结果</dt>
          <dd className="cal-hover-value-row">
            <span>{chargeText}</span>
            {compUnits ? (
              <Badge tone="success">补偿 +{compUnits} 课时</Badge>
            ) : null}
          </dd>
        </div>
        {alertText && (
          <div>
            <dt>异常提示</dt>
            <dd className="danger">{alertText}</dd>
          </div>
        )}
        {lesson.note && (
          <div>
            <dt>备注</dt>
            <dd className="cal-hover-note">{lesson.note}</dd>
          </div>
        )}
      </dl>

      <div className="cal-hover-foot">点击卡片查看完整详情与操作</div>
    </div>
  );

  return (
    <Tooltip
      content={tooltipContent}
      side="top"
      align="start"
      openDelay={180}
      closeDelay={100}
      closeOnClick
      anchorClassName="sc-calendar-lesson-anchor"
      anchorStyle={anchorStyle}
    >
      <button
        type="button"
        aria-label={ariaLabel}
        data-status={resolved.primary}
        className={`sc-calendar-lesson ${lesson.status === "已取消" ? "sc-cancelled" : lesson.status === "已完成" ? "sc-completed" : ""} ${isCompact ? "sc-calendar-lesson-compact" : ""}`}
        onClick={() => onOpen(lesson.id)}
        style={{ height: cardHeight }}
      >
        <div className="cal-card-head">
          <strong className="cal-card-time">
            {lesson.time}
            <span className="cal-card-end">–{endTime}</span>
          </strong>
          <span className="cal-card-person">{personLabel}</span>
        </div>

        <div
          className={`cal-card-status${!hasExtraRow ? " is-multiline" : ""}`}
        >
          {statusLine}
        </div>

        {hasExtraRow && (
          <div className="cal-card-extra">
            {extraItems.map((node, index) => (
              <span key={index} className="cal-card-extra-item">
                {index > 0 && (
                  <span className="cal-card-sep" aria-hidden="true">
                    ·
                  </span>
                )}
                {node}
              </span>
            ))}
          </div>
        )}
      </button>
    </Tooltip>
  );
}
