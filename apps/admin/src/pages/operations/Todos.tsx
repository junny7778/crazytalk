import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  formatBeijingDateTime,
  isOpsRole,
  type AdminTodoItem,
  type Leave,
  type Lesson,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Check, Square } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Panel,
  SearchInput,
  Select,
  StatCard,
  Tabs,
  Tooltip,
} from "@crazytalk/ui";
import { LeaveReviewModal } from "../../components/LeaveReviewModal";
import { VerifyExternalCancelModal } from "../../components/VerifyExternalCancelModal";
import ListPagination, { useListPage } from "../../components/ListPagination";
import { tone, useBusinessAction } from "./common";
import "./operations.css";

type TodoKindFilterValue =
  | Exclude<AdminTodoItem["kind"], "task_other" | "sync_issue">
  | "teacher_leave_urgent"
  | "teacher_leave_advance"
  | "cancel_verify"
  | "task_other_legacy";

const baseKindOptions: { value: TodoKindFilterValue; label: string }[] = [
  { value: "offboard_notice", label: "离职通知" },
  { value: "offboard_rebooking", label: "离职重排课" },
  { value: "leave_review", label: "请假/取消课审批" },
  { value: "teacher_leave_urgent", label: "24h内临时请假" },
  { value: "teacher_leave_advance", label: "老师请假（24h外）" },
  { value: "missed_checkin", label: "未上班打卡" },
  { value: "teacher_absence", label: "老师未到堂" },
  { value: "student_absence", label: "学员未到堂" },
  { value: "in_class_network", label: "课中网络异常" },
  { value: "student_frequent_cancel", label: "请假频繁" },
  { value: "student_frequent_absence", label: "缺席频繁" },
  { value: "renewal_due", label: "待续费跟进" },
  { value: "cancel_verify", label: "取消课核实" },
  { value: "feedback", label: "学员反馈" },
];

const ownerRoleOptions = [
  { value: "ops", label: "教务侧（含协同）" },
  { value: "tm", label: "TM 侧（含协同）" },
  { value: "ops_and_tm", label: "仅教务与TM协同" },
] as const;

function parseKindParam(raw: string | null): string[] {
  if (!raw || raw === "全部") return [];
  const expanded = raw
    .split(",")
    .map((item) => item.trim())
    .filter(
      (item) =>
        Boolean(item) &&
        item !== "全部" &&
        item !== "sync_issue" &&
        item !== "availability_conflict",
    )
    .flatMap((item) =>
      item === "teacher_leave"
        ? ["teacher_leave_urgent", "teacher_leave_advance"]
        : [item],
    );
  return [...new Set(expanded)];
}

function normalizeMultiFilter(prev: string[], next: string[]): string[] {
  // Clicking "全部" while specific options are active resets back to all ([])
  if (prev.length > 0 && next.includes("全部")) {
    return [];
  }
  return next.filter((item) => item !== "全部");
}

function shortTime(value?: string): string {
  if (!value) return "—";
  const formatted = formatBeijingDateTime(value);
  return formatted ? formatted.slice(5, 16) : "—";
}

function kindBadgeTone(
  item: AdminTodoItem,
): "success" | "warning" | "danger" | "info" | "neutral" {
  switch (item.kind) {
    case "missed_checkin":
    case "offboard_notice":
    case "leave_review":
    case "student_frequent_cancel":
    case "renewal_due":
      return "warning";
    case "teacher_absence":
    case "student_absence":
    case "in_class_network":
    case "student_frequent_absence":
    case "sync_issue":
      return "danger";
    case "feedback":
      return item.categoryLabel === "ClassIn 评价" ? "danger" : "warning";
    case "teacher_leave":
      return item.urgent ? "danger" : "info";
    case "offboard_rebooking":
    case "availability_conflict":
      return "info";
    default:
      return "neutral";
  }
}

function renderInlineSummary(text: string) {
  return text.split(/(\d{2}:\d{2}[–-]\d{2}:\d{2})/g).map((part, idx) =>
    /^\d{2}:\d{2}[–-]\d{2}:\d{2}$/.test(part) ? (
      <span className="todos-time" key={idx}>
        {part}
      </span>
    ) : (
      part
    ),
  );
}

function isElementTruncated(el: HTMLElement | null): boolean {
  if (!el) return false;
  return (
    el.scrollHeight > el.clientHeight + 1 ||
    el.scrollWidth > el.clientWidth + 1
  );
}

function useOverflowDetection<
  T1 extends HTMLElement = HTMLSpanElement,
  T2 extends HTMLElement = HTMLElement,
>(measureKey: string) {
  const firstRef = useRef<T1 | null>(null);
  const secondRef = useRef<T2 | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);

  const checkTruncated = useCallback(
    () =>
      isElementTruncated(firstRef.current) ||
      isElementTruncated(secondRef.current),
    [],
  );

  useLayoutEffect(() => {
    let active = true;
    const update = () => {
      if (!active) return;
      const next = checkTruncated();
      setIsTruncated((prev) => (prev === next ? prev : next));
    };

    update();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(update);
      if (firstRef.current) observer.observe(firstRef.current);
      if (secondRef.current) observer.observe(secondRef.current);
    }

    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(update).catch(() => {});
    }

    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [checkTruncated, measureKey]);

  return { firstRef, secondRef, isTruncated, checkTruncated };
}

function TodoFactCell({ item }: { item: AdminTodoItem }) {
  const isTaskOther = item.kind === "task_other";
  const measureKey = `${item.kind}|${item.title}|${item.summary}`;
  const { firstRef, secondRef, isTruncated, checkTruncated } =
    useOverflowDetection<HTMLSpanElement, HTMLElement>(measureKey);

  const fullText = item.summary || item.title;
  const tooltipContent =
    isTaskOther && item.summary ? (
      <div className="todos-tooltip-stack">
        <div className="todos-tooltip-lead">{item.title}</div>
        <div className="todos-tooltip-detail">
          {renderInlineSummary(item.summary)}
        </div>
      </div>
    ) : (
      <div className="todos-tooltip-detail">
        {renderInlineSummary(fullText)}
      </div>
    );

  const cellClassName = isTruncated
    ? "todos-fact-cell is-truncated"
    : "todos-fact-cell";

  return (
    <Tooltip
      title="事项说明"
      content={tooltipContent}
      shouldOpen={checkTruncated}
      side="top"
      align="start"
      openDelay={120}
      closeDelay={100}
    >
      {isTaskOther ? (
        <div className={cellClassName}>
          <span
            ref={firstRef}
            className={
              item.summary
                ? "todos-fact-title is-single-line"
                : "todos-fact-title"
            }
          >
            {item.title}
          </span>
          {item.summary && (
            <small ref={secondRef} className="muted todos-note-ellipsis">
              {item.summary}
            </small>
          )}
        </div>
      ) : (
        <div className={cellClassName}>
          <span ref={firstRef} className="todos-fact-title">
            {renderInlineSummary(fullText)}
          </span>
        </div>
      )}
    </Tooltip>
  );
}

function TodoResultCell({ text }: { text: string }) {
  const { firstRef, isTruncated, checkTruncated } =
    useOverflowDetection<HTMLSpanElement>(text);

  return (
    <Tooltip
      title="处理说明"
      content={
        <div className="todos-tooltip-detail">{renderInlineSummary(text)}</div>
      }
      shouldOpen={checkTruncated}
      side="top"
      align="start"
      openDelay={120}
      closeDelay={100}
    >
      <div
        className={
          isTruncated ? "todos-fact-cell is-truncated" : "todos-fact-cell"
        }
      >
        <span ref={firstRef} className="todos-result-text">
          {text}
        </span>
      </div>
    </Tooltip>
  );
}

export default function Todos() {
  const { data, roleId, accountId, preview } = useDemo();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const run = useBusinessAction();

  const allTodos = useMemo(
    () =>
      (data.adminTodos ?? []).filter(
        (item) =>
          item.kind !== "sync_issue" && item.kind !== "availability_conflict",
      ),
    [data.adminTodos],
  );
  const [statusTab, setStatusTab] = useState<"待处理" | "已完成">(() => {
    const statusParam = searchParams.get("status");
    return statusParam === "done" || statusParam === "已完成" ? "已完成" : "待处理";
  });
  const [viewMode, setViewMode] = useState<"all" | "mine" | "actionable">("all");
  const [ownerRoleFilter, setOwnerRoleFilter] = useState<string[]>([]);
  const [kindFilter, setKindFilter] = useState<string[]>(() =>
    parseKindParam(searchParams.get("kind")),
  );
  const [ownerFilter, setOwnerFilter] = useState("全部");
  const [query, setQuery] = useState(() => searchParams.get("q") || "");

  useEffect(() => {
    const nextKinds = parseKindParam(searchParams.get("kind"));
    if (nextKinds.length > 0) {
      setKindFilter(nextKinds);
    }
    const statusParam = searchParams.get("status");
    if (statusParam === "done" || statusParam === "已完成") {
      setStatusTab("已完成");
    } else if (statusParam === "pending" || statusParam === "待处理") {
      setStatusTab("待处理");
    }
    const qParam = searchParams.get("q");
    if (qParam) {
      setQuery(qParam);
    }
  }, [searchParams]);

  const [completing, setCompleting] = useState<AdminTodoItem | null>(null);
  const [resultNote, setResultNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [confirmOffboard, setConfirmOffboard] = useState<AdminTodoItem | null>(
    null,
  );
  const [offboardBusy, setOffboardBusy] = useState(false);
  const [reviewingLeave, setReviewingLeave] = useState<Leave | null>(null);
  const [verifyingCancelLesson, setVerifyingCancelLesson] =
    useState<Lesson | null>(null);
  const [ackingId, setAckingId] = useState<string | null>(null);

  const pendingTodos = useMemo(
    () => allTodos.filter((item) => item.status === "待处理"),
    [allTodos],
  );
  const completedTodos = useMemo(
    () => allTodos.filter((item) => item.status === "已完成"),
    [allTodos],
  );
  const minePendingCount = useMemo(
    () => pendingTodos.filter((item) => item.mine).length,
    [pendingTodos],
  );
  const opsPendingCount = useMemo(
    () =>
      pendingTodos.filter(
        (item) => item.ownerRole === "ops" || item.ownerRole === "ops_and_tm",
      ).length,
    [pendingTodos],
  );
  const tmPendingCount = useMemo(
    () =>
      pendingTodos.filter(
        (item) => item.ownerRole === "tm" || item.ownerRole === "ops_and_tm",
      ).length,
    [pendingTodos],
  );

  const ownerNames = useMemo(() => {
    const names = new Set<string>();
    for (const item of allTodos) {
      if (item.opsOwnerName) names.add(item.opsOwnerName);
      if (item.tmOwnerName) names.add(item.tmOwnerName);
      if (!item.opsOwnerName && !item.tmOwnerName && item.ownerName) {
        names.add(item.ownerName);
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [allTodos]);

  const hasLegacyOtherTasks = useMemo(
    () =>
      allTodos.some(
        (item) =>
          item.kind === "task_other" && item.categoryLabel !== "取消课核实",
      ),
    [allTodos],
  );
  const kindOptions = useMemo(
    () =>
      hasLegacyOtherTasks
        ? [
            ...baseKindOptions,
            { value: "task_other_legacy" as const, label: "其他跟进" },
          ]
        : baseKindOptions,
    [hasLegacyOtherTasks],
  );

  const keyword = query.trim().toLowerCase();
  const baseList = statusTab === "待处理" ? pendingTodos : completedTodos;
  const filtered = useMemo(() => {
    return baseList.filter((item) => {
      if (viewMode === "mine" && !item.mine) return false;
      if (viewMode === "actionable" && !item.canAct) return false;
      if (ownerRoleFilter.length > 0) {
        const matchesRole = ownerRoleFilter.some((role) => {
          if (role === "ops") {
            return (
              item.ownerRole === "ops" || item.ownerRole === "ops_and_tm"
            );
          }
          if (role === "tm") {
            return (
              item.ownerRole === "tm" || item.ownerRole === "ops_and_tm"
            );
          }
          return item.ownerRole === role;
        });
        if (!matchesRole) return false;
      }
      if (kindFilter.length > 0) {
        const matchesKind = kindFilter.some((kind) => {
          if (kind === "teacher_leave_urgent") {
            return item.kind === "teacher_leave" && Boolean(item.urgent);
          }
          if (kind === "teacher_leave_advance") {
            return item.kind === "teacher_leave" && !item.urgent;
          }
          if (kind === "cancel_verify") {
            return item.categoryLabel === "取消课核实";
          }
          if (kind === "task_other_legacy") {
            return (
              item.kind === "task_other" &&
              item.categoryLabel !== "取消课核实"
            );
          }
          return item.kind === kind;
        });
        if (!matchesKind) return false;
      }
      if (ownerFilter !== "全部") {
        const matchesOwner =
          item.ownerName === ownerFilter ||
          item.opsOwnerName === ownerFilter ||
          item.tmOwnerName === ownerFilter;
        if (!matchesOwner) return false;
      }
      if (keyword) {
        const text = [
          item.categoryLabel,
          item.title,
          item.summary,
          item.leaveReason,
          item.ownerName,
          item.opsOwnerName,
          item.tmOwnerName,
          item.studentName,
          item.teacherName,
          item.completedBy,
          item.result,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!text.includes(keyword)) return false;
      }
      return true;
    });
  }, [
    baseList,
    viewMode,
    ownerRoleFilter,
    kindFilter,
    ownerFilter,
    keyword,
  ]);

  const {
    rows: visible,
    page: currentPage,
    setPage,
  } = useListPage(filtered);
  const isStaffOps = roleId === "admin" || isOpsRole(roleId);
  const hasFilters =
    viewMode !== "all" ||
    ownerRoleFilter.length > 0 ||
    kindFilter.length > 0 ||
    ownerFilter !== "全部" ||
    Boolean(query.trim());

  const ownerRoleTitle = ownerRoleFilter.length
    ? ownerRoleOptions
        .filter((opt) => ownerRoleFilter.includes(opt.value))
        .map((opt) => opt.label)
        .join("、")
    : "全部角色";
  const kindTitle = kindFilter.length
    ? kindOptions
        .filter((opt) => kindFilter.includes(opt.value))
        .map((opt) => opt.label)
        .join("、")
    : "全部类型";

  function resetFilters() {
    setViewMode("all");
    setOwnerRoleFilter([]);
    setKindFilter([]);
    setOwnerFilter("全部");
    setQuery("");
  }

  function applyStatFilter(
    nextView: "all" | "mine",
    nextOwnerRole: string,
  ) {
    setStatusTab("待处理");
    setViewMode(nextView);
    setOwnerRoleFilter(nextOwnerRole === "全部" ? [] : [nextOwnerRole]);
    setKindFilter([]);
    setOwnerFilter("全部");
    setQuery("");
  }

  function isProxyAction(item: AdminTodoItem): boolean {
    if (!accountId) return false;
    if (item.ownerAccountIds.length > 0) {
      return !item.ownerAccountIds.includes(accountId);
    }
    const me = data.accounts.find((a) => a.id === accountId);
    return Boolean(
      me && item.ownerName !== "待分配" && item.ownerName !== me.name,
    );
  }

  async function submitComplete() {
    if (!completing || submitting) return;
    setSubmitting(true);
    try {
      let ok = false;
      if (completing.taskId) {
        ok = await run({
          type: "task.complete",
          id: completing.taskId,
          result: resultNote.trim() || undefined,
        });
      } else if (completing.checkInId) {
        ok = await run({
          type: "checkin.resolve",
          id: completing.checkInId,
          note: resultNote.trim() || undefined,
        });
      } else if (completing.kind === "in_class_network" && completing.lessonId) {
        ok = await run({
          type: "lesson.networkAlert.resolve",
          lessonId: completing.lessonId,
          note: resultNote.trim() || undefined,
        });
      } else if (completing.kind === "feedback" && completing.feedbackId) {
        const fb = data.feedback.find((item) => item.id === completing.feedbackId);
        ok = await run({
          type: "feedback.customer",
          id: completing.feedbackId,
          progress: "已完成",
          result: fb?.customerResult || "处理成功",
          note: resultNote.trim() || fb?.processNote || "确认学员无异议，已结单",
        });
      } else if (completing.lessonId && completing.person) {
        ok = await run({
          type: "lesson.attendanceFollowUp.resolve",
          lessonId: completing.lessonId,
          person: completing.person,
          note: resultNote.trim() || undefined,
        });
      }
      if (ok) {
        setCompleting(null);
        setResultNote("");
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function submitDirectOffboardNotify() {
    if (
      !confirmOffboard ||
      !confirmOffboard.teacherId ||
      !confirmOffboard.studentId ||
      offboardBusy
    ) {
      return;
    }
    setOffboardBusy(true);
    try {
      const ok = await run({
        type: "teacher.offboard.notifyStudent",
        teacherId: confirmOffboard.teacherId,
        studentId: confirmOffboard.studentId,
        notified: true,
      });
      if (ok) {
        setConfirmOffboard(null);
      }
    } finally {
      setOffboardBusy(false);
    }
  }

  function normalizeOwnerDisplayName(name?: string): {
    text: string;
    unassigned: boolean;
  } {
    const trimmed = name?.trim() ?? "";
    if (!trimmed || trimmed === "待分配" || trimmed === "待分配 TM") {
      return { text: "待分配", unassigned: true };
    }
    return { text: trimmed, unassigned: false };
  }

  function renderOwnerCell(item: AdminTodoItem) {
    const orgText = [item.team, item.group].filter(Boolean).join(" / ");
    const rows: Array<{
      role: string;
      text: string;
      unassigned: boolean;
      orgTooltip?: string;
    }> =
      item.ownerRole === "ops_and_tm"
        ? [
            {
              role: "教务",
              ...normalizeOwnerDisplayName(item.opsOwnerName),
              orgTooltip: orgText || undefined,
            },
            {
              role: "TM",
              ...normalizeOwnerDisplayName(item.tmOwnerName),
            },
          ]
        : item.ownerRole === "tm"
          ? [
              {
                role: "TM",
                ...normalizeOwnerDisplayName(item.tmOwnerName || item.ownerName),
              },
            ]
          : item.ownerRole === "admin"
            ? [
                {
                  role: "管理员",
                  ...normalizeOwnerDisplayName(item.ownerName),
                },
              ]
            : [
                {
                  role: "教务",
                  ...normalizeOwnerDisplayName(
                    item.opsOwnerName || item.ownerName,
                  ),
                  orgTooltip: orgText || undefined,
                },
              ];

    return (
      <div className="todos-owner-cell">
        {rows.map((entry) => {
          const showOrgTooltip = !entry.unassigned && Boolean(entry.orgTooltip);
          const line = (
            <div
              key={showOrgTooltip ? undefined : entry.role}
              className={
                showOrgTooltip
                  ? "todos-owner-line has-tooltip"
                  : "todos-owner-line"
              }
            >
              <span className="todos-owner-role">{entry.role}</span>
              <span
                className={
                  entry.unassigned
                    ? "todos-owner-name is-unassigned"
                    : "todos-owner-name"
                }
              >
                {entry.text}
              </span>
            </div>
          );

          if (!showOrgTooltip) return line;
          return (
            <Tooltip
              key={entry.role}
              content={entry.orgTooltip}
              openDelay={0}
              closeDelay={60}
              side="top"
              align="start"
            >
              {line}
            </Tooltip>
          );
        })}
      </div>
    );
  }

  async function handleAck(item: AdminTodoItem) {
    if (!item.notificationId || preview || ackingId) return;
    setAckingId(item.notificationId);
    try {
      await run({ type: "notification.ack", id: item.notificationId });
    } finally {
      setAckingId(null);
    }
  }

  function renderAcksCell(item: AdminTodoItem, allowAck: boolean) {
    const firstAck = item.acks?.[0];
    if (firstAck) {
      const detailTitle = `${firstAck.name} ${shortTime(firstAck.at)}`;
      return (
        <div className="todos-acks-cell">
          <div className="todos-acks-meta">
            <span
              className={allowAck ? "todos-acked-names" : "todos-acks-text"}
              title={detailTitle}
            >
              {allowAck && <Check size={12} aria-hidden="true" />}
              <span>{firstAck.name}</span>
            </span>
            <small className="muted todos-time">{shortTime(firstAck.at)}</small>
          </div>
        </div>
      );
    }

    if (!allowAck || !item.notificationId) {
      return <span className="muted">—</span>;
    }

    return (
      <div className="todos-acks-cell">
        <button
          type="button"
          className="todos-ack-btn"
          disabled={preview || ackingId === item.notificationId}
          onClick={() => handleAck(item)}
        >
          <Square size={12} aria-hidden="true" />
          <span>我已知晓</span>
        </button>
      </div>
    );
  }

  return (
    <div className="stack">
      <PageHeader
        title="待办事项"
        description="全局统一待办清单，清晰展示对应负责教务/TM、通知知晓人与实际处理人；教务休假时其他教务可直接协助代办。"
      />

      <section className="grid-4" aria-label="待办概览">
        <StatCard
          label="全局待处理"
          value={pendingTodos.length}
          note="全团队当前未完结事项"
          onClick={() => applyStatFilter("all", "全部")}
        />
        <StatCard
          label="我负责的待办"
          value={minePendingCount}
          note="归属我名下的待处理事项"
          onClick={() => applyStatFilter("mine", "全部")}
        />
        <StatCard
          label="教务侧待办"
          value={opsPendingCount}
          note={isStaffOps ? "含我可协助代办的教务事项" : "教务及协同待办"}
          onClick={() => applyStatFilter("all", "ops")}
        />
        <StatCard
          label="TM 侧待办"
          value={tmPendingCount}
          note="老师考勤及协同事项"
          onClick={() => applyStatFilter("all", "tm")}
        />
      </section>

      <Panel>
        <div className="todos-header-bar">
          <Tabs
            value={statusTab}
            onChange={(value) =>
              setStatusTab(value === "已完成" ? "已完成" : "待处理")
            }
            items={[
              { value: "待处理", label: `待处理（${pendingTodos.length}）` },
              { value: "已完成", label: `已完成（${completedTodos.length}）` },
            ]}
          />
          <small className="muted">
            显示 {filtered.length} / 共 {baseList.length} 条
          </small>
        </div>

        <div className="toolbar todos-toolbar">
          <Select
            className="ops-filter-select"
            aria-label="视角筛选"
            value={viewMode}
            onValueChange={(value) =>
              setViewMode(
                value === "mine" || value === "actionable" ? value : "all",
              )
            }
          >
            <option value="all">全部待办</option>
            <option value="mine">我负责的</option>
            <option value="actionable">我可处理</option>
          </Select>

          <Select
            multiple
            checkboxOptions
            className="ops-filter-select todos-multi-select"
            aria-label="负责角色筛选"
            title={ownerRoleTitle}
            value={ownerRoleFilter.length ? ownerRoleFilter : ["全部"]}
            onValueChange={(next) =>
              setOwnerRoleFilter((prev) => normalizeMultiFilter(prev, next))
            }
          >
            <option value="全部">全部角色</option>
            {ownerRoleOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>

          <Select
            multiple
            checkboxOptions
            className="ops-filter-select todos-multi-select"
            aria-label="待办类型筛选"
            title={kindTitle}
            value={kindFilter.length ? kindFilter : ["全部"]}
            onValueChange={(next) =>
              setKindFilter((prev) => normalizeMultiFilter(prev, next))
            }
          >
            <option value="全部">全部类型</option>
            {kindOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </Select>

          <Select
            className="ops-filter-select"
            aria-label="原负责人筛选"
            value={ownerFilter}
            onValueChange={setOwnerFilter}
          >
            <option value="全部">全部负责人</option>
            {ownerNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>

          <SearchInput
            value={query}
            onChange={setQuery}
            placeholder="搜索学员、老师或内容"
          />

          {hasFilters && (
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              重置筛选
            </Button>
          )}
        </div>

        <div className="table-wrap">
          <table className="todos-table">
            <thead>
              {statusTab === "待处理" ? (
                <tr>
                  <th>类型</th>
                  <th>学员</th>
                  <th>老师</th>
                  <th>事项说明</th>
                  <th>负责人</th>
                  <th>知晓人</th>
                  <th>产生时间</th>
                  <th>操作</th>
                </tr>
              ) : (
                <tr>
                  <th>类型</th>
                  <th>学员</th>
                  <th>老师</th>
                  <th>事项说明</th>
                  <th>原负责人</th>
                  <th>实际处理人</th>
                  <th>知晓人</th>
                  <th>处理说明</th>
                </tr>
              )}
            </thead>
            <tbody>
              {visible.map((item) => (
                <tr key={item.id}>
                  <td>
                    <Badge tone={kindBadgeTone(item)}>
                      {item.categoryLabel}
                    </Badge>
                  </td>
                  <td>
                    {item.studentName ? (
                      item.canNavigateStudent && item.studentId ? (
                        <Link
                          className="todos-entity-link"
                          to={`/students/${encodeURIComponent(item.studentId)}`}
                        >
                          {item.studentName}
                        </Link>
                      ) : (
                        <span>{item.studentName}</span>
                      )
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    {item.teacherName ? (
                      item.canNavigateTeacher && item.teacherId ? (
                        <Link
                          className="todos-entity-link"
                          to={`/teachers/${encodeURIComponent(item.teacherId)}`}
                        >
                          {item.teacherName}
                        </Link>
                      ) : (
                        <span>{item.teacherName}</span>
                      )
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="todos-fact-col">
                    <TodoFactCell item={item} />
                  </td>
                  <td>{renderOwnerCell(item)}</td>
                  {statusTab === "待处理" ? (
                    <>
                      <td>{renderAcksCell(item, true)}</td>
                      <td className="todos-time muted">
                        {shortTime(item.createdAt)}
                      </td>
                      <td>
                        <div className="todos-actions">
                          {item.canReviewLeave && item.leaveId && (
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={preview}
                              onClick={() => {
                                const target = data.leaves.find(
                                  (lv) => lv.id === item.leaveId,
                                );
                                if (target) setReviewingLeave(target);
                              }}
                            >
                              去审批
                            </Button>
                          )}
                          {item.canVerifyExternalCancel && item.lessonId && (
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={preview}
                              onClick={() => {
                                const target = data.lessons.find(
                                  (l) => l.id === item.lessonId,
                                );
                                if (target) setVerifyingCancelLesson(target);
                              }}
                            >
                              去核实
                            </Button>
                          )}
                          {item.canDirectNotifyOffboard && (
                            <Button
                              size="xs"
                              variant="secondary"
                              disabled={preview}
                              onClick={() => setConfirmOffboard(item)}
                            >
                              确认已通知
                            </Button>
                          )}
                          {item.actionPath && item.canNavigate && (
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => navigate(item.actionPath!)}
                            >
                              {item.actionLabel || "去处理"}
                            </Button>
                          )}
                          {item.completionMode !== "auto" && item.canAct && (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={preview}
                              onClick={() => {
                                setCompleting(item);
                                setResultNote("");
                              }}
                            >
                              完成
                            </Button>
                          )}
                          {!item.canAct && !item.canNavigate && (
                            <span className="muted">
                              {item.ownerRole === "tm"
                                ? item.ownerAccountIds.length > 0
                                  ? "仅直属 TM 处理"
                                  : "待分配 TM"
                                : item.ownerRole === "admin"
                                  ? "需同步权限"
                                  : "跨组只读"}
                            </span>
                          )}
                        </div>
                      </td>
                    </>
                  ) : (
                    <>
                      <td>
                        <div className="todos-done-cell">
                          <div className="todos-done-actor">
                            <span>{item.completedBy || "—"}</span>
                            {item.isProxyCompletion && (
                              <Badge tone={tone("待确认")}>代办</Badge>
                            )}
                          </div>
                          {item.completedAt && (
                            <small className="muted todos-time">
                              {shortTime(item.completedAt)}
                            </small>
                          )}
                        </div>
                      </td>
                      <td>{renderAcksCell(item, false)}</td>
                      <td className="todos-result-col">
                        {item.result ? (
                          <TodoResultCell text={item.result} />
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!filtered.length && (
          <EmptyState
            title={
              statusTab === "待处理"
                ? "当前没有符合条件的待处理事项"
                : "当前没有已完成的待办记录"
            }
          />
        )}

        <ListPagination
          total={filtered.length}
          page={currentPage}
          onChange={setPage}
        />
      </Panel>

      <Modal
        open={Boolean(completing)}
        onClose={() => {
          if (!submitting) setCompleting(null);
        }}
        title="标记待办已完成"
        width={460}
        footer={
          <>
            <Button disabled={submitting} onClick={() => setCompleting(null)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submitting}
              onClick={submitComplete}
            >
              确认完成
            </Button>
          </>
        }
      >
        {completing && (
          <div className="stack">
            <p>
              <strong>{completing.title}</strong>
            </p>
            <p className="muted">
              原负责人：{completing.ownerName}
              {isProxyAction(completing)
                ? "（当前操作将记为你本人代办完成）"
                : ""}
            </p>
            <Field label="处理说明（选填）">
              <textarea
                rows={3}
                value={resultNote}
                onChange={(e) => setResultNote(e.target.value)}
                placeholder="例如：已电话联系学员并协调后续安排"
              />
            </Field>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(confirmOffboard)}
        onClose={() => {
          if (!offboardBusy) setConfirmOffboard(null);
        }}
        title="确认已通知学员老师离职"
        width={460}
        footer={
          <>
            <Button
              disabled={offboardBusy}
              onClick={() => setConfirmOffboard(null)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={offboardBusy}
              onClick={submitDirectOffboardNotify}
            >
              确认已通知
            </Button>
          </>
        }
      >
        {confirmOffboard && (
          <div className="stack">
            <p>
              <strong>{confirmOffboard.title}</strong>
            </p>
            <p className="muted">{confirmOffboard.summary}</p>
            <p className="muted">
              原负责教务：{confirmOffboard.ownerName}
              {isProxyAction(confirmOffboard)
                ? "（将记录为由你协助代办确认）"
                : ""}
            </p>
          </div>
        )}
      </Modal>

      <LeaveReviewModal
        leave={reviewingLeave}
        onClose={() => setReviewingLeave(null)}
      />

      <VerifyExternalCancelModal
        lesson={verifyingCancelLesson}
        onClose={() => setVerifyingCancelLesson(null)}
      />
    </div>
  );
}
