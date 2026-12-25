import { CourseViewSwitch, CourseWeekNavigation } from "./CourseCalendarControls";
import { DatePicker } from "@crazytalk/ui";
import { formatCutoffOption, formatStudentProgress } from "@crazytalk/shared";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Link, useInRouterContext } from "react-router-dom";
import { useDemo } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  LESSON_PRIMARY_STATUSES,
  operationsNow,
  resolveLessonOutcome,
  studentMaterialIds,
  getStudentSummary,
  addDays,
  teacherName,
  lessonConflictLabel,
  type Student,
  type Lesson,
  type Report,
} from "@crazytalk/shared";
import { Badge, Button, EmptyState, Field, Modal, Panel, Select, useToast } from "@crazytalk/ui";
import { Check, ChevronLeft, ChevronRight, CalendarDays, Copy, ImageOff, List } from "lucide-react";
import {
  lessonEnd,
  lessonCharge,
  reportSubmittedAt,
  StudentLessonDrawer,
} from "./StudentLessonDrawer";
import { ImageLightbox, type LightboxItem } from "./ImageLightbox";
import CourseSyncLink from "./CourseSyncLink";
import { hasSyncIssue, lessonSyncCategory } from "../lib/lessonSync";
import "./student-courses.css";
import "./weekly-calendar.css";
import { CalendarStatusLegend } from "./CalendarStatusLegend";
import {
  CALENDAR_PIXELS_PER_HOUR,
  CalendarLessonCard,
  calendarMinuteOffset,
} from "./CalendarLessonCard";
import "./student-statistics.css";

function weekStart(date: string) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}
function timeMinutes(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}
const statuses = LESSON_PRIMARY_STATUSES;
const PROGRESS_PAGE_SIZE = 8;
const LESSONS_PAGE_SIZE = 25;
const FEEDBACK_INITIAL_COUNT = 2;
const FEEDBACK_LOAD_STEP = 4;

function parseFeedbackParagraphs(
  content: string,
): { heading: string | null; body: string }[] {
  const lines = content
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return [{ heading: null, body: content }];
  return lines.map((line) => {
    const match = line.match(/^(\d+\.\s+[^:\n]{2,48}[:：])\s*(.*)$/);
    if (match) {
      return { heading: match[1], body: match[2] };
    }
    return { heading: null, body: line };
  });
}

function thumbnailUrl(url: string): string {
  if (!url.startsWith("/api/files/")) return url;
  return url.includes("?") ? `${url}&thumb=1` : `${url}?thumb=1`;
}

export default function StudentCourses({
  student,
  onOpenLesson,
  onSchedule,
  onChangeTeacher,
  timetableOnly = false,
}: {
  timetableOnly?: boolean;
  student: Student;
  onOpenLesson?: (lessonId: string) => void;
  onSchedule?: () => void;
  onChangeTeacher?: () => void;
}) {
  const { data, can, act } = useDemo();
  const inRouter = useInRouterContext();
  const toast = useToast();
  const [materialModalOpen, setMaterialModalOpen] = useState(false);
  const [nextMaterialId, setNextMaterialId] = useState("");
  const [savingMaterial, setSavingMaterial] = useState(false);
  const [materialError, setMaterialError] = useState("");
  const activeService = !["停课", "结课", "退费"].includes(student.status);
  const [month, setMonth] = useState(DEMO_TODAY.slice(0, 7));
  const [monthlyMode, setMonthlyMode] = useState<"planned" | "actual" | null>(
    null,
  );
  const monthlyDetailsId = useId();
  const [showAllMonthly, setShowAllMonthly] = useState(false);
  const [visibleLessonsCount, setVisibleLessonsCount] = useState(LESSONS_PAGE_SIZE);
  const [visibleProgressCount, setVisibleProgressCount] = useState(PROGRESS_PAGE_SIZE);
  const [visibleFeedbackCount, setVisibleFeedbackCount] = useState(FEEDBACK_INITIAL_COUNT);
  const [copiedFeedbackId, setCopiedFeedbackId] = useState<string | null>(null);
  const copyFeedbackTimerRef = useRef<number | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  useEffect(() => {
    setVisibleLessonsCount(LESSONS_PAGE_SIZE);
    setVisibleProgressCount(PROGRESS_PAGE_SIZE);
    setVisibleFeedbackCount(FEEDBACK_INITIAL_COUNT);
    setCopiedFeedbackId(null);
    setLightboxIndex(null);
  }, [student.id]);
  useEffect(
    () => () => {
      if (copyFeedbackTimerRef.current !== null) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
    },
    [],
  );
  const studentFeedbacks = useMemo(
    () =>
      (data.studentFeedbacks ?? [])
        .filter((sf) => sf.studentId === student.id)
        .slice()
        .sort(
          (a, b) =>
            b.period.localeCompare(a.period) ||
            b.updatedAt.localeCompare(a.updatedAt),
        ),
    [data.studentFeedbacks, student.id],
  );
  const visibleFeedbacks = studentFeedbacks.slice(0, visibleFeedbackCount);
  function handleCopyFeedback(id: string, content: string) {
    void navigator.clipboard?.writeText(content).catch(() => undefined);
    setCopiedFeedbackId(id);
    if (copyFeedbackTimerRef.current !== null) {
      window.clearTimeout(copyFeedbackTimerRef.current);
    }
    copyFeedbackTimerRef.current = window.setTimeout(() => {
      setCopiedFeedbackId((current) => (current === id ? null : current));
      copyFeedbackTimerRef.current = null;
    }, 2000);
    toast("已复制学习情况反馈");
  }
  const summary = getStudentSummary(data, student.id, month);
  const monthlyLessons = (
    monthlyMode === "actual"
      ? summary.monthly.actualLessons
      : summary.monthly.lessons
  )
    .slice()
    .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  function toggleMonthly(mode: "planned" | "actual") {
    setMonthlyMode(monthlyMode === mode ? null : mode);
    setShowAllMonthly(false);
  }
  const openCourse = (id: string) =>
    onOpenLesson ? onOpenLesson(id) : setLessonId(id);
  const [view, setView] = useState<"list" | "calendar">("list");
  const [week, setWeek] = useState(() => weekStart(DEMO_TODAY));
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [teacherId, setTeacherId] = useState("");
  const [status, setStatus] = useState("");
  const [lessonId, setLessonId] = useState<string | null>(null);
  const lessons = useMemo(
    () =>
      data.lessons
        .filter((lesson) => lesson.studentId === student.id)
        .sort((a, b) => (b.date + b.time).localeCompare(a.date + a.time)),
    [data.lessons, student.id],
  );
  const now = operationsNow();
  const outcomeOf = (lesson: Lesson) =>
    resolveLessonOutcome(lesson, now, data.tasks);
  const filtered = lessons.filter(
    (lesson) =>
      (view === "calendar" || !from || lesson.date >= from) &&
      (view === "calendar" || !to || lesson.date <= to) &&
      (!teacherId || lesson.teacherId === teacherId) &&
      (!status || outcomeOf(lesson).primary === status),
  );
  const weekEnd = addDays(week, 6);
  const weekly = filtered.filter(
    (lesson) => lesson.date >= week && lesson.date <= weekEnd,
  );
  const weekHasLessons = lessons.some(
    (lesson) => lesson.date >= week && lesson.date <= weekEnd,
  );
  const days = Array.from({ length: 7 }, (_, index) => addDays(week, index));
  const startHour = weekly.length
    ? Math.max(
        0,
        Math.floor(
          Math.min(...weekly.map((lesson) => timeMinutes(lesson.time))) / 60,
        ) - 1,
      )
    : 9;
  const endHour = weekly.length
    ? Math.min(
        24,
        Math.ceil(
          Math.max(
            ...weekly.map(
              (lesson) => timeMinutes(lesson.time) + lesson.duration,
            ),
          ) / 60,
        ) + 1,
      )
    : 18;
  const reports = useMemo(
    () =>
      data.reports
        .filter((report) => report.studentId === student.id)
        .slice()
        .sort((a, b) => {
          const aLesson = lessons.find((lesson) => lesson.id === a.lessonId);
          const bLesson = lessons.find((lesson) => lesson.id === b.lessonId);
          return `${bLesson?.date || b.date} ${bLesson?.time || ""}`.localeCompare(
            `${aLesson?.date || a.date} ${aLesson?.time || ""}`,
          );
        }),
    [data.reports, lessons, student.id],
  );
  const progressItems = useMemo(() => {
    const reportByLessonId = new Map<string, Report>();
    for (const report of reports) {
      if (report.lessonId && !reportByLessonId.has(report.lessonId)) {
        reportByLessonId.set(report.lessonId, report);
      }
    }
    const items: Array<{
      id: string;
      lesson?: Lesson;
      report?: Report;
      sortKey: string;
    }> = [];
    for (const lesson of lessons) {
      const report = reportByLessonId.get(lesson.id);
      const isTaught =
        Boolean(report) ||
        lesson.status === "已完成" ||
        lesson.status === "待确认";
      if (!isTaught) continue;
      items.push({
        id: lesson.id,
        lesson,
        report,
        sortKey: `${lesson.date} ${lesson.time}`,
      });
    }
    const lessonIds = new Set(lessons.map((lesson) => lesson.id));
    for (const report of reports) {
      if (!report.lessonId || !lessonIds.has(report.lessonId)) {
        items.push({
          id: report.id,
          report,
          sortKey: `${report.date} 00:00`,
        });
      }
    }
    items.sort((a, b) => b.sortKey.localeCompare(a.sortKey));
    return items;
  }, [lessons, reports]);
  const completedLessonCount = useMemo(
    () => lessons.filter((lesson) => lesson.status === "已完成").length,
    [lessons],
  );
  const photoGalleryItems = useMemo<Array<LightboxItem & { itemId: string }>>(
    () =>
      progressItems.flatMap((item) => {
        const screenshot = item.report?.screenshot;
        if (!screenshot) return [];
        const material =
          item.report?.material || item.lesson?.material || "教材未填写";
        const when = item.lesson
          ? `${item.lesson.date} ${item.lesson.time}`
          : item.report!.date;
        const teacher = teacherName(
          data,
          item.lesson?.teacherId || item.report!.teacherId,
        );
        return [
          {
            itemId: item.id,
            src: screenshot,
            caption: `${material} · ${when} · ${teacher}`,
          },
        ];
      }),
    [data, progressItems],
  );
  const latestPhotoItemId = photoGalleryItems[0]?.itemId ?? null;
  function courseLabel(lesson: Lesson) {
    return `${lesson.date} ${lesson.time} ${teacherName(data, lesson.teacherId)} ${lesson.duration}分钟 ${outcomeOf(lesson).uiLabel}`;
  }
  const activeFilters =
    (view === "list" && (!!from || !!to)) || !!teacherId || !!status;
  function clearFilters() {
    if (view === "list") {
      setFrom("");
      setTo("");
    }
    setTeacherId("");
    setStatus("");
  }
  return (
    <div className="stack sc-courses">
      {!timetableOnly && (
        <Panel title="课程安排">
          <dl className="sc-arrangement-summary">
            <div>
              <dt>学习教材</dt>
              <dd className="row wrap material-badges">
                {studentMaterialIds(data, student).length
                  ? studentMaterialIds(data, student).slice(0, 1).map(id => (
                      <Badge key={id}>{data.catalog.find(c => c.id === id)?.name || "未找到教材"}</Badge>
                    ))
                  : "未登记"}
                {can("student.edit") && (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setNextMaterialId(studentMaterialIds(data, student)[0] || "");
                      setMaterialError("");
                      setMaterialModalOpen(true);
                    }}
                  >
                    {studentMaterialIds(data, student).length ? "更换教材" : "绑定教材"}
                  </Button>
                )}
              </dd>
            </div>
            <div>
              <dt>当前老师</dt>
              <dd className="row wrap">
                <strong>{summary.teacher.name || "暂未安排老师"}</strong>
                {activeService &&
                  can("student.reschedule") &&
                  onChangeTeacher && (
                    <Button size="sm" variant="ghost" onClick={onChangeTeacher}>
                      换老师
                    </Button>
                  )}
              </dd>
            </div>
            <div>
              <dt>上课时间</dt>
              <dd className="row wrap">
                <span>{summary.scheduleText || "暂无固定安排"}</span>
                {inRouter &&
                  activeService &&
                  can("student.reschedule") &&
                  summary.scheduleText && (
                    <Link
                      className="text-link"
                      to={`/lessons?student=${encodeURIComponent(student.id)}&status=待上课&kind=固定课`}
                    >
                      去批量取消
                    </Link>
                  )}
              </dd>
            </div>
            <div>
              <dt>周上课频次</dt>
              <dd>{summary.frequencyText || "未填写"}</dd>
            </div>
          </dl>
        </Panel>
      )}
      <Panel
        title="课表"
        action={
          <div className="row wrap student-course-actions">
            <CourseViewSwitch value={view} onChange={setView}/>
            {inRouter &&
              activeService &&
              can("student.reschedule") &&
              lessons.some((l) => l.status === "未开始" && l.date >= DEMO_TODAY) && (
                <Link
                  className="btn btn-ghost btn-sm"
                  to={`/lessons?student=${encodeURIComponent(student.id)}&status=待上课`}
                >
                  批量取消课程
                </Link>
              )}
            {activeService && can("schedule.create") && onSchedule && (
              <Button size="sm" onClick={onSchedule}>
                安排课程
              </Button>
            )}
          </div>
        }
      >
        <div
          className={`sc-filters ${view === "calendar" ? "sc-calendar-filters" : ""}`}
        >
          {view === "calendar" && (
            <CourseWeekNavigation week={week} onChange={setWeek}/>
          )}

          {view === "list" && (
            <>
              <Field label="上课日期（起始）">
                <DatePicker
                  mode="date"
                  placeholder="上课日期（起始）"
                  value={from}
                  onValueChange={(nextValue) => setFrom(nextValue)}
                />
              </Field>
              <Field label="上课日期（结束）">
                <DatePicker
                  mode="date"
                  placeholder="上课日期（结束）"
                  min={from || undefined}
                  value={to}
                  onValueChange={(nextValue) => setTo(nextValue)}
                />
              </Field>
            </>
          )}
          <Field label="上课老师">
            <Select value={teacherId} onValueChange={setTeacherId}>
              <option value="">全部老师</option>
              {[...new Set(lessons.map((lesson) => lesson.teacherId))].map(
                (id) => (
                  <option key={id} value={id}>
                    {teacherName(data, id)}
                  </option>
                ),
              )}
            </Select>
          </Field>
          <Field label="课程状态">
            <Select value={status} onValueChange={setStatus}>
              <option value="">全部状态</option>
              {statuses.map((value) => (
                <option key={value}>{value}</option>
              ))}
            </Select>
          </Field>
          {activeFilters && (
            <Button size="sm" variant="ghost" onClick={clearFilters}>
              清除筛选
            </Button>
          )}
        </div>
        {view === "list" && from && to && from > to ? (
          <p role="alert" className="danger">
            结束日期不能早于开始日期
          </p>
        ) : view === "list" ? (
          <>
            {filtered.length ? (
              <div className="table-wrap">
                <table className="sc-lesson-table">
                  <thead>
                    <tr>
                      <th>上课时间</th>
                      <th>时长</th>
                      <th>课程类型</th>
                      <th>老师</th>
                      <th>教材</th>
                      <th>一级状态</th>
                      <th>二级状态</th>
                      <th>业务分类</th>
                      <th>课时结果</th>
                      <th>备注</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(0, visibleLessonsCount).map((lesson) => {
                      const resolved = outcomeOf(lesson);
                      const minutes =
                        resolved.code === "completed_teacher_late" ||
                        resolved.code === "completed_teacher_early" ||
                        resolved.code === "in_teacher_early"
                          ? (lesson.outcome?.minutes ??
                            lesson.incident?.minutes ??
                            lesson.classInTeacherExceptionMinutes)
                          : lesson.outcome?.minutes;
                      const subLabelText = resolved.subLabel
                        ? minutes
                          ? `${resolved.subLabel}（${minutes}分）`
                          : resolved.subLabel
                        : "";
                      const compUnits = lesson.outcome?.compensatedUnits;
                      const showConflict =
                        lesson.status !== "已取消" && lesson.conflict;
                      const showLeaveFlag =
                        lesson.status === "未开始" &&
                        !showConflict &&
                        lesson.leaveFlag;
                      return (
                      <tr key={lesson.id}>
                        <td>{lesson.date} {lesson.time}</td>
                        <td>{lesson.duration} 分钟</td>
                        <td>
                          <Badge tone={lesson.kind === "固定课" ? "info" : "neutral"}>
                            {lesson.kind}
                          </Badge>
                        </td>
                        <td>{teacherName(data, lesson.teacherId)}</td>
                        <td>{lesson.material || "未填写"}</td>
                        <td>
                          <div className="row wrap">
                            <Badge tone={resolved.tone}>{resolved.primary}</Badge>
                          </div>
                          {showConflict && (
                            <small className="danger">{lessonConflictLabel(data, lesson)}</small>
                          )}
                          {showLeaveFlag && (
                            <small className="danger">老师请假</small>
                          )}
                          {lesson.sync === "处理中" || hasSyncIssue(lesson) ? (
                            <CourseSyncLink lesson={lesson} />
                          ) : lesson.syncState && lesson.syncState !== "completed" ? (
                            <small className="danger">ClassIn：{lessonSyncCategory(lesson)}</small>
                          ) : null}
                        </td>
                        <td>
                          <div className="row wrap">
                            {subLabelText ? (
                              <Badge tone={resolved.tone}>{subLabelText}</Badge>
                            ) : (
                              <span className="muted">—</span>
                            )}
                            {resolved.waived && <Badge tone="info">已豁免</Badge>}
                          </div>
                        </td>
                        <td>
                          {resolved.categoryLabel ? (
                            <Badge tone="neutral">{resolved.categoryLabel}</Badge>
                          ) : (
                            <span className="muted">—</span>
                          )}
                        </td>
                        <td>
                          <div>{lessonCharge(lesson)}</div>
                          {compUnits ? (
                            <Badge tone="success">补偿 +{compUnits} 课时</Badge>
                          ) : null}
                        </td>
                        <td>{lesson.note || "—"}</td>
                        <td>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openCourse(lesson.id)}
                            aria-label={`查看课程 ${courseLabel(lesson)}`}
                          >
                            查看详情
                          </Button>
                        </td>
                      </tr>
                      );
                    })}
                  </tbody>
                </table>
                {filtered.length > visibleLessonsCount && (
                  <div className="row center" style={{ marginTop: 12 }}>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setVisibleLessonsCount((n) => n + LESSONS_PAGE_SIZE)
                      }
                    >
                      显示更多课程（剩余 {filtered.length - visibleLessonsCount} 节）
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <EmptyState
                title={lessons.length ? "暂无符合条件的课程" : "暂无课程安排"}
                description={
                  activeFilters
                    ? "可以清除筛选后再查看。"
                    : "排课后，会在这里显示课程安排。"
                }
              />
            )}
          </>
        ) : weekly.length === 0 ? (
          <EmptyState
            title={weekHasLessons ? "当前筛选条件下没有课程" : "该周暂无课程"}
            description={
              weekHasLessons
                ? "可以清除筛选，查看该周课程。"
                : "可以切换周次，或返回列表查看其他日期。"
            }
          />
        ) : (
          <>
            <div className="sc-calendar-scroll">
              <div
                className="sc-calendar"
                role="region"
                aria-label="学员课程周历"
              >
                <div className="sc-time-head">时间</div>
                {days.map((day, index) => (
                  <div
                    key={day}
                    className={`sc-day-head ${day === DEMO_TODAY ? "sc-today" : ""}`}
                  >
                    <strong>
                      {
                        [
                          "周一",
                          "周二",
                          "周三",
                          "周四",
                          "周五",
                          "周六",
                          "周日",
                        ][index]
                      }
                    </strong>
                    <span>{day.slice(5)}</span>
                  </div>
                ))}
                <div
                  className="sc-time-axis"
                  style={{ height: (endHour - startHour) * CALENDAR_PIXELS_PER_HOUR }}
                >
                  {Array.from({ length: endHour - startHour }, (_, index) => (
                    <span key={index} style={{ top: index * CALENDAR_PIXELS_PER_HOUR }}>
                      {String(startHour + index).padStart(2, "0")}:00
                    </span>
                  ))}
                </div>
                {days.map((day) => {
                  const daily = weekly
                    .filter((lesson) => lesson.date === day)
                    .sort((a, b) => a.time.localeCompare(b.time));
                  const placed: { lesson: Lesson; lane: number }[] = [];
                  const laneEnds: number[] = [];
                  for (const lesson of daily) {
                    const start = timeMinutes(lesson.time);
                    let lane = laneEnds.findIndex((end) => end <= start);
                    if (lane < 0) lane = laneEnds.length;
                    laneEnds[lane] = start + lesson.duration;
                    placed.push({ lesson, lane });
                  }
                  const lanes = Math.max(1, laneEnds.length);
                  return (
                    <div
                      className="sc-calendar-day"
                      key={day}
                      style={{ height: (endHour - startHour) * CALENDAR_PIXELS_PER_HOUR }}
                    >
                      {placed.map(({ lesson, lane }) => {
                        const tutorName = teacherName(data, lesson.teacherId);
                        return (
                          <CalendarLessonCard
                            key={lesson.id}
                            lesson={lesson}
                            personLabel={tutorName}
                            studentName={student.name}
                            teacherName={tutorName}
                            ariaLabel={`查看课程 ${courseLabel(lesson)}`}
                            conflictLabel={
                              lesson.status !== "已取消" && lesson.conflict
                                ? lessonConflictLabel(data, lesson)
                                : undefined
                            }
                            tasks={data.tasks}
                            now={now}
                            top={calendarMinuteOffset(
                              timeMinutes(lesson.time) - startHour * 60,
                            )}
                            left={`calc(${(lane / lanes) * 100}% + 3px)`}
                            width={`calc(${100 / lanes}% - 6px)`}
                            onOpen={openCourse}
                          />
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
            <CalendarStatusLegend lessons={weekly} tasks={data.tasks} />
          </>
        )}
      </Panel>
      {!timetableOnly && (
        <>
          <Panel
            title="月度上课情况"
            className="sc-monthly-panel"
            action={
              <div className="sc-month-picker">
                <Field label="统计月份">
                  <DatePicker
                    placeholder="统计月份"
                    mode="month"
                    value={month}
                    onValueChange={(nextValue) => {
                      setMonth(nextValue || DEMO_TODAY.slice(0, 7));
                      setMonthlyMode(null);
                      setShowAllMonthly(false);
                    }}
                  />
                </Field>
              </div>
            }
          >
            <div className="sc-month-metrics">
              {(["planned", "actual"] as const).map((mode) => {
                const count = summary.monthly[mode];
                const active = monthlyMode === mode;
                return (
                  <div
                    key={mode}
                    className={`sc-month-metric${active ? " is-active" : ""}`}
                  >
                    <span>{mode === "planned" ? "月应上课" : "实际上课"}</span>
                    <strong>
                      {count} <small>节</small>
                    </strong>
                    {count > 0 ? (
                      <Button
                        variant="ghost"
                        size="xs"
                        aria-label={`${active ? "收起" : "查看"}${mode === "planned" ? "月应上课" : "实际上课"}课程`}
                        aria-expanded={active}
                        aria-controls={monthlyDetailsId}
                        onClick={() => toggleMonthly(mode)}
                      >
                        {active ? "收起课程 ▴" : "查看课程 ▾"}
                      </Button>
                    ) : (
                      <span className="muted">暂无课程</span>
                    )}
                  </div>
                );
              })}
            </div>
            {monthlyMode && (
              <section
                id={monthlyDetailsId}
                className="sc-month-details"
                aria-label="月度课程明细"
              >
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>上课时间</th>
                        <th>老师</th>
                        <th>时长</th>
                        <th>课程状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(showAllMonthly
                        ? monthlyLessons
                        : monthlyLessons.slice(0, 5)
                      ).map((lesson) => {
                        const resolved = outcomeOf(lesson);
                        return (
                        <tr key={lesson.id}>
                          <td>
                            {lesson.date} {lesson.time}
                          </td>
                          <td>{teacherName(data, lesson.teacherId)}</td>
                          <td>{lesson.duration} 分钟</td>
                          <td>
                            <Badge tone={resolved.tone}>{resolved.uiLabel}</Badge>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {monthlyLessons.length > 5 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowAllMonthly(!showAllMonthly)}
                  >
                    {showAllMonthly
                      ? "收起为前5节"
                      : `展开全部，共 ${monthlyLessons.length} 节`}
                  </Button>
                )}
              </section>
            )}
          </Panel>
          <Panel
            title="教材与学习进度"
            action={
              <span className="muted">累计已完成 {completedLessonCount} 节</span>
            }
          >
            {progressItems.length ? (
              <>
                <div className="sc-progress-grid">
                  {progressItems.slice(0, visibleProgressCount).map((item, index) => {
                    const { lesson, report } = item;
                    const material =
                      report?.material || lesson?.material || "教材未填写";
                    const progressText = report?.to
                      ? `${report.from ? `${formatStudentProgress(report.from)} → ` : ""}${formatStudentProgress(report.to)}`
                      : "";
                    const when = lesson
                      ? `${lesson.date} ${lesson.time}`
                      : report!.date;
                    const teacher = teacherName(
                      data,
                      lesson?.teacherId || report!.teacherId,
                    );
                    const galleryIdx = report?.screenshot
                      ? photoGalleryItems.findIndex((g) => g.itemId === item.id)
                      : -1;
                    const footNote = report?.recordedAt
                      ? `提交于 ${reportSubmittedAt(report.recordedAt)}`
                      : report
                        ? `记录日期 ${report.date}`
                        : lesson?.status || "";
                    return (
                      <article key={item.id} className="sc-progress-card">
                        <div className="sc-progress-cover">
                          {index === 0 ? (
                            <span className="sc-progress-latest-badge">
                              最新进度
                            </span>
                          ) : null}
                          {report?.screenshot ? (
                            <button
                              type="button"
                              className="sc-progress-thumb-btn"
                              onClick={() =>
                                setLightboxIndex(galleryIdx >= 0 ? galleryIdx : 0)
                              }
                            >
                              <img
                                src={thumbnailUrl(report.screenshot)}
                                alt={
                                  item.id === latestPhotoItemId
                                    ? "最新教材进度图"
                                    : "当节教材结束页"
                                }
                                loading="lazy"
                                decoding="async"
                              />
                            </button>
                          ) : (
                            <div className="sc-progress-placeholder">
                              <ImageOff size={20} aria-hidden="true" />
                              <span>暂未上传教材进度图</span>
                            </div>
                          )}
                        </div>
                        <div className="sc-progress-card-body">
                          <div className="sc-progress-card-head">
                            <strong>{when}</strong>
                            <span className="sc-progress-teacher">{teacher}</span>
                          </div>
                          <p className="sc-progress-material">
                            {material}
                            {progressText ? ` / ${progressText}` : ""}
                          </p>
                          {report?.comment ? (
                            <p className="sc-progress-comment" title={report.comment}>
                              {report.comment}
                            </p>
                          ) : null}
                          <div className="sc-progress-card-foot">
                            <small className="muted">
                              {report?.rating && report.rating > 0
                                ? `${report.rating} 分 · `
                                : ""}
                              {footNote}
                            </small>
                            {lesson ? (
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() => openCourse(lesson.id)}
                              >
                                查看课程
                              </Button>
                            ) : null}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
                {progressItems.length > PROGRESS_PAGE_SIZE ? (
                  <div className="sc-progress-more">
                    {visibleProgressCount < progressItems.length ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setVisibleProgressCount(
                              (current) => current + PROGRESS_PAGE_SIZE,
                            )
                          }
                        >
                          展开更多（剩余{" "}
                          {progressItems.length - visibleProgressCount} 节）
                        </Button>
                        {visibleProgressCount > PROGRESS_PAGE_SIZE ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setVisibleProgressCount(PROGRESS_PAGE_SIZE)
                            }
                          >
                            收起记录
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setVisibleProgressCount(PROGRESS_PAGE_SIZE)
                        }
                      >
                        收起记录
                      </Button>
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="muted">
                暂无已授课记录，课程结束后将按课节展示教材进度。
              </p>
            )}
          </Panel>
          <Panel
            title="学习情况反馈"
            action={
              studentFeedbacks.length ? (
                <span className="muted sc-feedback-count">
                  共 {studentFeedbacks.length} 份反馈
                </span>
              ) : undefined
            }
          >
            {studentFeedbacks.length ? (
              <>
                <div className="sc-feedback-list">
                  {visibleFeedbacks.map((sf, index) => {
                    const isLatest = index === 0;
                    const isCopied = copiedFeedbackId === sf.id;
                    const paragraphs = parseFeedbackParagraphs(sf.content);
                    return (
                      <article
                        key={sf.id}
                        className={`sc-feedback-card${isLatest ? " is-latest" : ""}`}
                      >
                        <header className="sc-feedback-card-head">
                          <div className="sc-feedback-card-title-group">
                            <div className="sc-feedback-period-row">
                              <strong className="sc-feedback-period-zh">
                                {formatCutoffOption(sf.period, "zh")}
                              </strong>
                              {sf.cutoffLabel ? (
                                <span className="sc-feedback-period-en">
                                  {sf.cutoffLabel}
                                </span>
                              ) : null}
                              {isLatest ? (
                                <span className="sc-feedback-latest-tag">
                                  最新反馈
                                </span>
                              ) : null}
                            </div>
                            <div className="sc-feedback-tutor-meta">
                              <span>{sf.tutorName}</span>
                              {sf.office ? (
                                <>
                                  <span
                                    className="sc-feedback-dot"
                                    aria-hidden="true"
                                  >
                                    ·
                                  </span>
                                  <span>{sf.office}</span>
                                </>
                              ) : null}
                            </div>
                          </div>
                          <div className="sc-feedback-card-actions">
                            <span className="sc-feedback-words">
                              {sf.wordCount} words
                            </span>
                            <Button
                              size="xs"
                              variant="secondary"
                              className={`sc-feedback-copy-btn${isCopied ? " is-copied" : ""}`}
                              onClick={() =>
                                handleCopyFeedback(sf.id, sf.content)
                              }
                            >
                              {isCopied ? (
                                <Check size={13} />
                              ) : (
                                <Copy size={13} />
                              )}
                              {isCopied ? "已复制" : "复制反馈"}
                            </Button>
                          </div>
                        </header>
                        <div className="sc-feedback-card-body">
                          {paragraphs.map((para, pIndex) => (
                            <p key={pIndex} className="sc-feedback-para">
                              {para.heading ? (
                                <>
                                  <span className="sc-feedback-para-label">
                                    {para.heading}
                                  </span>{" "}
                                  <span className="sc-feedback-para-text">
                                    {para.body}
                                  </span>
                                </>
                              ) : (
                                para.body
                              )}
                            </p>
                          ))}
                        </div>
                        <footer className="sc-feedback-card-foot">
                          <small className="sc-feedback-submitted">
                            提交于{" "}
                            {reportSubmittedAt(sf.updatedAt || sf.submittedAt)}
                          </small>
                        </footer>
                      </article>
                    );
                  })}
                </div>
                {studentFeedbacks.length > FEEDBACK_INITIAL_COUNT ? (
                  <div className="sc-feedback-more">
                    {visibleFeedbackCount < studentFeedbacks.length ? (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() =>
                            setVisibleFeedbackCount(
                              (current) => current + FEEDBACK_LOAD_STEP,
                            )
                          }
                        >
                          展开更多（剩余{" "}
                          {studentFeedbacks.length - visibleFeedbackCount} 份）
                        </Button>
                        {visibleFeedbackCount > FEEDBACK_INITIAL_COUNT ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setVisibleFeedbackCount(FEEDBACK_INITIAL_COUNT)
                            }
                          >
                            收起记录
                          </Button>
                        ) : null}
                      </>
                    ) : (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setVisibleFeedbackCount(FEEDBACK_INITIAL_COUNT)
                        }
                      >
                        收起记录
                      </Button>
                    )}
                  </div>
                ) : null}
              </>
            ) : (
              <p className="muted">
                暂无老师提交的学习情况反馈，老师按半月周期提交后将展示在这里。
              </p>
            )}
          </Panel>
        </>
      )}
      <StudentLessonDrawer
        lessonId={lessonId}
        onClose={() => setLessonId(null)}
      />
      <ImageLightbox
        items={lightboxIndex !== null ? photoGalleryItems : undefined}
        initialIndex={lightboxIndex ?? 0}
        src={lightboxIndex !== null ? photoGalleryItems[lightboxIndex]?.src ?? null : null}
        onClose={() => setLightboxIndex(null)}
      />
      <Modal
        open={materialModalOpen}
        onClose={() => !savingMaterial && setMaterialModalOpen(false)}
        title={studentMaterialIds(data, student).length ? "更换学习教材" : "绑定学习教材"}
        width={460}
        footer={
          <>
            <Button disabled={savingMaterial} onClick={() => setMaterialModalOpen(false)}>取消</Button>
            <Button
              variant="primary"
              loading={savingMaterial}
              disabled={!nextMaterialId || savingMaterial}
              onClick={async () => {
                if (!nextMaterialId) return;
                setSavingMaterial(true);
                setMaterialError("");
                try {
                  await act({
                    type: "student.details.update",
                    id: student.id,
                    patch: { materialIds: [nextMaterialId] },
                    expected: { materialIds: student.materialIds },
                  });
                  const bookName = data.catalog.find((c) => c.id === nextMaterialId)?.name || "";
                  toast(`已将学习教材更新为「${bookName}」`);
                  setMaterialModalOpen(false);
                } catch (cause) {
                  setMaterialError(cause instanceof Error ? cause.message : "教材更新失败");
                } finally {
                  setSavingMaterial(false);
                }
              }}
            >
              确认保存
            </Button>
          </>
        }
      >
        <div className="stack">
          <p className="muted">教材为单选；更换后将应用于后续新排课程，已完成的课程及学习进度保持原教材不变。</p>
          <Field label="选择教材" required>
            <Select
              aria-label="选择学习教材"
              searchable
              value={nextMaterialId}
              onValueChange={setNextMaterialId}
            >
              <option value="">请选择教材</option>
              {data.catalog
                .filter((c) => c.type === "教材" && (c.enabled || studentMaterialIds(data, student).includes(c.id)))
                .map((c) => (
                  <option key={c.id} value={c.id} disabled={!c.enabled}>
                    {c.name}{!c.enabled ? "（已停用）" : ""}
                  </option>
                ))}
            </Select>
          </Field>
          {materialError && <p role="alert" className="danger">{materialError}</p>}
        </div>
      </Modal>
    </div>
  );
}
