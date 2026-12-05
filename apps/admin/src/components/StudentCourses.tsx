import { CourseViewSwitch, CourseWeekNavigation } from "./CourseCalendarControls";
import { DatePicker } from "@crazytalk/ui";
import { formatCutoffOption, formatStudentProgress } from "@crazytalk/shared";
import { useId, useMemo, useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import {
  DEMO_TODAY,
  studentMaterialIds,
  getStudentSummary,
  addDays,
  teacherName,
  adminCancellationAbsenceTag,
  isAwaitingAttendanceReceipt,
  lessonConflictLabel,
  type Student,
  type Lesson,
} from "@crazytalk/shared";
import { Badge, Button, EmptyState, Field, Modal, Panel, Select, useToast } from "@crazytalk/ui";
import { ChevronLeft, ChevronRight, CalendarDays, List } from "lucide-react";
import {
  lessonEnd,
  lessonCharge,
  reportSubmittedAt,
  StudentLessonDrawer,
} from "./StudentLessonDrawer";
import { ImageLightbox } from "./ImageLightbox";
import "./student-courses.css";
import "./weekly-calendar.css";
import { CalendarStatusLegend, calendarLessonStatus } from "./CalendarStatusLegend";
import "./student-statistics.css";

function weekStart(date: string) {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
  return addDays(date, -((weekday + 6) % 7));
}
function timeMinutes(time: string) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}
const statuses = ["未开始", "待确认", "已完成", "缺席", "已取消"];

export default function StudentCourses({
  student,
  onReschedule,
  onOpenLesson,
  onSchedule,
  onChangeTeacher,
  timetableOnly = false,
}: {
  timetableOnly?: boolean;
  student: Student;
  onReschedule?: (lessonId: string) => void;
  onOpenLesson?: (lessonId: string) => void;
  onSchedule?: () => void;
  onChangeTeacher?: () => void;
}) {
  const { data, can, act } = useDemo();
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
  const [showAllProgress, setShowAllProgress] = useState(false);
  const [lightbox, setLightbox] = useState<{ src: string; caption?: string } | null>(null);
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
  const historicalMonths = student.monthlyRecords.filter(
    (record) => record.month === month,
  );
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
  const filtered = lessons.filter(
    (lesson) =>
      (view === "calendar" || !from || lesson.date >= from) &&
      (view === "calendar" || !to || lesson.date <= to) &&
      (!teacherId || lesson.teacherId === teacherId) &&
      (!status || lesson.status === status),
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
  const reports = data.reports
    .filter((report) => report.studentId === student.id)
    .sort((a, b) => {
      const aLesson = lessons.find((lesson) => lesson.id === a.lessonId);
      const bLesson = lessons.find((lesson) => lesson.id === b.lessonId);
      return `${bLesson?.date || b.date}${bLesson?.time || ""}`.localeCompare(
        `${aLesson?.date || a.date}${aLesson?.time || ""}`,
      );
    });
  const latestReportLesson = reports[0]
    ? lessons.find((lesson) => lesson.id === reports[0].lessonId)
    : undefined;
  function courseLabel(lesson: Lesson) {
    return `${lesson.date} ${lesson.time} ${teacherName(data, lesson.teacherId)} ${lesson.duration}分钟 ${lesson.status}`;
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
              <dd>{summary.scheduleText || "暂无固定安排"}</dd>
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
                      <th>状态</th>
                      <th>出勤</th>
                      <th>课时结果</th>
                      <th>备注</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((lesson) => (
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
                          <Badge
                            tone={
                              lesson.status === "已取消"
                                ? "neutral"
                                : lesson.status === "已完成"
                                  ? "success"
                                  : "info"
                            }
                          >
                            {lesson.status}
                          </Badge>
                          {(lesson.incident || lesson.conflict || lesson.leaveFlag) && (
                            <small className="danger">
                              {lesson.incident
                                ? `异常：${lesson.incident.reason}`
                                : lesson.conflict
                                  ? lessonConflictLabel(data, lesson)
                                  : "老师请假"}
                            </small>
                          )}
                        </td>
                        <td>
                          {lesson.status === "未开始" ? (
                            "待上课"
                          ) : lesson.status === "已取消" ? (
                            (() => {
                              const cancelTag = adminCancellationAbsenceTag(lesson);
                              return cancelTag ? (
                                <Badge
                                  tone={cancelTag === "已豁免" ? "info" : "warning"}
                                >
                                  {cancelTag}
                                </Badge>
                              ) : (
                                "—"
                              );
                            })()
                          ) : (
                            isAwaitingAttendanceReceipt(lesson) ? "待回传" : lesson.attendance
                          )}
                        </td>
                        <td>{lessonCharge(lesson)}</td>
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
                    ))}
                  </tbody>
                </table>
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
                  style={{ height: (endHour - startHour) * 120 }}
                >
                  {Array.from({ length: endHour - startHour }, (_, index) => (
                    <span key={index} style={{ top: index * 120 }}>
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
                      style={{ height: (endHour - startHour) * 120 }}
                    >
                      {placed.map(({ lesson, lane }) => (
                        <button
                          key={lesson.id}
                          aria-label={`查看课程 ${courseLabel(lesson)}`}
                          data-status={lesson.status}
                          className={`sc-calendar-lesson ${lesson.status === "已取消" ? "sc-cancelled" : lesson.status === "已完成" ? "sc-completed" : ""} ${lesson.duration < 35 ? "sc-calendar-lesson-compact" : ""}`}
                          onClick={() => openCourse(lesson.id)}
                          style={{
                            top:
                              (timeMinutes(lesson.time) - startHour * 60) * 2,
                            height: Math.max(lesson.duration * 2 - 4, 44),
                            left: `calc(${(lane / lanes) * 100}% + 3px)`,
                            width: `calc(${100 / lanes}% - 6px)`,
                          }}
                        >
                          <strong>
                            {lesson.time}–
                            {lessonEnd(lesson.time, lesson.duration)}
                          </strong>
                          <span>
                            {teacherName(data, lesson.teacherId)} ·{" "}
                            {calendarLessonStatus(lesson.status)} · {lesson.kind}
                            {lesson.incident ? ` · ${lesson.incident.reason}` : ""}
                          </span>
                        </button>
                      ))}
                    </div>
                  );
                })}
              </div>
            </div>
            <CalendarStatusLegend lessons={weekly} />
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
                      ).map((lesson) => (
                        <tr key={lesson.id}>
                          <td>
                            {lesson.date} {lesson.time}
                          </td>
                          <td>{teacherName(data, lesson.teacherId)}</td>
                          <td>{lesson.duration} 分钟</td>
                          <td>
                            <Badge>{lesson.status}</Badge>
                          </td>
                        </tr>
                      ))}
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
            {historicalMonths.length > 0 && (
              <details className="student-history">
                <summary>
                  查看该月历史导入数据 ·{" "}
                  {historicalMonths
                    .map(
                      (record) =>
                        `应上 ${record.planned === null ? "未提供" : `${record.planned} 节`}，实上 ${record.actual === null ? "未提供" : `${record.actual} 节`}`,
                    )
                    .join("；")}
                </summary>
                {historicalMonths.map((record) => (
                  <div className="inset" key={record.id}>
                    <p>月份：{record.month}</p>
                    <p>
                      月应上课：
                      {record.planned === null
                        ? "未提供"
                        : `${record.planned} 节`}
                    </p>
                    <p>
                      实际上课：
                      {record.actual === null
                        ? "未提供"
                        : `${record.actual} 节`}
                    </p>
                    {record.note && <p>{record.note}</p>}
                  </div>
                ))}
              </details>
            )}
          </Panel>
          <Panel title="教材与学习进度">
            {(() => {
              const latestWithPhoto = reports.find((r) => r.screenshot);
              const latestPhotoLesson = latestWithPhoto
                ? lessons.find((l) => l.id === latestWithPhoto.lessonId)
                : latestReportLesson;
              return (
                <div className="sc-progress-summary">
                  {latestWithPhoto?.screenshot ? (
                    <button
                      type="button"
                      style={{
                        border: 0,
                        background: "transparent",
                        padding: 0,
                        textAlign: "left",
                        cursor: "zoom-in",
                      }}
                      onClick={() =>
                        setLightbox({
                          src: latestWithPhoto.screenshot!,
                          caption: `${latestWithPhoto.material} · ${
                            latestPhotoLesson
                              ? `${latestPhotoLesson.date} ${latestPhotoLesson.time}`
                              : latestWithPhoto.date
                          } · ${teacherName(data, latestWithPhoto.teacherId)}`,
                        })
                      }
                    >
                      <img
                        src={latestWithPhoto.screenshot}
                        alt="最新教材进度图"
                        style={{
                          width: "100%",
                          maxWidth: 360,
                          maxHeight: 220,
                          objectFit: "cover",
                          borderRadius: 12,
                          border: "1px solid var(--ct-gray-200)",
                          display: "block",
                        }}
                      />
                    </button>
                  ) : null}
                  <div className="row between wrap">
                    <div>
                      <span className="muted">当前学到：</span>
                      <strong>
                        {summary.progress.material || "教材未填写"}
                        {summary.progress.unit
                          ? ` / ${formatStudentProgress(summary.progress.unit)}`
                          : latestWithPhoto?.screenshot
                            ? "（已上传最新教材进度图）"
                            : " / 尚未记录学习进度"}
                      </strong>
                    </div>
                    {latestPhotoLesson && (
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => openCourse(latestPhotoLesson.id)}
                      >
                        查看对应课程
                      </Button>
                    )}
                  </div>
                </div>
              );
            })()}
            <h3 className="sc-progress-heading">逐节教材进度墙</h3>
            {reports.length ? (
              <div className="sc-progress-list">
                {(showAllProgress ? reports : reports.slice(0, 5)).map(
                  (report) => {
                    const lesson = lessons.find(
                      (item) => item.id === report.lessonId,
                    );
                    return (
                      <article key={report.id}>
                        <div className="row between">
                          <strong>
                            {lesson
                              ? `${lesson.date} ${lesson.time}`
                              : report.date}{" "}
                            · {teacherName(data, report.teacherId)}
                          </strong>
                          {lesson && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => openCourse(lesson.id)}
                            >
                              查看课程
                            </Button>
                          )}
                        </div>
                        <p>
                          {report.material}
                          {report.to ? (
                            <>
                              {" / "}
                              {report.from
                                ? `${formatStudentProgress(report.from)} → `
                                : ""}
                              {formatStudentProgress(report.to)}
                            </>
                          ) : null}
                        </p>
                        {report.screenshot && (
                          <button
                            type="button"
                            style={{
                              border: 0,
                              background: "transparent",
                              padding: 0,
                              cursor: "zoom-in",
                            }}
                            onClick={() =>
                              setLightbox({
                                src: report.screenshot!,
                                caption: `${report.material} · ${
                                  lesson ? `${lesson.date} ${lesson.time}` : report.date
                                } · ${teacherName(data, report.teacherId)}`,
                              })
                            }
                          >
                            <img
                              src={report.screenshot}
                              width={220}
                              alt="当节教材结束页"
                              style={{
                                borderRadius: 10,
                                border: "1px solid var(--ct-gray-200)",
                                display: "block",
                              }}
                            />
                          </button>
                        )}
                        {report.comment && <p>{report.comment}</p>}
                        <small>
                          {report.rating > 0 ? `${report.rating} 分 · ` : ""}
                          {report.recordedAt
                            ? `提交于 ${reportSubmittedAt(report.recordedAt)}`
                            : `记录日期 ${report.date}`}
                        </small>
                      </article>
                    );
                  },
                )}
                {reports.length > 5 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setShowAllProgress(!showAllProgress)}
                  >
                    {showAllProgress
                      ? "收起记录"
                      : `查看更多，共 ${reports.length} 条`}
                  </Button>
                )}
              </div>
            ) : (
              <p className="muted">
                暂无逐节学习记录，老师提交下课打卡图片后将显示在这里。
              </p>
            )}
          </Panel>
          <Panel title="学习情况反馈">
            {(() => {
              const items = (data.studentFeedbacks ?? [])
                .filter((sf) => sf.studentId === student.id)
                .slice()
                .sort(
                  (a, b) =>
                    b.period.localeCompare(a.period) ||
                    b.updatedAt.localeCompare(a.updatedAt),
                );
              if (!items.length) {
                return (
                  <p className="muted">
                    暂无老师提交的学习情况反馈，老师按半月周期提交后将展示在这里。
                  </p>
                );
              }
              return (
                <div className="sc-progress-list">
                  {items.map((sf) => (
                    <article key={sf.id} className="inset" style={{ padding: 14 }}>
                      <div className="row between wrap" style={{ marginBottom: 8 }}>
                        <div className="row" style={{ gap: 8 }}>
                          <Badge tone="info">
                            {formatCutoffOption(sf.period, "zh")}
                          </Badge>
                          <Badge tone="neutral">{sf.cutoffLabel}</Badge>
                          <strong>
                            {sf.tutorName} · {sf.office}
                          </strong>
                        </div>
                        <div className="row" style={{ gap: 8 }}>
                          <span className="muted">{sf.wordCount} words</span>
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => {
                              void navigator.clipboard
                                ?.writeText(sf.content)
                                .catch(() => undefined);
                              toast("已复制学习情况反馈");
                            }}
                          >
                            复制反馈
                          </Button>
                        </div>
                      </div>
                      <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.6 }}>
                        {sf.content}
                      </p>
                      <small className="muted">
                        提交于 {reportSubmittedAt(sf.updatedAt || sf.submittedAt)}
                      </small>
                    </article>
                  ))}
                </div>
              );
            })()}
          </Panel>
        </>
      )}
      <StudentLessonDrawer
        lessonId={lessonId}
        onClose={() => setLessonId(null)}
        onReschedule={onReschedule}
      />
      <ImageLightbox
        src={lightbox?.src ?? null}
        caption={lightbox?.caption}
        onClose={() => setLightbox(null)}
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
