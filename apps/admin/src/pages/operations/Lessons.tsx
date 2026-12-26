import {
  isDemoClockEnabled,
  operationsNow,
  LESSON_CANCEL_CATEGORIES,
  LESSON_CANCEL_CATEGORY_META,
  LESSON_FINALIZED_PRIMARIES,
  LESSON_OUTCOME_CODES_BY_PRIMARY,
  LESSON_OUTCOME_META,
  LESSON_PRIMARY_STATUSES,
  isLessonCancelCategory,
  validCancelCategoriesForCode,
  purchasedDelivery,
  organizationView,
  getStateIndexes,
  lessonConflictLabel,
  lessonNetworkDisplayStatus,
  resolveLessonOutcome,
  type LessonCancelCategory,
  type LessonOutcomeCode,
  type LessonPrimaryStatus,
} from "@crazytalk/shared";
import CourseSyncLink from "../../components/CourseSyncLink";
import {
  LessonReviewDrawer,
  isLessonCreditConfirmation,
  lessonReviewLabel,
  shouldShowLessonReviewAction,
} from "../../components/LessonReviewModal";
import {
  BatchCancelLessonsModal,
  type BatchCancelCompletedResult,
} from "../../components/BatchCancelLessonsModal";
import { StudentLessonDrawer } from "../../components/StudentLessonDrawer";
import { resolveLessonNetworkSummary } from "../../lib/demoNetworkFixtures";
import { lessonSyncCategory, syncCategories } from "../../lib/lessonSync";
import {
  lessonRecordStatus,
  normalizePrimaryStatusFilter,
} from "../../lib/lessonStatus";
import { compareLessonRecords, isOverdueLesson } from "../../lib/lessonOrder";
import ListPagination from "../../components/ListPagination";
import {
  recordAttendance as lessonRecordAttendance,
  attendanceIssue,
  teacherNoShowHint,
} from "../../lib/lessonAttendance";
import { DatePicker } from "@crazytalk/ui";
import DataTransferButton from "../../components/DataTransferButton";
import { occurred } from "../../lib/dashboard";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  Clock3,
  CalendarDays,
  CircleCheck,
  AlertTriangle,
} from "lucide-react";
import { useDemo } from "@crazytalk/shared/react";
import { formatDate, type Lesson } from "@crazytalk/shared";
import {
  Select,
  Badge,
  Button,
  EmptyState,
  PageHeader,
  Panel,
  SearchInput,
  Tabs,
} from "@crazytalk/ui";
import { exportCsv } from "./common";
import "./operations.css";

const PENDING_SUB_STATUSES = [
  "等待回传",
  "未建课堂",
  "数据缺失",
  "账号待关联",
  "待核实",
  "外部取消待核",
] as const;

type PendingSubStatus = (typeof PENDING_SUB_STATUSES)[number];

function isPendingSubStatus(value: string): value is PendingSubStatus {
  return (PENDING_SUB_STATUSES as readonly string[]).includes(value);
}

function matchesPendingSubStatus(
  resolved: ReturnType<typeof resolveLessonOutcome>,
  filter: PendingSubStatus,
): boolean {
  if (resolved.primary !== "待确认") return false;
  if (filter === "待核实") {
    return (
      resolved.subLabel === "待核实" ||
      resolved.subLabel === "数据异常" ||
      (Boolean(resolved.subLabel?.endsWith("待核")) &&
        resolved.subLabel !== "外部取消待核")
    );
  }
  return resolved.subLabel === filter;
}

const WEEKDAY_OPTIONS = [
  { value: "1", label: "周一" },
  { value: "2", label: "周二" },
  { value: "3", label: "周三" },
  { value: "4", label: "周四" },
  { value: "5", label: "周五" },
  { value: "6", label: "周六" },
  { value: "0", label: "周日" },
] as const;

const WEEKDAY_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"] as const;

function lessonWeekday(date: string) {
  return new Date(`${date}T12:00:00+08:00`).getUTCDay();
}

function matchesTimeSlotFilter(time: string, filter: string) {
  if (!filter) return true;
  if (filter === "morning") return time >= "06:00" && time < "12:00";
  if (filter === "afternoon") return time >= "12:00" && time < "18:00";
  if (filter === "evening") return time >= "18:00";
  return time === filter;
}

function timeSlotLabel(filter: string) {
  if (filter === "morning") return "上午（06:00–12:00）";
  if (filter === "afternoon") return "下午（12:00–18:00）";
  if (filter === "evening") return "晚上（18:00–24:00）";
  return filter;
}

export default function Lessons() {
  const { data: allData, can, preview } = useDemo();
  const [now, setNow] = useState(operationsNow);
  useEffect(() => {
    if (isDemoClockEnabled()) return;
    const timer = window.setInterval(() => setNow(operationsNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const recordAttendance = (lesson: Lesson) =>
    lessonRecordAttendance(lesson, now);
  const outcomeOf = (lesson: Lesson) =>
    resolveLessonOutcome(lesson, now, allData.tasks);
  const networkStatusOf = (lesson: Lesson) => {
    const resolved = resolveLessonNetworkSummary(lesson);
    if (resolved) return resolved.status;
    return lessonNetworkDisplayStatus(lesson);
  };
  const [params, setParams] = useSearchParams();
  const organization = organizationView(allData, params);
  const deliveryMonth = params.get("deliveryMonth");
  const project = params.get("project");
  const delivery = deliveryMonth
    ? purchasedDelivery(
        allData,
        organization.students.filter((s) => !project || s.project === project),
        deliveryMonth,
      )
    : null;
  const data = delivery
    ? { ...allData, lessons: delivery.lessons }
    : organization;
  const indexes = getStateIndexes(data);
  const tab = params.get("tab") || "all";
  const view = params.get("view") === "unsynced" ? "all" : params.get("view") || "all";
  const syncCategory = params.get("syncCategory") || "";
  const query = params.get("q") || "";
  const primaryFilter: LessonPrimaryStatus | "" = normalizePrimaryStatusFilter(
    params.get("status") || "",
  );
  const rawSubFilter = params.get("subStatus") || "";
  const subCodeFilter: LessonOutcomeCode | "" =
    rawSubFilter && rawSubFilter in LESSON_OUTCOME_META
      ? (rawSubFilter as LessonOutcomeCode)
      : "";
  const pendingSubFilter: PendingSubStatus | "" = isPendingSubStatus(rawSubFilter)
    ? rawSubFilter
    : "";
  const subFilterValue = subCodeFilter || pendingSubFilter;
  const effectivePrimary: LessonPrimaryStatus | "" =
    tab === "confirm" ? "待确认" : primaryFilter;
  const rawCategoryFilter = params.get("category") || "";
  const categoryFilter: LessonCancelCategory | "" =
    rawCategoryFilter && isLessonCancelCategory(rawCategoryFilter)
      ? rawCategoryFilter
      : "";
  const filteredStudentId =
    data.studentIdAliases?.[params.get("student") || ""] ??
    params.get("student");
  const detailId = params.get("lesson") || "";
  const affectedLessonIds = (params.get("lessons") || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const affectedLessonSet = affectedLessonIds.length
    ? new Set(affectedLessonIds)
    : null;
  const [detailTab, setDetailTab] = useState<"overview" | "network">(() =>
    params.get("detailTab") === "network" ? "network" : "overview",
  );
  const requestedDetailTab = params.get("detailTab");
  useEffect(() => {
    setDetailTab(requestedDetailTab === "network" ? "network" : "overview");
  }, [detailId, requestedDetailTab]);
  const setDetailId = (id: string, tabTarget: "overview" | "network" = "overview") => {
    setDetailTab(tabTarget);
    const next = new URLSearchParams(params);
    if (id) next.set("lesson", id);
    else next.delete("lesson");
    if (id && tabTarget === "network") next.set("detailTab", "network");
    else next.delete("detailTab");
    setParams(next);
  };
  const [reviewingLessonId, setReviewingLessonId] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchCancelOpen, setBatchCancelOpen] = useState(false);
  const [batchResult, setBatchResult] = useState<BatchCancelCompletedResult | null>(null);
  const date = params.get("date") || "";
  const weekdayFilter = params.get("weekday") || "";
  const timeSlotFilter = params.get("timeSlot") || "";
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
  };
  const student = (id: string) => indexes.studentsById.get(id);
  const teacher = (id: string) => indexes.teachersById.get(id);
  const scopedLessons = params.get("student")
    ? (indexes.lessonsByStudentId.get(filteredStudentId || "") ?? [])
    : data.lessons;
  const distinctTimeSlots = [
    ...new Set([
      ...scopedLessons.map((item) => item.time),
      ...(timeSlotFilter && !["morning", "afternoon", "evening"].includes(timeSlotFilter)
        ? [timeSlotFilter]
        : []),
    ]),
  ]
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const detail = detailId ? indexes.lessonsById.get(detailId) : undefined;
  const reviewingLesson = reviewingLessonId
    ? (allData.lessons.find((item) => item.id === reviewingLessonId) ?? null)
    : null;
  const matching = scopedLessons
    .filter(
      (l) =>
        (!affectedLessonSet || affectedLessonSet.has(l.id)) &&
        (!date || l.date === date) &&
        (!weekdayFilter || String(lessonWeekday(l.date)) === weekdayFilter) &&
        matchesTimeSlotFilter(l.time, timeSlotFilter) &&
        (params.get("occurred") !== "1" || occurred(l)) &&
        (!params.get("from") || l.date >= (params.get("from") || "")) &&
        (!params.get("to") || l.date <= (params.get("to") || "")) &&
        (delivery ||
          !params.get("project") ||
          student(l.studentId)?.project === params.get("project")) &&
        (!params.get("kind") || l.kind === params.get("kind")) &&
        (!params.get("bookingStatus") ||
          lessonRecordStatus(l, now) === params.get("bookingStatus")) &&
        (!params.get("attendance") ||
          recordAttendance(l).includes(params.get("attendance") || "") ||
          (params.get("attendance") === "待核实" && recordAttendance(l).includes("数据缺失"))) &&
        (!subCodeFilter || outcomeOf(l).code === subCodeFilter) &&
        (!pendingSubFilter || matchesPendingSubStatus(outcomeOf(l), pendingSubFilter)) &&
        (!categoryFilter || outcomeOf(l).category === categoryFilter) &&
        (view !== "attendance" ||
          (l.status !== "已取消" &&
            (Boolean(l.studentIn) ||
              recordAttendance(l).some((tag) => tag.endsWith("缺席")) ||
              Boolean(l.attendanceMessages)))) &&
        (!syncCategory || lessonSyncCategory(l) === syncCategory) &&
        (!params.get("network") || networkStatusOf(l) === params.get("network")) &&
        (view !== "conflict" || l.conflict) &&
        (!query ||
          `${student(l.studentId)?.name ?? ""} ${teacher(l.teacherId)?.name ?? ""}`
            .toLowerCase()
            .includes(query.toLowerCase())),
    )
    .sort((a, b) => compareLessonRecords(a, b, now));
  const pending = matching.filter((l) => outcomeOf(l).primary === "待确认");
  const filtered = matching.filter((l) =>
    tab === "confirm"
      ? outcomeOf(l).primary === "待确认"
      : !primaryFilter || outcomeOf(l).primary === primaryFilter,
  );
  const preCancelledCount = filtered.filter(
    (lesson) => outcomeOf(lesson).primary === "课前取消",
  ).length;
  const exceptionCount = filtered.filter((lesson) => {
    const p = outcomeOf(lesson).primary;
    return p === "课中异常" || p === "课后异常";
  }).length;
  const recordStats = [
    {
      label: "课程记录数",
      value: filtered.length,
      icon: CalendarDays,
      tone: "total",
      sub: undefined as string | undefined,
    },
    {
      label: "待上课",
      value: filtered.filter((lesson) => outcomeOf(lesson).primary === "待上课").length,
      icon: Clock3,
      tone: "upcoming",
      sub: undefined as string | undefined,
    },
    {
      label: "已完课",
      value: filtered.filter((lesson) => outcomeOf(lesson).primary === "完课").length,
      icon: CircleCheck,
      tone: "completed",
      sub: undefined as string | undefined,
    },
    {
      label: "取消与异常",
      value: preCancelledCount + exceptionCount,
      icon: AlertTriangle,
      tone: "cancelled",
      sub: `课前取消 ${preCancelledCount} · 课中/课后异常 ${exceptionCount}`,
    },
  ];
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const visible = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const canBatchCancel = can("student.reschedule");
  const selectedSet = new Set(selectedIds);
  const visibleSelectedCount = visible.filter((item) => selectedSet.has(item.id)).length;
  const allVisibleSelected = visible.length > 0 && visibleSelectedCount === visible.length;
  const hasPersonScope = Boolean(
    filteredStudentId || query.trim() || affectedLessonSet,
  );
  useEffect(() => {
    setPage(1);
    setSelectedIds([]);
  }, [params.toString()]);
  useEffect(() => {
    const allowed = new Set(filtered.map((item) => item.id));
    setSelectedIds((prev) => {
      const next = prev.filter((id) => allowed.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [filtered.length]);
  const creditConfirmation = (l: Lesson) =>
    isLessonCreditConfirmation(l, now, allData.reports);
  const reviewLabel = (l: Lesson) =>
    lessonReviewLabel(l, now, allData.reports);
  const showReviewAction = (l: Lesson) => shouldShowLessonReviewAction(l, now);
  return (
    <div className="stack">
      <PageHeader
        title="上课记录"
        description="核对每一节课，让课时有据可查。"
        action={
          can("lesson.export") ? (
            <DataTransferButton
              direction="export"
              children="导出筛选结果"
              size="sm"
              onClick={() =>
                exportCsv("上课记录", [
                  ["日期", "时间", "课程类型", "学员", "老师", "一级状态", "二级状态", "业务分类", "网络情况", "扣课", "自动补偿"],
                  ...filtered.map((l) => {
                    const out = outcomeOf(l);
                    return [
                      l.date,
                      l.time,
                      l.kind,
                      student(l.studentId)?.name || "",
                      teacher(l.teacherId)?.name || "",
                      out.primary,
                      out.subLabel || "",
                      out.categoryLabel || "",
                      networkStatusOf(l),
                      l.deducted ? `已扣 ${l.confirmedUnits ?? 0}` : out.waived ? "免扣（已豁免）" : "未扣",
                      out.compensatedUnits ? `+${out.compensatedUnits}` : "",
                    ];
                  }),
                ])
              }
            />
          ) : null
        }
      />
      <section aria-label="上课记录统计" className="lesson-summary">
        <div className="lesson-summary-grid">
          {recordStats.map(({ label, value, icon: Icon, tone, sub }) => (
            <article
              key={label}
              className={`lesson-summary-card is-${tone}`}
              aria-label={`${label} ${value} 节`}
            >
              <div>
                <span className="lesson-summary-label">{label}</span>
                <div className="lesson-summary-value">
                  <strong>{value}</strong>
                  <span>节</span>
                </div>
              </div>
              <span className="lesson-summary-icon">
                <Icon size={22} strokeWidth={1.7} aria-hidden="true" />
              </span>
              {sub && <small className="lesson-summary-sub">{sub}</small>}
            </article>
          ))}
        </div>
        <small className="lesson-summary-note">
          当前筛选范围 · 包含全部分页；待确认课程计入课程记录数，结案后归入已完课、课前取消或课中/课后异常。
        </small>
      </section>
      {(delivery ||
        params.has("from") ||
        params.has("status") ||
        params.has("subStatus") ||
        params.has("category") ||
        params.has("bookingStatus") ||
        params.has("attendance") ||
        params.has("student") ||
        params.has("weekday") ||
        params.has("timeSlot") ||
        params.has("lessons")) && (
        <Panel>
          <div className="row between">
            <small>
              {delivery
                ? `截至 ${deliveryMonth} 的销课记录 · 已交付 ${filtered.reduce((sum, l) => sum + l.duration / 25, 0)} 课时`
                : params.get("student")
                  ? `学生：${student(filteredStudentId || "")?.name || "未知学生"}`
                  : params.get("from") || params.get("to")
                    ? `看板筛选：${params.get("from") || "不限"} 至 ${params.get("to") || "不限"}`
                    : "当前筛选"}{" "}
              · {params.get("project") || "全部项目"}
              {weekdayFilter ? ` · ${WEEKDAY_SHORT[Number(weekdayFilter)]}` : ""}
              {timeSlotFilter ? ` · ${timeSlotLabel(timeSlotFilter)}` : ""} ·{" "}
              {affectedLessonSet
                ? `受影响课程（${affectedLessonSet.size} 节）`
                : [
                    primaryFilter,
                    subCodeFilter
                      ? LESSON_OUTCOME_META[subCodeFilter].subLabel
                      : pendingSubFilter,
                    categoryFilter
                      ? LESSON_CANCEL_CATEGORY_META[categoryFilter].label
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" / ") ||
                  params.get("attendance") ||
                  params.get("bookingStatus") ||
                  (view === "attendance" ? "有效出勤记录" : "全部课程")}
            </small>
            <div className="row">
              {affectedLessonSet && params.get("student") && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    next.delete("lessons");
                    next.set("tab", "all");
                    setParams(next);
                  }}
                >
                  查看该学员全部课程
                </Button>
              )}
              <Button size="sm" onClick={() => setParams({ tab: "all" })}>
                清除筛选
              </Button>
            </div>
          </div>
        </Panel>
      )}
      <div className="row between">
        <Tabs
          value={tab}
          onChange={(v) => {
            const next = new URLSearchParams(params);
            next.set("tab", v);
            next.delete("status");
            if (v === "confirm" && subCodeFilter) {
              next.delete("subStatus");
            }
            if (v === "confirm") {
              next.delete("category");
            }
            setParams(next);
          }}
          items={[
            { value: "all", label: "全部" },
            { value: "confirm", label: "待确认", count: pending.length },
          ]}
        />
      </div>
      <Panel title="课程记录">
        <div className="toolbar lesson-filters">
          <SearchInput
            value={query}
            onChange={(v) => update("q", v)}
            placeholder="搜索学员或老师姓名"
          />
          <>
            <DatePicker
              placeholder="上课日期（起始）"
              aria-label="开始日期"
              mode="date"
              value={params.get("from") || ""}
              onValueChange={(v) => update("from", v)}
            />
            <span className="muted">至</span>
            <DatePicker
              placeholder="上课日期（结束）"
              aria-label="结束日期"
              mode="date"
              value={params.get("to") || ""}
              onValueChange={(v) => update("to", v)}
            />
          </>
          <Select
            aria-label="上课星期"
            value={weekdayFilter}
            onValueChange={(v) => update("weekday", v)}
          >
            <option value="">全部星期</option>
            {WEEKDAY_OPTIONS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </Select>
          <Select
            aria-label="上课时间段"
            searchable
            value={timeSlotFilter}
            onValueChange={(v) => update("timeSlot", v)}
          >
            <option value="">全部时间段</option>
            <option value="morning">上午（06:00–12:00）</option>
            <option value="afternoon">下午（12:00–18:00）</option>
            <option value="evening">晚上（18:00–24:00）</option>
            {distinctTimeSlots.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </Select>
          <Select
            aria-label="课程类型"
            value={params.get("kind") || ""}
            onValueChange={(v) => update("kind", v)}
          >
            <option value="">全部课程类型</option>
            <option value="固定课">固定课</option>
            <option value="临时课">临时课</option>
          </Select>
          <Select
            aria-label="一级状态"
            value={effectivePrimary}
            onValueChange={(v) => {
              const next = new URLSearchParams(params);
              if (v) next.set("status", v);
              else next.delete("status");
              if (
                (subCodeFilter &&
                  v &&
                  LESSON_OUTCOME_META[subCodeFilter].primary !== v) ||
                (pendingSubFilter && v && v !== "待确认")
              ) {
                next.delete("subStatus");
              }
              if (v && v !== "课前取消") {
                next.delete("category");
              }
              next.set("tab", "all");
              setParams(next);
            }}
          >
            <option value="">全部一级状态</option>
            {LESSON_PRIMARY_STATUSES.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </Select>
          <Select
            aria-label="二级状态"
            value={subFilterValue}
            onValueChange={(v) => {
              const next = new URLSearchParams(params);
              if (v) {
                next.set("subStatus", v);
                if (v in LESSON_OUTCOME_META) {
                  const nextMeta = LESSON_OUTCOME_META[v as LessonOutcomeCode];
                  next.set("status", nextMeta.primary);
                  if (
                    categoryFilter &&
                    !validCancelCategoriesForCode(v as LessonOutcomeCode).includes(
                      categoryFilter,
                    )
                  ) {
                    next.delete("category");
                  }
                  next.set("tab", "all");
                } else if (isPendingSubStatus(v)) {
                  if (tab !== "confirm") {
                    next.set("status", "待确认");
                  }
                  next.delete("category");
                }
              } else {
                next.delete("subStatus");
              }
              setParams(next);
            }}
          >
            <option value="">全部二级状态</option>
            {(!effectivePrimary || effectivePrimary === "待确认") &&
              PENDING_SUB_STATUSES.map((item) => (
                <option key={item} value={item}>
                  {effectivePrimary === "待确认" ? item : `待确认-${item}`}
                </option>
              ))}
            {(!effectivePrimary ||
            (LESSON_FINALIZED_PRIMARIES as readonly string[]).includes(
              effectivePrimary,
            )
              ? effectivePrimary
                ? [effectivePrimary as (typeof LESSON_FINALIZED_PRIMARIES)[number]]
                : LESSON_FINALIZED_PRIMARIES
              : []
            )
              .flatMap((group) => LESSON_OUTCOME_CODES_BY_PRIMARY[group])
              .map((code) => (
                <option key={code} value={code}>
                  {effectivePrimary
                    ? LESSON_OUTCOME_META[code].subLabel
                    : LESSON_OUTCOME_META[code].uiLabel}
                </option>
              ))}
          </Select>
          {(!effectivePrimary || effectivePrimary === "课前取消") && (
            <Select
              aria-label="业务分类"
              value={categoryFilter}
              onValueChange={(v) => {
                const next = new URLSearchParams(params);
                if (v) {
                  next.set("category", v);
                  next.set("status", "课前取消");
                  next.set("tab", "all");
                } else {
                  next.delete("category");
                }
                setParams(next);
              }}
            >
              <option value="">全部业务分类</option>
              {(subCodeFilter && LESSON_OUTCOME_META[subCodeFilter].isPreCancel
                ? validCancelCategoriesForCode(subCodeFilter)
                : LESSON_CANCEL_CATEGORIES
              ).map((cat) => (
                <option key={cat} value={cat}>
                  {LESSON_CANCEL_CATEGORY_META[cat].label}
                </option>
              ))}
            </Select>
          )}
          <Select
            aria-label="网络情况"
            value={params.get("network") || ""}
            onValueChange={(v) => update("network", v)}
          >
            <option value="">全部网络</option>
            <option value="网络异常">网络异常</option>
            <option value="正常">正常</option>
            <option value="暂无数据">暂无数据</option>
          </Select>
          <Select
            aria-label="同步状态"
            value={syncCategory}
            onValueChange={(value) => {
              const next = new URLSearchParams(params);
              if (value) next.set("syncCategory", value);
              else next.delete("syncCategory");
              setParams(next);
            }}
          >
            <option value="">全部同步状态</option>
            {syncCategories.map((category) => (
              <option key={category} value={category}>{category}</option>
            ))}
          </Select>
          <Select
            aria-label="更多筛选"
            value={view}
            onValueChange={(v) => update("view", v)}
          >
            <option value="all">全部记录</option>
            <option value="conflict">时间冲突</option>
            <option value="attendance">有效出勤</option>
          </Select>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setParams({ tab: "all" })}
          >
            清除全部筛选
          </Button>
          <small style={{ marginLeft: "auto" }}>
            共 {filtered.length} 节课
          </small>
        </div>
        {batchResult && (
          <div
            role="status"
            className="lesson-batch-result row between wrap"
          >
            <span>{batchResult.message}</span>
            <div className="row wrap">
              {batchResult.singleStudentId && can("schedule.create") && (
                <Link
                  className="text-link"
                  to={`/schedule?student=${encodeURIComponent(batchResult.singleStudentId)}`}
                >
                  前往排课管理继续安排剩余课时
                </Link>
              )}
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setBatchResult(null)}
              >
                关闭提示
              </Button>
            </div>
          </div>
        )}
        {canBatchCancel && selectedIds.length > 0 && (
          <div
            role="region"
            aria-label="批量取消操作栏"
            className="lesson-batch-bar row between wrap"
          >
            <div className="row wrap">
              <strong>已选 {selectedIds.length} 节课程</strong>
              {allVisibleSelected &&
                filtered.length > visible.length &&
                selectedIds.length < filtered.length &&
                (hasPersonScope ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setSelectedIds(filtered.map((item) => item.id))}
                  >
                    全选当前筛选的全部 {filtered.length} 节
                  </Button>
                ) : (
                  <small className="muted">
                    如需跨页全选全部 {filtered.length} 节，请先限定学员或搜索姓名
                  </small>
                ))}
            </div>
            <div className="row">
              <Button
                size="sm"
                variant="primary"
                disabled={preview}
                onClick={() => setBatchCancelOpen(true)}
              >
                批量取消（{selectedIds.length} 节）
              </Button>
            </div>
          </div>
        )}
        <div className="table-wrap lesson-records-table">
          <table>
            <thead>
              <tr>
                {canBatchCancel && (
                  <th className="lesson-select-col">
                    <input
                      type="checkbox"
                      aria-label="全选当前页"
                      checked={allVisibleSelected}
                      disabled={preview || !visible.length}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIds((prev) => [
                            ...new Set([...prev, ...visible.map((item) => item.id)]),
                          ]);
                        } else {
                          setSelectedIds([]);
                        }
                      }}
                    />
                  </th>
                )}
                <th>上课时间</th>
                <th>时长</th>
                {delivery && <th>已交付课时</th>}
                <th>课程类型</th>
                <th>学员</th>
                <th>老师</th>
                <th>一级状态</th>
                <th>二级状态</th>
                <th>业务分类</th>
                <th>异常提示</th>
                <th>网络情况</th>
                <th>课时</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((l) => {
                const resolved = outcomeOf(l);
                const noShowHint = teacherNoShowHint(l);
                const labels = recordAttendance(l);
                const overdueReview = isOverdueLesson(l, now) && labels.includes("待核实");
                const exceptionMinutes =
                  resolved.code === "completed_teacher_late" ||
                  resolved.code === "completed_teacher_early" ||
                  resolved.code === "in_teacher_early"
                    ? (l.outcome?.minutes ??
                      l.incident?.minutes ??
                      l.classInTeacherExceptionMinutes)
                    : undefined;
                return (
                  <tr key={l.id} aria-label={`课程 ${l.id}`}>
                    {canBatchCancel && (
                      <td className="lesson-select-col">
                        <input
                          type="checkbox"
                          aria-label={`选择课程 ${l.date} ${l.time}`}
                          checked={selectedSet.has(l.id)}
                          disabled={preview}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds((prev) =>
                                prev.includes(l.id) ? prev : [...prev, l.id],
                              );
                            } else {
                              setSelectedIds((prev) =>
                                prev.filter((id) => id !== l.id),
                              );
                            }
                          }}
                        />
                      </td>
                    )}
                    <td>
                      <button
                        className="text-link"
                        onClick={() => setDetailId(l.id)}
                      >
                        {formatDate(l.date)} {l.time}
                      </button>{" "}
                      <small className="muted">
                        {WEEKDAY_SHORT[lessonWeekday(l.date)]}
                      </small>
                    </td>
                    <td>{l.duration} 分钟</td>
                    {delivery && <td>{l.duration / 25}</td>}
                    <td>
                      <Badge tone={l.kind === "固定课" ? "info" : "neutral"}>
                        {l.kind}
                      </Badge>
                    </td>
                    <td>
                      <Link to={`/students/${l.studentId}`}>
                        {student(l.studentId)?.name}
                      </Link>
                    </td>
                    <td>
                      <Link to={`/teachers/${l.teacherId}`}>
                        {teacher(l.teacherId)?.name}
                      </Link>
                    </td>
                    <td>
                      <Badge tone={resolved.tone}>{resolved.primary}</Badge>
                    </td>
                    <td>
                      <div className="row wrap" style={{ gap: 4 }}>
                        {resolved.subLabel ? (
                          <Badge tone={resolved.tone}>
                            {resolved.subLabel}
                            {exceptionMinutes !== undefined && exceptionMinutes > 0
                              ? `（${exceptionMinutes}分）`
                              : ""}
                          </Badge>
                        ) : (
                          <span className="muted">—</span>
                        )}
                        {resolved.waived && (
                          <Badge tone="info">已豁免</Badge>
                        )}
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
                      {(() => {
                        const showLeaveHint = l.leaveFlag && l.status === "未开始";
                        const issueText = attendanceIssue(l);
                        const conflictLabel =
                          l.conflict && l.status !== "已取消"
                            ? lessonConflictLabel(data, l)
                            : "";
                        const hints: { text: string; className?: string }[] = [];
                        if (noShowHint) hints.push({ text: noShowHint });
                        if (overdueReview) {
                          hints.push({
                            text: "已过计划结束时间，待核实",
                            className: "lesson-overdue",
                          });
                        }
                        if (showLeaveHint) hints.push({ text: "老师请假" });
                        if (issueText) {
                          hints.push({ text: `数据提示：${issueText}` });
                        }
                        if (
                          conflictLabel &&
                          !(showLeaveHint && conflictLabel === "老师请假")
                        ) {
                          hints.push({ text: conflictLabel });
                        }
                        if (!hints.length) return "—";
                        return (
                          <div className="stack" style={{ gap: 2 }}>
                            {hints.map((item) => (
                              <small key={item.text} className={item.className}>
                                {item.text}
                              </small>
                            ))}
                          </div>
                        );
                      })()}
                    </td>
                    <td>
                      {(() => {
                        const netStatus = networkStatusOf(l);
                        if (netStatus === "暂无数据") {
                          return <span className="muted">—</span>;
                        }
                        return (
                          <button
                            type="button"
                            className="ld-table-net-btn"
                            aria-label={`查看 ${l.id} 网络详情`}
                            onClick={() => setDetailId(l.id, "network")}
                          >
                            <Badge tone={netStatus === "网络异常" ? "danger" : "success"}>
                              {netStatus}
                            </Badge>
                          </button>
                        );
                      })()}
                    </td>
                    <td>
                      <div className="row wrap" style={{ gap: 4 }}>
                        <span>
                          {l.deducted
                            ? `已扣 ${l.confirmedUnits ?? 0} 课时`
                            : l.status === "未开始"
                              ? "尚未结算"
                              : resolved.primary === "待确认"
                                ? (creditConfirmation(l)
                                    ? "待确认课时"
                                    : labels.includes("等待回传")
                                      ? "待确认"
                                      : "待核实")
                                : resolved.waived
                                  ? resolved.waiverType === "leader_override"
                                    ? "免扣（组长特批）"
                                    : "免扣（套餐权益）"
                                  : "不扣课时"}
                        </span>
                        {resolved.compensatedUnits ? (
                          <Badge tone="success">
                            补偿 +{resolved.compensatedUnits}
                          </Badge>
                        ) : null}
                      </div>
                    </td>
                    <td>
                      <CourseSyncLink lesson={l} />
                      {showReviewAction(l) &&
                        (l.attendance === "账号待关联"
                          ? can("classin_account.link")
                          : can("lesson.confirm")) && (
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => setReviewingLessonId(l.id)}
                        >
                          {reviewLabel(l)}
                        </Button>
                      )}
                      <Button
                        size="xs"
                        variant="ghost"
                        onClick={() => setDetailId(l.id)}
                      >
                        详情
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!filtered.length && (
          <EmptyState title="没有符合条件的课程" />
        )}
        <ListPagination
          total={filtered.length}
          page={currentPage}
          pageSize={pageSize}
          pageSizeOptions={[25, 50, 100]}
          onPageSizeChange={(nextSize) => {
            setPageSize(nextSize);
            setPage(1);
          }}
          onChange={(p) => {
            setPage(p);
          }}
        />
      </Panel>
      <BatchCancelLessonsModal
        open={batchCancelOpen}
        lessonIds={selectedIds}
        onClose={() => setBatchCancelOpen(false)}
        onCompleted={(result) => {
          setBatchCancelOpen(false);
          setSelectedIds([]);
          setBatchResult(result);
        }}
      />
      <StudentLessonDrawer
        lessonId={detail ? detail.id : null}
        initialTab={detailTab}
        now={now}
        showStudentInDetails
        onClose={() => setDetailId("")}
      />
      <LessonReviewDrawer
        lesson={reviewingLesson}
        now={now}
        onClose={() => setReviewingLessonId("")}
      />
    </div>
  );
}
