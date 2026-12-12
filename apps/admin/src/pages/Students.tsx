import {rosterValues,rosterHeaders} from "../lib/customerRoster";
import { OrganizationFilters } from "../components/OrganizationFilters";
import {studentOrganization, organizationView} from "@crazytalk/shared";
import ListPagination from "../components/ListPagination";
import DataTransferButton from "../components/DataTransferButton";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useDemo, useStateIndexes } from "@crazytalk/shared/react";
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
  Badge,
  Button,
  Panel,
  PageHeader,
  SearchInput,
  EmptyState,
  useToast,
} from "@crazytalk/ui";
import { Plus, ArrowUpDown, SlidersHorizontal } from "lucide-react";
import { StudentLessonDrawer } from "../components/StudentLessonDrawer";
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
function studentSurveyStatus(s: Student): "已完成" | "待填写" | "未发放" {
  if (s.surveySubmittedAt) return "已完成";
  if (s.surveyToken) return "待填写";
  return "未发放";
}
function matchesBalanceRange(balance: number, range: string) {
  if (!range) return true;
  if (range === "0") return balance === 0;
  if (range === "1-8") return balance > 0 && balance <= 8;
  if (range === "9-24") return balance > 8 && balance <= 24;
  if (range === "25+") return balance > 24;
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
  const [visitId, setVisitId] = useState<string | null>(null);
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
  const visitStudent = data.students.find(s => s.id === visitId);
  const [newOpen, setNew] = useState(false);
  const [importOpen, setImport] = useState(false);
  const [sort, setSort] = useState<SortingState>([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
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
    ]),
  );
  const [creditStudentId, setCreditStudentId] = useState<string | null>(null);
  const update = (key: string, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      value ? next.set(key, value) : next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    });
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
    const key = params.get("openCredit");
    if (!key) return;
    const s = data.students.find(
      (s) => s.id === (data.studentIdAliases?.[key] ?? key),
    );
    if (s) setCreditStudentId(s.id);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("openCredit");
        return next;
      },
      { replace: true },
    );
  }, [params, data.students, setParams]);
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
            {canVisit && <Button size="xs" variant="ghost" onClick={() => setVisitId(student.id)}>添加回访</Button>}
          </div>;
        },
      },
    ];
  }, [data, selected, page, canCancel, canVisit, cancellable, riskSummaries]);
  const table = useReactTable({
    defaultColumn: { enableSorting: false },
    data: filtered,
    columns,
    manualPagination: true,
    state: { sorting: sort, columnVisibility, columnOrder: ["select","sourceSequence","name","id","team","group","owner","surveyStatus","balance",...["orderStatus","teacherName","拉群日期（充值）","起始教材","scheduleText","totalUnits","套餐共用"]] },
    onSortingChange: setSort,
    onColumnVisibilityChange: setColumnVisibility,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });
  const rows = table.getRowModel().rows;
  const pageRows = rows.slice((page - 1) * 25, page * 25);
  const selectedStudents = filtered.filter((s) => selected[s.id]);
  const exportStudents = async (students: Student[]) => {
    if (exporting || !students.length) return;
    setExporting(true);
    try {
      await downloadTable("学生信息表", ["学员ID", "学生中文名", "学生英文名", ...rosterHeaders], students.map(s => {
        const values = rosterValues(s, data);
        return [s.id, s.chineseName, s.englishName || "", ...rosterHeaders.map(key => values[key] ?? "")];
      }));
      toast(`已导出 ${students.length} 位学员的资料`);
    } catch {
      toast("导出未完成，请重试", { tone: "error" });
    } finally {
      setExporting(false);
    }
  };
  const creditStudent = data.students.find((s) => s.id === creditStudentId);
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
            {can("student.export") && (
              <DataTransferButton
                direction="export"
                onClick={() => void exportStudents(filtered)}
                loading={exporting}
                disabled={!filtered.length}
                title="导出当前筛选结果的完整资料"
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
            <option value="">全部剩余课时</option>
            <option value="0">0 课时</option>
            <option value="1-8">1–8 课时</option>
            <option value="9-24">9–24 课时</option>
            <option value="25+">25 课时及以上</option>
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
          <div className="toolbar-spacer" />
          <span className="muted">共 {filtered.length} 位学员</span>
          <Button size="sm" onClick={() => setColumnsOpen(!columnsOpen)}>
            <SlidersHorizontal size={14} />
            显示列
          </Button>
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
          <div className="inset row wrap" style={{ marginBottom: 16 }}>
            {table
              .getAllLeafColumns()
              .filter((c) => !["select", "actions"].includes(c.id))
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
        )}
        {rows.length ? (
          <div className="table-wrap">
            <table className="students-table">
              <thead>
                {table.getHeaderGroups().map((h) => (
                  <tr key={h.id}>
                    {h.headers.map((c) => (
                      <th key={c.id}>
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
                          flexRender(c.column.columnDef.header, c.getContext())
                        )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.id}>
                    {r.getVisibleCells().map((c) => (
                      <td key={c.id}>
                        {flexRender(c.column.columnDef.cell, c.getContext())}
                      </td>
                    ))}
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
                  onClick={() => void exportStudents(selectedStudents)}
                >
                  导出数据
                </DataTransferButton>
              )}
              <Button variant="primary" size="sm" onClick={() => setSelected({})}>
                取消选择
              </Button>
            </div>
          </div>
        )}
      </Panel>
      {canVisit && visitStudent && <StudentActionModal key={visitStudent.id} student={visitStudent} action="visit" onClose={() => setVisitId(null)} />}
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
      {creditStudent && (
        <StudentActionModal
          student={creditStudent}
          action="credit"
          onClose={() => setCreditStudentId(null)}
        />
      )}
      <StudentImport open={importOpen} onClose={() => setImport(false)} />
    </>
  );
}
export { default as StudentDetail } from "./StudentDetail";
