import {
  rosterValues,
  rosterHeaders,
  buildStudentVisitExportSheets,
  type StudentVisitExportDetail,
} from "../lib/customerRoster";
import { OrganizationFilters } from "../components/OrganizationFilters";
import {
  studentOrganization,
  organizationView,
  currentVisitMonth,
  recentVisitMonths,
  monthCycleKey,
  parseMonthCycleKey,
  formatVisitCycleLabel,
  formatVisitStarsText,
  resolveStudentCycleVisit,
  matchesVisitFilter,
  VISIT_TAGS,
  visitEventTags,
  isValidVisitMonth,
  visitScreenshots,
  type VisitTag,
} from "@crazytalk/shared";
import StudentRenewalPool from "../components/StudentRenewalPool";
import ListPagination from "../components/ListPagination";
import DataTransferButton from "../components/DataTransferButton";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { businessMode, businessRequest, useDemo, useStateIndexes } from "@crazytalk/shared/react";
import {
  type Student,
  type Lesson,
  canChangeStudentLesson,
  DEMO_TODAY,
  getStudentRiskSummary,
  getStudentSummary,
  addDays,
  isDemoClockEnabled,
  schedulingNow,
} from "@crazytalk/shared";
import {
  Select,
  DatePicker,
  Badge,
  Button,
  Panel,
  PageHeader,
  SearchInput,
  EmptyState,
  Tooltip,
  useToast,
} from "@crazytalk/ui";
import { Plus, ArrowUpDown, SlidersHorizontal, Filter, ChevronDown } from "lucide-react";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
import StudentRecordDrawer from "../components/StudentRecordDrawer";
import type { StudentRecordTarget } from "../lib/studentActivity";
import StudentImport from "../components/StudentImport";
import {
  StudentQuickView,
  StudentActionModal,
  NewStudentModal,
} from "../components/StudentActions";
import { studentFieldGroups, studentFieldValue } from "../lib/studentFields";
import { attendanceSummary } from "../lib/dashboard";
import { downloadTable } from "../lib/export";

const defaultColumns = [
  "name",
  "id",
  "channel",
  "project",
  "orderStatus",
  "teacherName",
  "material",
  "scheduleText",
  "totalUnits",
  "purchaseDate",
];
const studentColumnOrder = [
  "sourceSequence",
  "name",
  "englishName",
  "id",
  "phone",
  "channel",
  "project",
  "orderStatus",
  "purchaseDate",
  "totalUnits",
  "teacherName",
  "material",
  "scheduleText",
  "frequencyText",
  "firstLessonDate",
  "age",
  "gender",
  "personality",
  "foreignTeacherExperience",
  "preferences",
  "legacyComplaints",
  "legacyCompensations",
  "legacyMissed",
  "originalTeacher",
  "firstChangedTeacher",
  "secondChangedTeacher",
  "renewalStatus",
];
const orderStatuses = ["正常", "停课", "结课", "退款"];
const visitFilterValueOptions = [
  { value: "unvisited", label: "未回访" },
  { value: "5", label: "5星" },
  { value: "4", label: "4星" },
  { value: "3", label: "3星" },
  { value: "2", label: "2星" },
  { value: "1", label: "1星" },
] as const;
const visitViewBaseColumns = new Set([
  "select",
  "name",
  "owner",
  "orderStatus",
  "teacherName",
  "balance",
  "actions",
]);
function visitColumnId(cycleKey: string) {
  return `visit:${cycleKey}`;
}
function visitBadgeTone(stars: number): "success" | "neutral" | "danger" {
  if (stars === 5) return "success";
  if (stars <= 2) return "danger";
  return "neutral";
}
function summarizeVisitFilterValues(values: string[], tags: string[]) {
  const orderedValues = visitFilterValueOptions
    .filter((item) => values.includes(item.value))
    .map((item) => item.label);
  const orderedTags = VISIT_TAGS.filter((tag) => tags.includes(tag));
  const combined = [...orderedValues, ...orderedTags];
  if (!combined.length) return "全部结果";
  if (combined.length <= 2) return combined.join("、");
  return `${combined.slice(0, 2).join("、")}等${combined.length}项`;
}
function studentSurveyStatus(s: Student): "已完成" | "待填写" | "未发放" {
  if (s.surveySubmittedAt) return "已完成";
  if (s.surveyToken) return "待填写";
  return "未发放";
}
function matchesBalanceRange(balance: number, range: string) {
  if (!range) return true;
  if (range === "0") return balance === 0;
  if (range === "lte10") return balance <= 10;
  if (range === "lte20") return balance <= 20;
  if (range === "gt20") return balance > 20;
  return true;
}
export default function Students() {
  const { data, can } = useDemo();
  const indexes = useStateIndexes();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const view = params.get("view") || "all";
  useEffect(() => {
    if (!orderStatuses.includes(view)) return;
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (!next.has("orderStatus")) next.set("orderStatus", view);
        next.delete("view");
        return next;
      },
      { replace: true },
    );
  }, [view, setParams]);
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);
  const [quick, setQuick] = useState<string | null>(null);
  const [visitTarget, setVisitTarget] = useState<{
    studentId: string;
    month?: string;
    tags?: VisitTag[];
  } | null>(null);
  const [visitRecordModal, setVisitRecordModal] = useState<{
    studentId: string;
    target: StudentRecordTarget;
  } | null>(null);
  const [cancelTarget, setCancelTarget] = useState<{
    studentId: string;
    lessonId?: string;
    candidateLessonIds: string[];
  } | null>(null);
  const canCancel = can("student.reschedule");
  const canVisit = can("student.edit");
  const [nowMs, setNowMs] = useState(schedulingNow);
  useEffect(() => {
    if (isDemoClockEnabled()) return;
    const timer = window.setInterval(() => setNowMs(schedulingNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const activeBaseMonth = currentVisitMonth(DEMO_TODAY);
  const currentYear = activeBaseMonth.slice(0, 4);
  const recentMonths = useMemo(
    () => recentVisitMonths(activeBaseMonth, 3),
    [activeBaseMonth],
  );
  const recentMonthKeys = useMemo(
    () => recentMonths.map((ym) => monthCycleKey(ym)),
    [recentMonths],
  );
  const visitCycle = params.get("visitCycle") || "";
  const visitValuesRaw = params.get("visitValues") || "";
  const visitTagsRaw = params.get("visitTags") || "";
  const visitValues = useMemo(
    () =>
      visitValuesRaw
        .split(",")
        .map((item) => item.trim())
        .filter((item) =>
          visitFilterValueOptions.some((option) => option.value === item),
        ),
    [visitValuesRaw],
  );
  const visitTags = useMemo(
    () =>
      visitTagsRaw
        .split(",")
        .map((item) => item.trim())
        .filter((item) => (VISIT_TAGS as readonly string[]).includes(item)),
    [visitTagsRaw],
  );
  const visitCycleIsKnownSelectOption =
    visitCycle === "" || recentMonthKeys.includes(visitCycle);
  const [customMonthMode, setCustomMonthMode] = useState(false);
  const customMonthValue =
    parseMonthCycleKey(visitCycle) ??
    (customMonthMode ? activeBaseMonth : "");
  const showCustomMonthPicker =
    customMonthMode || (Boolean(visitCycle) && !visitCycleIsKnownSelectOption);
  const visitCycleSelectValue = showCustomMonthPicker ? "__custom__" : visitCycle;

  const [visitResultOpen, setVisitResultOpen] = useState(false);
  const [headerFilterCycle, setHeaderFilterCycle] = useState<string | null>(null);
  const visitResultRef = useRef<HTMLDivElement>(null);
  const headerFilterRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function onPointerDown(event: PointerEvent) {
      if (
        visitResultOpen &&
        event.target instanceof Node &&
        !visitResultRef.current?.contains(event.target)
      ) {
        setVisitResultOpen(false);
      }
      if (
        headerFilterCycle &&
        event.target instanceof Node &&
        !headerFilterRef.current?.contains(event.target)
      ) {
        setHeaderFilterCycle(null);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setVisitResultOpen(false);
        setHeaderFilterCycle(null);
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [visitResultOpen, headerFilterCycle]);

  const cancellable = useMemo(() => {
    const grouped = new Map<string, Lesson[]>();
    const students = new Map(data.students.map(s => [s.id, s]));
    for (const lesson of data.lessons) {
      if (!canChangeStudentLesson(students.get(lesson.studentId), lesson, nowMs)) continue;
      const lessons = grouped.get(lesson.studentId) ?? [];
      lessons.push(lesson);
      grouped.set(lesson.studentId, lessons);
    }
    for (const lessons of grouped.values())
      lessons.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
    return grouped;
  }, [data.students, data.lessons, nowMs]);
  const visitStudent = visitTarget
    ? data.students.find((s) => s.id === visitTarget.studentId)
    : undefined;
  const visitRecordStudent = visitRecordModal
    ? data.students.find((s) => s.id === visitRecordModal.studentId)
    : undefined;
  const [newOpen, setNew] = useState(false);
  const [importOpen, setImport] = useState(false);
  const [sort, setSort] = useState<SortingState>([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const renewalExportRef = useRef<(() => Promise<void>) | null>(null);
  const [renewalMeta, setRenewalMeta] = useState<{ count: number; exporting: boolean }>({
    count: 0,
    exporting: false,
  });
  const handleRenewalMetaChange = useCallback(
    (next: { count: number; exporting: boolean }) => {
      setRenewalMeta((prev) =>
        prev.count === next.count && prev.exporting === next.exporting ? prev : next,
      );
    },
    [],
  );
  const modeParam = params.get("mode");
  const viewMode: "standard" | "visits" | "renewal" =
    modeParam === "renewal"
      ? "renewal"
      : modeParam === "visits"
        ? "visits"
        : "standard";
  const setViewMode = (nextMode: "standard" | "visits" | "renewal") =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (nextMode === "standard") next.delete("mode");
      else next.set("mode", nextMode);
      if (nextMode !== "renewal") {
        next.delete("renewalMonth");
        next.delete("poolStatus");
        next.delete("owner");
      }
      next.delete("page");
      return next;
    });
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [columnVisibility, setColumnVisibility] = useState<
    Record<string, boolean>
  >(() =>
    Object.fromEntries([
      ...studentFieldGroups.flatMap((group) =>
        group.fields.map((field) => [
          field.key,
          defaultColumns.includes(field.key),
        ]),
      ),
      ["balance", true],
      ["surveyStatus", true],
      ["owner", true],
      ["level", false],
      ...recentMonthKeys.map((cycleKey) => [visitColumnId(cycleKey), true]),
    ]),
  );
  const [creditModal, setCreditModal] = useState<{
    studentId: string;
    initialKind?: "新购" | "续费" | "补偿" | "赠送";
  } | null>(null);
  const update = (key: string, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      value ? next.set(key, value) : next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    });
  const updateVisitFilter = (
    nextCycle: string,
    nextValues: string[],
    nextTags: string[] = visitTags,
  ) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (nextCycle) next.set("visitCycle", nextCycle);
      else next.delete("visitCycle");
      if (nextCycle && nextValues.length) next.set("visitValues", nextValues.join(","));
      else next.delete("visitValues");
      if (nextCycle && nextTags.length) next.set("visitTags", nextTags.join(","));
      else next.delete("visitTags");
      next.delete("page");
      return next;
    });
  };
  const toggleVisitFilterValue = (cycleKey: string, val: string) => {
    const activeBase = visitCycle === cycleKey ? visitValues : [];
    const activeTags = visitCycle === cycleKey ? visitTags : [];
    const nextValues = activeBase.includes(val)
      ? activeBase.filter((item) => item !== val)
      : [...activeBase, val];
    updateVisitFilter(cycleKey, nextValues, activeTags);
  };
  const toggleVisitFilterTag = (cycleKey: string, tag: string) => {
    const activeBase = visitCycle === cycleKey ? visitValues : [];
    const activeTags = visitCycle === cycleKey ? visitTags : [];
    const nextTags = activeTags.includes(tag)
      ? activeTags.filter((item) => item !== tag)
      : [...activeTags, tag];
    updateVisitFilter(cycleKey, activeBase, nextTags);
  };
  const summaries = useMemo(
    () =>
      new Map(
        data.students.map((student) => [
          student.id,
          getStudentSummary(data, student.id, undefined, indexes),
        ]),
      ),
    [data, indexes],
  );
  const riskSummaries = useMemo(
    () =>
      new Map(
        data.students.map((student) => [
          student.id,
          getStudentRiskSummary(data, student.id, undefined, indexes),
        ]),
      ),
    [data, indexes],
  );
  const teacherFor = (s: Student) => summaries.get(s.id)?.teacher.name || "";
  function currentFieldValue(
    s: Student,
    key: Parameters<typeof studentFieldValue>[1],
  ) {
    const summary = summaries.get(s.id);
    if (!summary) return studentFieldValue(s, key);
    switch (key) {
      case "teacherName":
        return summary.teacher.name;
      case "material":
        return summary.progress.material;
      case "scheduleText":
        return summary.scheduleText;
      case "totalUnits":
        return summary.totalUnits;
      case "renewalStatus":
        return s.renewalStatus || summary.renewalStatus;
      case "purchaseDate":
        return summary.purchaseDate;
      case "firstLessonDate":
        return summary.firstLessonDate;
      case "frequencyText":
        return summary.frequencyText;
      default:
        return studentFieldValue(s, key);
    }
  }
  const consecutiveIds = attendanceSummary(
    data.lessons.filter(
      (l) =>
        l.date >= (params.get("from") || "") &&
        l.date <= (params.get("to") || DEMO_TODAY),
    ),
  ).consecutive;
  const matchesView = (s: Student) => {
    if (view === "all") return true;
    if (["正常", "停课", "结课", "退款"].includes(view))
      return s.orderStatus === view;
    if (view === "low")
      return (
        s.orderStatus === "正常" &&
        s.balance > 0 &&
        s.balance <= data.rules.lowBalance
      );
    if (view === "consecutive") return consecutiveIds.includes(s.id);
    if (view === "pending")
      return (
        !(indexes.lessonsByStudentId.get(s.id) ?? []).some(
          (l) => l.status === "未开始",
        ) && !["停课", "结课", "退款"].includes(s.orderStatus)
      );
    if (view === "paused") return s.orderStatus === "停课";
    if (view === "inactive")
      return (
        !!s.lastLesson &&
        s.lastLesson < addDays(DEMO_TODAY, -14) &&
        s.status === "在读"
      );
    return true;
  };
  const riskFilter = params.get("risk") || "";
  const filtered = useMemo(
    () =>
      organizationView(data,params).students.filter(
        (s) =>
          matchesView(s) &&
          (!q ||
            `${s.id} ${s.name} ${s.englishName || ""} ${s.roster?.fields["学生"] || ""} ${s.phone} ${s.groupName}`
              .toLowerCase()
              .includes(q.toLowerCase())) &&
          (!params.get("project") || s.project === params.get("project")) &&
          (["channel", "owner", "orderStatus", "renewalStatus"] as const).every(
            (key) =>
              !params.get(key) ||
              (key === "renewalStatus"
                ? (s.renewalStatus || summaries.get(s.id)?.renewalStatus)
                : s[key]) === params.get(key),
          ) &&
          (!params.get("teacher") || teacherFor(s) === params.get("teacher")) &&
          (!params.get("surveyStatus") || studentSurveyStatus(s) === params.get("surveyStatus")) &&
          matchesBalanceRange(s.balance, params.get("balanceRange") || "") &&
          matchesVisitFilter(s, visitCycle, visitValues, visitTags) &&
          (!riskFilter ||
            (riskFilter === "red"
              ? Boolean(riskSummaries.get(s.id)?.frequentAbsence)
              : riskFilter === "yellow"
                ? Boolean(riskSummaries.get(s.id)?.frequentCancel)
                : Boolean(
                    riskSummaries.get(s.id)?.frequentAbsence ||
                    riskSummaries.get(s.id)?.frequentCancel,
                  ))),
      ),
    [data, params.toString(), riskSummaries],
  );
  const page = Math.min(
    requestedPage,
    Math.max(1, Math.ceil(filtered.length / 25)),
  );
  useEffect(() => {
    const creditKey = params.get("openCredit");
    const renewalKey = params.get("openRenewal");
    const key = renewalKey || creditKey;
    if (!key) return;
    const s = data.students.find(
      (s) => s.id === (data.studentIdAliases?.[key] ?? key),
    );
    if (s) {
      setCreditModal({
        studentId: s.id,
        initialKind: renewalKey ? "续费" : undefined,
      });
    }
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("openCredit");
        next.delete("openRenewal");
        return next;
      },
      { replace: true },
    );
  }, [params, data.students, data.studentIdAliases, setParams]);
  const tempFilteredMonthCycle =
    visitCycle &&
    parseMonthCycleKey(visitCycle) &&
    !recentMonthKeys.includes(visitCycle)
      ? visitCycle
      : "";
  const visitCycleDefs = useMemo(() => {
    const list: { cycleKey: string; label: string; isTemp?: boolean }[] = [
      ...(tempFilteredMonthCycle
        ? [
            {
              cycleKey: tempFilteredMonthCycle,
              label: formatVisitCycleLabel(tempFilteredMonthCycle, currentYear),
              isTemp: true,
            },
          ]
        : []),
      ...recentMonthKeys.map((cycleKey) => ({
        cycleKey,
        label: formatVisitCycleLabel(cycleKey, currentYear),
      })),
    ];
    return list;
  }, [recentMonthKeys, tempFilteredMonthCycle, currentYear]);
  const visitColumnIds = useMemo(
    () => visitCycleDefs.map((item) => visitColumnId(item.cycleKey)),
    [visitCycleDefs],
  );
  const columns = useMemo<ColumnDef<Student>[]>(() => {
    const fields = [...studentFieldGroups.flatMap((group) => group.fields), {key: "id" as const, label: "学员 ID"}];
    const orderedFields = studentColumnOrder.flatMap((key) =>
      fields.filter((field) => field.key === key),
    );
    return [
      {
        id: "select",
        enableSorting: false,
        header: ({ table }) => {
          const visible = table
            .getRowModel()
            .rows.slice((page - 1) * 25, page * 25);
          return (
            <input
              aria-label="选择本页学员"
              type="checkbox"
              checked={
                visible.length > 0 &&
                visible.every((r) => selected[r.original.id])
              }
              onChange={(e) =>
                setSelected((old) => ({
                  ...old,
                  ...Object.fromEntries(
                    visible.map((r) => [r.original.id, e.target.checked]),
                  ),
                }))
              }
            />
          );
        },
        cell: ({ row }) => (
          <input
            aria-label={`选择 ${row.original.name}`}
            type="checkbox"
            checked={!!selected[row.original.id]}
            onChange={(e) =>
              setSelected((old) => ({
                ...old,
                [row.original.id]: e.target.checked,
              }))
            }
          />
        ),
      },
      {
        id: "套餐共用", header: "套餐共用",
        accessorFn: (s) => {
          const shared = data.orders?.filter(pack => pack.studentIds.includes(s.id) && (pack.memberCount ?? pack.studentIds.length) > 1);
          return shared?.length ? "共享套餐" : rosterValues(s, data)["套餐共用"] || "—";
        },
        cell: ({ row, getValue }) => getValue() === "共享套餐"
          ? <Link to={`/students/${row.original.id}?tab=credits`}>共享套餐</Link>
          : String(getValue()),
      },
      ...["拉群日期（充值）","起始教材"].map(label=>({id:label,header:label,accessorFn:(s:Student)=>rosterValues(s,data)[label] || "未填写"})),
      ...orderedFields.filter(f=>f.key!=="material").map(
        (field): ColumnDef<Student> => ({
          id: field.key,
          header: field.label,
          enableSorting: [
            "orderStatus",
            "teacherName",
            "totalUnits",
            "renewalStatus",
          ].includes(field.key),
          accessorFn: (s) => currentFieldValue(s, field.key),
          cell: ({ row, getValue }) => {
            const value = getValue<string | number | null>();
            if (field.key === "name") {
              const risk = riskSummaries.get(row.original.id);
              return (
                <span className="student-name-cell">
                  <Link
                    aria-label={row.original.name}
                    className="student-name"
                    to={`/students/${row.original.id}`}
                  >
                    <strong>{row.original.name}</strong>
                  </Link>
                  {risk?.frequentAbsence && (
                    <span title={`近 14 天学员缺席 ${risk.absenceCount} 次`}>
                      <Badge tone="danger">高危红标</Badge>
                    </span>
                  )}
                  {risk?.frequentCancel && (
                    <span title={`近 14 天学员原因取消 ${risk.cancelCount} 次`}>
                      <Badge tone="warning">预警黄标</Badge>
                    </span>
                  )}
                </span>
              );
            }
            if (field.key === "orderStatus" && value)
              return (
                <Badge
                  tone={
                    value === "正常"
                      ? "success"
                      : value === "退款"
                        ? "danger"
                        : "neutral"
                  }
                >
                  {String(value)}
                </Badge>
              );
            if (field.key === "totalUnits" && value === null)
              return <span className="muted">待核实</span>;
            if (field.key === "scheduleText" && !value)
              return <span className="muted">暂未安排</span>;
            return value === null || value === "" ? (
              <span className="muted">未填写</span>
            ) : (
              String(value)
            );
          },
        }),
      ),
      {
        id: "surveyStatus",
        header: "问卷状态",
        enableSorting: true,
        accessorFn: (s) => studentSurveyStatus(s),
        cell: ({ getValue }) => {
          const status = getValue<"已完成" | "待填写" | "未发放">();
          return (
            <Badge
              tone={
                status === "已完成"
                  ? "success"
                  : status === "待填写"
                    ? "warning"
                    : "neutral"
              }
            >
              {status}
            </Badge>
          );
        },
      },
      {
        id: "balance",
        header: "剩余课时",
        enableSorting: true,
        accessorFn: (s) => s.balance,
        cell: ({ row }) =>
          `${row.original.balance} 课时`,
      },
      { id:"team", header:"所属队伍", accessorFn: s => studentOrganization(data.accounts,s.owner,s.roster,s.ownerAccountId).team },
      { id:"group", header:"所属组别", accessorFn: s => studentOrganization(data.accounts,s.owner,s.roster,s.ownerAccountId).group },
      { accessorKey: "owner", header: "负责教务" },
      {
        id: "level",
        header: "口语基础",
        enableSorting: true,
        accessorFn: (s) => studentFieldValue(s, "level") || "",
        cell: ({ getValue }) => {
          const value = getValue<string>();
          return value || <span className="muted">未填写</span>;
        },
      },
      ...visitCycleDefs.map(
        ({ cycleKey, label }): ColumnDef<Student> => {
          const ym = parseMonthCycleKey(cycleKey) || activeBaseMonth;
          return {
            id: visitColumnId(cycleKey),
            header: label,
            enableSorting: true,
            sortUndefined: "last",
            accessorFn: (s) => {
              const resolved = resolveStudentCycleVisit(s, cycleKey);
              return resolved.kind === "system" || resolved.kind === "legacy_star"
                ? resolved.stars
                : undefined;
            },
            cell: ({ row }) => {
              const student = row.original;
              const resolved = resolveStudentCycleVisit(student, cycleKey);
              if (resolved.kind === "system") {
                const display = formatVisitStarsText(resolved.stars, resolved.tags);
                return (
                  <Tooltip
                    title={`${label}回访${resolved.count > 1 ? ` · 共 ${resolved.count} 次` : ""}`}
                    align="center"
                    closeOnClick
                    content={
                      <div className="visit-tooltip-stack">
                        <div className="visit-tooltip-row">
                          <span className="visit-tooltip-label">综合评价</span>
                          <span className="visit-tooltip-value">{resolved.stars}星</span>
                        </div>
                        {resolved.classStatusStars !== undefined && (
                          <div className="visit-tooltip-row">
                            <span className="visit-tooltip-label">上课状态</span>
                            <span className="visit-tooltip-value">
                              {resolved.classStatusStars}星
                            </span>
                          </div>
                        )}
                        {resolved.tags.length > 0 && (
                          <div className="visit-tooltip-row">
                            <span className="visit-tooltip-label">回访标签</span>
                            <span className="visit-tooltip-value">
                              {resolved.tags.join("、")}
                            </span>
                          </div>
                        )}
                        <div className="visit-tooltip-row">
                          <span className="visit-tooltip-label">登记日期</span>
                          <span className="visit-tooltip-value">{resolved.date}</span>
                        </div>
                        {resolved.operator && (
                          <div className="visit-tooltip-row">
                            <span className="visit-tooltip-label">经办人</span>
                            <span className="visit-tooltip-value">
                              {resolved.operator}
                            </span>
                          </div>
                        )}
                        <div className="visit-tooltip-hint">点击查看回访详情</div>
                      </div>
                    }
                  >
                    <button
                      type="button"
                      className="visit-cell-btn"
                      aria-label={`${student.name} ${label} ${display}`}
                      onClick={() =>
                        setVisitRecordModal({
                          studentId: student.id,
                          target: { kind: "event", id: resolved.eventId },
                        })
                      }
                    >
                      <Badge tone={visitBadgeTone(resolved.stars)}>{display}</Badge>
                    </button>
                  </Tooltip>
                );
              }
              if (resolved.kind === "legacy_star") {
                const display = formatVisitStarsText(resolved.stars, resolved.tags);
                return (
                  <Tooltip
                    title={`${label}回访（历史导入）`}
                    align="center"
                    closeOnClick={canVisit}
                    content={
                      <div className="visit-tooltip-stack">
                        <div className="visit-tooltip-row">
                          <span className="visit-tooltip-label">原始记录</span>
                          <span className="visit-tooltip-value">{resolved.raw}</span>
                        </div>
                        {canVisit && (
                          <div className="visit-tooltip-hint">点击补充系统回访</div>
                        )}
                      </div>
                    }
                  >
                    {canVisit ? (
                      <button
                        type="button"
                        className="visit-cell-btn"
                        aria-label={`${student.name} ${label} ${display}`}
                        onClick={() =>
                          setVisitTarget({
                            studentId: student.id,
                            month: ym,
                          })
                        }
                      >
                        <Badge tone={visitBadgeTone(resolved.stars)}>{display}</Badge>
                      </button>
                    ) : (
                      <span>
                        <Badge tone={visitBadgeTone(resolved.stars)}>{display}</Badge>
                      </span>
                    )}
                  </Tooltip>
                );
              }
              if (resolved.kind === "legacy_text") {
                return (
                  <Tooltip
                    title={`${label}回访（历史导入）`}
                    align="center"
                    closeOnClick={canVisit}
                    content={
                      <div className="visit-tooltip-stack">
                        <div className="visit-tooltip-row">
                          <span className="visit-tooltip-label">原始记录</span>
                          <span className="visit-tooltip-value">{resolved.raw}</span>
                        </div>
                        {canVisit && (
                          <div className="visit-tooltip-hint">点击补充系统回访</div>
                        )}
                      </div>
                    }
                  >
                    {canVisit ? (
                      <button
                        type="button"
                        className="visit-cell-empty"
                        aria-label={`${student.name} ${label} ${resolved.raw}`}
                        onClick={() =>
                          setVisitTarget({
                            studentId: student.id,
                            month: ym,
                          })
                        }
                      >
                        <span className="muted visit-legacy-text">{resolved.raw}</span>
                      </button>
                    ) : (
                      <span className="muted visit-legacy-text">{resolved.raw}</span>
                    )}
                  </Tooltip>
                );
              }
              return canVisit ? (
                <Tooltip content={`点击记录${label}回访`} align="center" closeOnClick>
                  <button
                    type="button"
                    className="visit-cell-empty"
                    aria-label={`记录 ${student.name} ${label}回访`}
                    onClick={() =>
                      setVisitTarget({
                        studentId: student.id,
                        month: ym,
                      })
                    }
                  >
                    <span className="muted">—</span>
                  </button>
                </Tooltip>
              ) : (
                <span className="muted">—</span>
              );
            },
          };
        },
      ),
      {
        id: "actions",
        header: "操作",
        enableSorting: false,
        cell: ({ row }) => {
          const student = row.original;
          const lessons = cancellable.get(student.id) ?? [];
          const unavailable = ["停课", "结课", "退费"].includes(student.status)
            ? `学员已${student.status}` : "暂无可取消的课程";
          return <div className="student-row-actions">
            <Link className="student-name" to={`/students/${row.original.id}`}>
              查看
            </Link>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => setQuick(row.original.id)}
            >
              速览
            </Button>
            {canCancel && <span title={lessons.length ? undefined : unavailable}>
              <Button size="xs" variant="ghost" disabled={!lessons.length}
                onClick={() => setCancelTarget({
                  studentId: student.id,
                  lessonId: lessons.length === 1 ? lessons[0].id : undefined,
                  candidateLessonIds: lessons.map((item) => item.id),
                })}>
                取消课
              </Button>
            </span>}
            {canVisit && <Button size="xs" variant="ghost" onClick={() => setVisitTarget({ studentId: student.id })}>添加回访</Button>}
          </div>;
        },
      },
    ];
  }, [data, selected, page, canCancel, canVisit, cancellable, riskSummaries, visitCycleDefs]);
  const effectiveColumnVisibility = useMemo(() => {
    const next: Record<string, boolean> =
      viewMode === "visits"
        ? Object.fromEntries([
            ...Object.keys(columnVisibility).map((k) => [
              k,
              visitViewBaseColumns.has(k) || visitColumnIds.includes(k),
            ]),
            ...visitColumnIds.map((id) => [id, true]),
          ])
        : {
            ...columnVisibility,
          };
    if (visitCycle) {
      next[visitColumnId(visitCycle)] = true;
    }
    return next;
  }, [viewMode, columnVisibility, visitColumnIds, visitCycle]);
  const table = useReactTable({
    defaultColumn: { enableSorting: false },
    data: filtered,
    columns,
    manualPagination: true,
    state: { sorting: sort, columnVisibility: effectiveColumnVisibility, columnOrder: ["select","sourceSequence","name","id","team","group","owner","surveyStatus","balance",...["orderStatus","teacherName","拉群日期（充值）","起始教材","scheduleText","totalUnits","套餐共用"]] },
    onSortingChange: setSort,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const rows = table.getRowModel().rows;
  const pageRows = rows.slice((page - 1) * 25, page * 25);
  const selectedStudents = filtered.filter((s) => selected[s.id]);
  const exportStudents = async (
    students: Student[],
    mode: "standard" | "visits" = viewMode === "visits" ? "visits" : "standard",
  ) => {
    if (exporting || !students.length) return;
    setExporting(true);
    try {
      if (mode === "standard") {
        const { sheet1 } = buildStudentVisitExportSheets(
          students,
          data,
          [],
          activeBaseMonth,
        );
        await downloadTable("学生信息表", sheet1.headers, sheet1.rows);
        toast(`已导出 ${students.length} 位学员信息`);
        return;
      }
      let visitDetails: StudentVisitExportDetail[];
      if (businessMode()) {
        const res = (await businessRequest("/students/visits/export", "POST", {
          studentIds: students.map((s) => s.id),
        })) as { items: StudentVisitExportDetail[] };
        visitDetails = res.items ?? [];
      } else {
        const idSet = new Set(students.map((s) => s.id));
        visitDetails = data.events
          .filter((ev) => ev.type === "回访" && idSet.has(ev.studentId))
          .map((ev) => ({
            id: ev.id,
            studentId: ev.studentId,
            date: ev.date,
            recordedAt: ev.recordedAt || "",
            stage: ev.visit?.stage || "",
            month: ev.visit?.month || ev.date.slice(0, 7),
            tags: visitEventTags(ev),
            stars: ev.visit?.stars ?? null,
            classStatusStars: ev.visit?.classStatusStars ?? null,
            content: ev.visit?.text || ev.content,
            operator: ev.operator || "",
            screenshotCount: visitScreenshots(ev.visit).length,
          }));
      }
      const { sheet1, sheet2 } = buildStudentVisitExportSheets(
        students,
        data,
        visitDetails,
        activeBaseMonth,
      );
      await downloadTable("学员回访表", sheet1.headers, sheet1.rows, [
        {
          name: "回访明细",
          headers: sheet2.headers,
          rows: sheet2.rows,
        },
      ]);
      toast(`已导出 ${students.length} 位学员的回访汇总与明细`);
    } catch {
      toast("导出未完成，请重试", { tone: "error" });
    } finally {
      setExporting(false);
    }
  };
  const creditStudent = creditModal
    ? data.students.find((s) => s.id === creditModal.studentId)
    : undefined;
  return (
    <>
      <PageHeader
        title="学员中心"
        description="集中查看学生课程信息，进入档案处理教学安排与服务跟进。"
        action={
          <>
            {can("student.import") && (
              <DataTransferButton
                direction="import"
                onClick={() => setImport(true)}
              />
            )}
            {can("student.create") && (
              <Button variant="primary" onClick={() => setNew(true)}>
                <Plus size={16} />
                新建学员
              </Button>
            )}
          </>
        }
      />
      <Panel className="students-list-panel">
        <div className="students-view-bar">
          <div className="students-view-switch" role="group" aria-label="列表视图切换">
            <button
              type="button"
              className={`students-view-tab${viewMode === "standard" ? " is-active" : ""}`}
              aria-pressed={viewMode === "standard"}
              onClick={() => setViewMode("standard")}
            >
              标准视图
            </button>
            <button
              type="button"
              className={`students-view-tab${viewMode === "visits" ? " is-active" : ""}`}
              aria-pressed={viewMode === "visits"}
              onClick={() => setViewMode("visits")}
            >
              回访视图
            </button>
            <button
              type="button"
              className={`students-view-tab${viewMode === "renewal" ? " is-active" : ""}`}
              aria-pressed={viewMode === "renewal"}
              onClick={() => setViewMode("renewal")}
            >
              续费视图
            </button>
          </div>
          <div className="students-view-meta">
            {viewMode === "renewal" ? (
              <>
                {can("student.export") && (
                  <DataTransferButton
                    direction="export"
                    size="sm"
                    loading={renewalMeta.exporting}
                    disabled={!renewalMeta.count}
                    title="导出当前筛选结果的续费名单"
                    onClick={() => void renewalExportRef.current?.()}
                  >
                    导出续费名单
                  </DataTransferButton>
                )}
                <span className="muted">共 {renewalMeta.count} 条记录</span>
              </>
            ) : (
              <>
                {can("student.export") && (
                  <DataTransferButton
                    direction="export"
                    size="sm"
                    loading={exporting}
                    disabled={!filtered.length}
                    title={
                      viewMode === "visits"
                        ? "导出当前筛选结果的学员回访表与明细"
                        : "导出当前筛选结果的学生信息表"
                    }
                    onClick={() =>
                      void exportStudents(
                        filtered,
                        viewMode === "visits" ? "visits" : "standard",
                      )
                    }
                  >
                    {viewMode === "visits" ? "导出回访数据" : "导出学员数据"}
                  </DataTransferButton>
                )}
                <span className="muted">共 {filtered.length} 位学员</span>
                <Button size="sm" onClick={() => setColumnsOpen(!columnsOpen)}>
                  <SlidersHorizontal size={14} />
                  显示列
                </Button>
              </>
            )}
          </div>
        </div>
        {viewMode === "renewal" ? (
          <StudentRenewalPool
            exportRef={renewalExportRef}
            onMetaChange={handleRenewalMetaChange}
            onRenew={(studentId) =>
              setCreditModal({ studentId, initialKind: "续费" })
            }
            onVisit={(studentId) =>
              setVisitTarget({ studentId, tags: ["续费跟进"] })
            }
            onQuickView={setQuick}
          />
        ) : (
          <>
        <div className="toolbar">
          <SearchInput
            value={q}
            onChange={(v) => update("q", v)}
            placeholder="搜索学员 ID、姓名或手机号"
          />
          {(() => {
            const visibleByOrg = organizationView(data, params).students;
            const channelFilter = params.get("channel") || "";
            const channelEntry = channelFilter
              ? data.catalog.find((c) => c.type === "渠道" && c.name === channelFilter)
              : undefined;
            const channelOptions = [
              ...new Set([
                ...data.catalog.filter((c) => c.type === "渠道" && c.enabled).map((c) => c.name),
                ...visibleByOrg.map((s) => s.channel).filter(Boolean),
              ]),
            ];
            const projectOptions = [
              ...new Set([
                ...data.catalog
                  .filter(
                    (p) =>
                      p.type === "项目" &&
                      p.enabled &&
                      (!channelEntry || p.channelIds?.includes(channelEntry.id)),
                  )
                  .map((p) => p.name),
                ...visibleByOrg
                  .filter((s) => !channelFilter || s.channel === channelFilter)
                  .map((s) => s.project)
                  .filter(Boolean),
              ]),
            ];
            return (
              <>
                <Select
                  aria-label="渠道筛选"
                  value={channelFilter}
                  onValueChange={(nextChannel) => {
                    setParams((current) => {
                      const next = new URLSearchParams(current);
                      nextChannel ? next.set("channel", nextChannel) : next.delete("channel");
                      const curProject = next.get("project");
                      if (nextChannel && curProject) {
                        const targetCh = data.catalog.find(
                          (c) => c.type === "渠道" && c.name === nextChannel,
                        );
                        const linked =
                          (targetCh &&
                            data.catalog.some(
                              (p) =>
                                p.type === "项目" &&
                                p.name === curProject &&
                                p.channelIds?.includes(targetCh.id),
                            )) ||
                          visibleByOrg.some(
                            (s) => s.channel === nextChannel && s.project === curProject,
                          );
                        if (!linked) next.delete("project");
                      }
                      next.delete("page");
                      return next;
                    });
                  }}
                >
                  <option value="">全部渠道</option>
                  {channelOptions.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </Select>
                <Select
                  aria-label="项目筛选"
                  value={params.get("project") || ""}
                  onValueChange={(v) => update("project", v)}
                >
                  <option value="">全部项目</option>
                  {projectOptions.map((v) => (
                    <option key={v} value={v}>{v}</option>
                  ))}
                </Select>
              </>
            );
          })()}
          {(
            [
              ["teacher", "上课老师"],
              ["orderStatus", "订单状态"],
              ["renewalStatus", "是否续课"],
            ] as const
          ).map(([key, label]) => (
            <Select
              key={key}
              aria-label={`${key==="renewalStatus" ? "续费状态" : label}筛选`}
              value={params.get(key) || ""}
              onValueChange={(v) => update(key, v)}
            >
              <option value="">全部{key==="renewalStatus" ? "续费状态" : label}</option>
              {[
                ...new Set(
                  organizationView(data,params).students
                    .map((s) =>
                      key === "teacher"
                        ? teacherFor(s)
                        : key === "renewalStatus"
                          ? (s.renewalStatus || summaries.get(s.id)?.renewalStatus) || ""
                          : s[key],
                    )
                    .filter(Boolean),
                ),
              ].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          ))}
          <OrganizationFilters data={data}/>
          <Select
            aria-label="问卷状态筛选"
            value={params.get("surveyStatus") || ""}
            onValueChange={(v) => update("surveyStatus", v)}
          >
            <option value="">全部问卷状态</option>
            <option value="已完成">已完成</option>
            <option value="待填写">待填写</option>
            <option value="未发放">未发放</option>
          </Select>
          <Select
            aria-label="剩余课时筛选"
            value={params.get("balanceRange") || ""}
            onValueChange={(v) => update("balanceRange", v)}
          >
            <option value="">全部课时</option>
            <option value="0">0 课时</option>
            <option value="lte10">≤10 课时</option>
            <option value="lte20">≤20 课时</option>
            <option value="gt20">&gt;20 课时</option>
          </Select>
          <Select
            aria-label="预警标签筛选"
            value={riskFilter}
            onValueChange={(v) => update("risk", v)}
          >
            <option value="">全部预警状态</option>
            <option value="any">全部预警（红标/黄标）</option>
            <option value="red">高危红标（缺席频繁）</option>
            <option value="yellow">预警黄标（请假频繁）</option>
          </Select>
          <Select
            aria-label="回访月份筛选"
            value={visitCycleSelectValue}
            onValueChange={(nextValue) => {
              if (nextValue === "__custom__") {
                setCustomMonthMode(true);
                const targetMonth = parseMonthCycleKey(visitCycle) || activeBaseMonth;
                updateVisitFilter(monthCycleKey(targetMonth), visitValues, visitTags);
                return;
              }
              setCustomMonthMode(false);
              updateVisitFilter(
                nextValue,
                nextValue ? visitValues : [],
                nextValue ? visitTags : [],
              );
            }}
          >
            <option value="">全部回访月份</option>
            {[...recentMonthKeys].reverse().map((cycleKey, idx) => {
              const label = formatVisitCycleLabel(cycleKey, currentYear);
              const prefix = idx === 0 ? "本月" : idx === 1 ? "上月" : "前月";
              return (
                <option key={cycleKey} value={cycleKey}>
                  {prefix}（{label}）
                </option>
              );
            })}
            <option value="__custom__">指定月份…</option>
          </Select>
          {showCustomMonthPicker && (
            <div className="visit-month-picker">
              <DatePicker
                placeholder="选择回访月份"
                mode="month"
                value={customMonthValue}
                onValueChange={(nextMonth) => {
                  if (nextMonth && isValidVisitMonth(nextMonth)) {
                    updateVisitFilter(monthCycleKey(nextMonth), visitValues, visitTags);
                  }
                }}
              />
            </div>
          )}
          {Boolean(visitCycle) && (
            <div className="visit-result-dropdown" ref={visitResultRef}>
              <Button
                size="sm"
                aria-label="回访结果筛选"
                aria-expanded={visitResultOpen}
                onClick={() => setVisitResultOpen((prev) => !prev)}
              >
                {summarizeVisitFilterValues(visitValues, visitTags)}
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
              {visitResultOpen && (
                <div className="visit-filter-popover" role="dialog" aria-label="选择回访结果">
                  <div className="visit-filter-presets">
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => updateVisitFilter(visitCycle, ["unvisited"], [])}
                    >
                      未回访
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => updateVisitFilter(visitCycle, ["5", "4", "3", "2", "1"], visitTags)}
                    >
                      已回访
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => updateVisitFilter(visitCycle, ["1", "2"], visitTags)}
                    >
                      低分(1–2星)
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => updateVisitFilter(visitCycle, [], [])}
                    >
                      清空
                    </Button>
                  </div>
                  <div className="visit-filter-options">
                    {visitFilterValueOptions.map((option) => (
                      <label className="select-row" key={option.value}>
                        <input
                          type="checkbox"
                          checked={visitValues.includes(option.value)}
                          onChange={() => toggleVisitFilterValue(visitCycle, option.value)}
                        />
                        {option.label}
                      </label>
                    ))}
                  </div>
                  <div className="visit-filter-tags">
                    <span className="visit-filter-section-label">回访标签</span>
                    <div className="visit-filter-options">
                      {VISIT_TAGS.map((tag) => (
                        <label className="select-row" key={tag}>
                          <input
                            type="checkbox"
                            checked={visitTags.includes(tag)}
                            onChange={() => toggleVisitFilterTag(visitCycle, tag)}
                          />
                          {tag}
                        </label>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
        {view !== "all" && !orderStatuses.includes(view) && (
          <p className="student-detail-note">
            正在查看看板筛选结果。
            <Button size="xs" variant="ghost" onClick={() => setParams({})}>
              清除筛选
            </Button>
          </p>
        )}
        {columnsOpen && (
          <div className="inset stack students-columns-panel" style={{ marginBottom: 16 }}>
            <div className="row wrap">
              {table
                .getAllLeafColumns()
                .filter(
                  (c) =>
                    !["select", "actions"].includes(c.id) &&
                    !c.id.startsWith("visit:"),
                )
                .map((c) => (
                  <label className="select-row" key={c.id}>
                    <input
                      type="checkbox"
                      checked={c.getIsVisible()}
                      onChange={c.getToggleVisibilityHandler()}
                    />
                    {String(c.columnDef.header)}
                  </label>
                ))}
            </div>
            <div className="students-columns-visits">
              <div className="row wrap between">
                <strong className="students-columns-subtitle">月度回访字段</strong>
                <div className="row wrap">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setColumnVisibility((old) => ({
                        ...old,
                        ...Object.fromEntries(
                          recentMonthKeys.map((k) => [visitColumnId(k), true]),
                        ),
                      }))
                    }
                  >
                    默认近3月
                  </Button>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() =>
                      setColumnVisibility((old) => ({
                        ...old,
                        ...Object.fromEntries(visitColumnIds.map((id) => [id, false])),
                      }))
                    }
                  >
                    隐藏回访
                  </Button>
                </div>
              </div>
              <div className="row wrap">
                {table
                  .getAllLeafColumns()
                  .filter((c) => c.id.startsWith("visit:"))
                  .map((c) => (
                    <label className="select-row" key={c.id}>
                      <input
                        type="checkbox"
                        checked={c.getIsVisible()}
                        onChange={c.getToggleVisibilityHandler()}
                      />
                      {String(c.columnDef.header)}
                    </label>
                  ))}
              </div>
            </div>
          </div>
        )}
        {rows.length ? (
          <div className="table-wrap">
            <table className="students-table">
              <thead>
                {table.getHeaderGroups().map((h) => (
                  <tr key={h.id}>
                    {h.headers.map((c) => {
                      const isVisitCol = c.column.id.startsWith("visit:");
                      const cycleKey = isVisitCol ? c.column.id.slice(6) : "";
                      const isFilteredCycle =
                        isVisitCol && visitCycle === cycleKey;
                      const hasActiveHeaderFilter =
                        isFilteredCycle && (visitValues.length > 0 || visitTags.length > 0);
                      const headerLabel = String(c.column.columnDef.header);
                      return (
                        <th
                          key={c.id}
                          className={
                            isVisitCol
                              ? `visit-col${isFilteredCycle ? " visit-col-filtered" : ""}`
                              : undefined
                          }
                        >
                          <div className={isVisitCol ? "visit-th-inner" : undefined}>
                            {c.column.getCanSort() ? (
                              <button
                                className="table-sort"
                                onClick={c.column.getToggleSortingHandler()}
                              >
                                {flexRender(
                                  c.column.columnDef.header,
                                  c.getContext(),
                                )}
                                <ArrowUpDown size={12} />
                              </button>
                            ) : (
                              flexRender(
                                c.column.columnDef.header,
                                c.getContext(),
                              )
                            )}
                            {isVisitCol && (
                              <button
                                type="button"
                                className={`visit-th-filter-btn${hasActiveHeaderFilter ? " is-active" : ""}`}
                                aria-label={`筛选${headerLabel}回访`}
                                aria-expanded={headerFilterCycle === cycleKey}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setHeaderFilterCycle((curr) =>
                                    curr === cycleKey ? null : cycleKey,
                                  );
                                }}
                              >
                                <Filter size={12} aria-hidden="true" />
                              </button>
                            )}
                          </div>
                          {isVisitCol && headerFilterCycle === cycleKey && (
                            <div
                              ref={headerFilterRef}
                              className="visit-filter-popover visit-header-popover"
                              role="dialog"
                              aria-label={`${headerLabel}回访筛选`}
                            >
                              <div className="visit-filter-presets">
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => {
                                    setSort([{ id: c.column.id, desc: false }]);
                                    setHeaderFilterCycle(null);
                                  }}
                                >
                                  星级升序
                                </Button>
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => {
                                    setSort([{ id: c.column.id, desc: true }]);
                                    setHeaderFilterCycle(null);
                                  }}
                                >
                                  星级降序
                                </Button>
                              </div>
                              <div className="visit-filter-options">
                                {visitFilterValueOptions.map((option) => (
                                  <label className="select-row" key={option.value}>
                                    <input
                                      type="checkbox"
                                      checked={
                                        visitCycle === cycleKey &&
                                        visitValues.includes(option.value)
                                      }
                                      onChange={() =>
                                        toggleVisitFilterValue(cycleKey, option.value)
                                      }
                                    />
                                    {option.label}
                                  </label>
                                ))}
                              </div>
                              <div className="visit-filter-tags">
                                <span className="visit-filter-section-label">回访标签</span>
                                <div className="visit-filter-options">
                                  {VISIT_TAGS.map((tag) => (
                                    <label className="select-row" key={tag}>
                                      <input
                                        type="checkbox"
                                        checked={
                                          visitCycle === cycleKey &&
                                          visitTags.includes(tag)
                                        }
                                        onChange={() =>
                                          toggleVisitFilterTag(cycleKey, tag)
                                        }
                                      />
                                      {tag}
                                    </label>
                                  ))}
                                </div>
                              </div>
                              {isFilteredCycle && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() => {
                                    updateVisitFilter("", [], []);
                                    setHeaderFilterCycle(null);
                                  }}
                                >
                                  清除筛选
                                </Button>
                              )}
                            </div>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.id}>
                    {r.getVisibleCells().map((c) => {
                      const isVisitCol = c.column.id.startsWith("visit:");
                      const isFilteredCycle =
                        isVisitCol && visitCycle === c.column.id.slice(6);
                      return (
                        <td
                          key={c.id}
                          className={
                            isVisitCol
                              ? `visit-col${isFilteredCycle ? " visit-col-filtered" : ""}`
                              : undefined
                          }
                        >
                          {flexRender(c.column.columnDef.cell, c.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState
            title="没有符合条件的学员"
            description="试试其他关键词，或清除当前筛选。"
          />
        )}
        <ListPagination
          total={filtered.length}
          page={page}
          onChange={(p) => update("page", String(p))}
        />
        {selectedStudents.length > 0 && (
          <div
            className="batch-bar students-batch-bar"
            role="region"
            aria-label="学员批量操作"
          >
            <span>已选 {selectedStudents.length} 位学员</span>
            <div className="row">
              {can("student.export") && (
                <DataTransferButton
                  direction="export"
                  size="sm"
                  loading={exporting}
                  onClick={() =>
                    void exportStudents(
                      selectedStudents,
                      viewMode === "visits" ? "visits" : "standard",
                    )
                  }
                >
                  {viewMode === "visits" ? "导出回访数据" : "导出学员数据"}
                </DataTransferButton>
              )}
              <Button variant="primary" size="sm" onClick={() => setSelected({})}>
                取消选择
              </Button>
            </div>
          </div>
        )}
          </>
        )}
      </Panel>
      {canVisit && visitStudent && (
        <StudentActionModal
          key={`${visitStudent.id}:${visitTarget?.month || ""}:${visitTarget?.tags?.join(",") || ""}`}
          student={visitStudent}
          action="visit"
          initialVisitMonth={visitTarget?.month}
          initialVisitTags={visitTarget?.tags}
          onClose={() => setVisitTarget(null)}
        />
      )}
      {visitRecordStudent && visitRecordModal && (
        <StudentRecordDrawer
          student={visitRecordStudent}
          target={visitRecordModal.target}
          onClose={() => setVisitRecordModal(null)}
          onOpenFeedback={() => setVisitRecordModal(null)}
          onOpenLesson={() => setVisitRecordModal(null)}
          onOpen={(nextTarget) =>
            setVisitRecordModal({
              studentId: visitRecordStudent.id,
              target: nextTarget,
            })
          }
        />
      )}
      {canCancel && cancelTarget && (
        <StudentLessonDrawer
          lessonId={cancelTarget.lessonId ?? null}
          studentId={cancelTarget.studentId}
          candidateLessonIds={cancelTarget.candidateLessonIds}
          cancelDirectly
          onClose={() => setCancelTarget(null)}
        />
      )}
      <StudentQuickView id={quick} onClose={() => setQuick(null)} />
      <NewStudentModal open={newOpen} onClose={() => setNew(false)} />
      {creditStudent && creditModal && (
        <StudentActionModal
          key={`${creditStudent.id}:${creditModal.initialKind || ""}`}
          student={creditStudent}
          action="credit"
          initialKind={creditModal.initialKind}
          onClose={() => setCreditModal(null)}
        />
      )}
      <StudentImport open={importOpen} onClose={() => setImport(false)} />
    </>
  );
}
export { default as StudentDetail } from "./StudentDetail";
