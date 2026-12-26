import { isDemoClockEnabled, operationsNow } from "@crazytalk/shared";
import { useQuery } from "@tanstack/react-query";

import { Fragment, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Coins,
  SlidersHorizontal,
  Wallet,
} from "lucide-react";
import {
  Link,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  DEMO_TODAY,
  effectiveTeacherOfficeRate,
  formatBeijingDateTime,
  halfMonthStatement,
  payrollReadiness,
  payDates,
  payPeriod,
  resolveLessonOutcome,
  type DemoState,
  type HalfMonthRecord,
  roundPay,
  rulesForPeriod,
  type HalfMonthCommand,
  type PayEntry,
} from "@crazytalk/shared";
import {
  businessAccountId,
  businessMode,
  businessRequest,
  useDemo,
} from "@crazytalk/shared/react";
import {
  Avatar,
  Badge,
  Button,
  Modal,
  Field,
  PageHeader,
  Panel,
  Select,
  SearchInput,
  StatCard,
  Tabs,
  Tooltip,
} from "@crazytalk/ui";
import { exportCsv, money, tone, useBusinessAction } from "./common";
import DataTransferButton from "../../components/DataTransferButton";
import {
  attendanceIssue,
  personAttendance,
  teacherNoShowHint,
} from "../../lib/lessonAttendance";
import ListPagination, {
  LIST_PAGE_SIZE,
  useListPage,
} from "../../components/ListPagination";
import "./operations.css";

type RuleKey = Exclude<
  keyof ReturnType<typeof rulesForPeriod>,
  | "absentRatio"
  | "studentCancelMinutes"
  | "absenceMultiple"
  | "shortCancelMultiple"
  | "earlyCancelMultiple"
  | "teacherNetworkMultiple"
>;
const ruleGroups: {
  title: string;
  details: { label: string; text: string }[];
  fields: [RuleKey, string][];
}[] = [
  {
    title: "底薪与缺席",
    details: [
      {
        label: "学员缺席 / 操作失误（学员已通知）",
        text: "NP 老师按固定金额发放课酬（50 分钟 2 课时自动 ×2），SO 办公室不计薪；OP 老师按排班底薪正常发放。",
      },
      {
        label: "老师缺席 / 师生双缺席",
        text: "本节不计底薪（OP 老师同步扣减对应底薪），并按每课时固定金额扣除违约金（50 分钟 2 课时自动 ×2）。",
      },
      {
        label: "操作失误（老师已通知）",
        text: "属于老师端原因未正常授课，本节不计底薪，不额外扣除违约金。",
      },
    ],
    fields: [
      ["studentAbsentNpPay", "学员缺席 NP 固定课酬（₱/课时）"],
      ["teacherAbsentFine", "老师缺席/双缺席扣款（₱/课时）"],
    ],
  },
  {
    title: "全勤与奖励",
    details: [
      {
        label: "全勤奖（PAB）发放条件",
        text: "当期有效完课课时达到全勤门槛，且当期无全勤异常记录即可发放。",
      },
      {
        label: "取消当期全勤奖的情形",
        text: "当期出现老师迟到、早退、缺席、请假、取消课程、离职、教材错误、老师网络故障、操作失误（老师已通知），或存在 TM 核实的差评。",
      },
      {
        label: "好评奖与复购奖",
        text: "好评按学员评价时间计入当期；复购按学员续费确认并归属后发放对应奖金。",
      },
    ],
    fields: [
      ["attendanceUnits", "全勤门槛（课时）"],
      ["attendanceAward", "全勤奖金（₱）"],
      ["praise", "好评奖金（₱）"],
      ["renewal", "复购奖金（₱）"],
    ],
  },
  {
    title: "迟到、早退与取消扣款",
    details: [
      {
        label: "老师迟到",
        text: "开课迟到未满判缺席时长（默认 10 分钟）时按分钟扣款，达到单节上限封顶；达到或超过该时长则直接判定为「老师缺席」。",
      },
      {
        label: "老师早退",
        text: "早退未满判退课时长（默认 5 分钟）时按分钟扣款，达到单节上限封顶；达到或超过该时长则转为「课中-老师早退」，本节不计底薪、返还学员课时，不再另扣违约金。",
      },
      {
        label: "同时迟到与早退",
        text: "同一节课既迟到又早退时，仅按迟到口径处理，不重复扣款。",
      },
      {
        label: "老师课前取消与网络问题",
        text: "开课前 24 小时内取消、1~5 天取消及老师网络设备故障，均不计底薪并按固定金额/课时扣款（50 分钟 ×2）；提前超过 5 天请假不扣款。",
      },
    ],
    fields: [
      ["latePerMinute", "老师迟到每分钟扣款（₱）"],
      ["lateCap", "老师迟到每节扣款上限（₱）"],
      ["lateLimit", "老师迟到判缺席时长（分钟）"],
      ["earlyLeavePerMinute", "老师早退每分钟扣款（₱）"],
      ["earlyLeaveCap", "老师早退每节扣款上限（₱）"],
      ["earlyLeaveLimit", "老师早退判退课时长（分钟）"],
      ["teacherCancel24hFine", "老师 24 小时内取消扣款（₱/课时）"],
      ["teacherCancel1To5dFine", "老师 1-5 天取消扣款（₱/课时）"],
      ["teacherNetworkFine", "老师网络设备问题扣款（₱/课时）"],
    ],
  },
  {
    title: "差评扣款",
    details: [
      {
        label: "触发条件",
        text: "学员差评须经 TM 核实并判定「处理成功」后，才会计入当期工资单扣款。",
      },
      {
        label: "扣款计算",
        text: "按涉事课程对应的老师单节课时酬金 × 差评扣款比例计算。",
      },
      {
        label: "后续抵消",
        text: "如需减免或退回已扣款项，可另记抵消记录冲回，不直接删除原扣款记录，保证账目可追溯。",
      },
    ],
    fields: [["complaintRatio", "差评扣款比例（%）"]],
  },
];
const groups: PayEntry["category"][] = [
  "底薪",
  "奖金",
  "扣款",
  "人工调整",
  "待核",
];
const sum = (
  rows: PayEntry[],
  side: "teacher" | "office",
  category?: PayEntry["category"],
) =>
  roundPay(
    rows
      .filter((row) => !category || row.category === category)
      .reduce((n, row) => n + row[side], 0),
  );

function payNumber(value: number) {
  return roundPay(value).toLocaleString("en-PH", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function signedPayNumber(value: number) {
  const rounded = roundPay(value);
  if (rounded === 0) return "0";
  return (rounded > 0 ? "+" : "-") + payNumber(Math.abs(rounded));
}

function stripCurrency(text: string) {
  return text.replaceAll("₱", "");
}

function normalizeMultiFilter(prev: string[], next: string[]): string[] {
  if (prev.length > 0 && next.includes("全部")) return [];
  return next.filter((item) => item !== "全部");
}

function toMinute(time: string) {
  return Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
}

function renderListAmount(
  value: number,
  kind: "plain" | "credit" | "debit" | "signed" = "plain",
) {
  const rounded = roundPay(value);
  if (rounded === 0) return <span className="payroll-zero">0</span>;
  if (kind === "debit") {
    return (
      <span className="payroll-debit">-{payNumber(Math.abs(rounded))}</span>
    );
  }
  if (rounded < 0) {
    return (
      <span className="payroll-debit">-{payNumber(Math.abs(rounded))}</span>
    );
  }
  if (kind === "credit" || kind === "signed") {
    return <span className="payroll-credit">+{payNumber(rounded)}</span>;
  }
  return payNumber(rounded);
}

function nextPayrollChange(rows: PayEntry[], period: string) {
  const now = operationsNow();
  const closing = Date.parse(payDates(period).at(-1) + "T00:00:00+08:00");
  return rows.reduce(
    (next, row) =>
      row.nextChangeAt && row.nextChangeAt > now
        ? Math.min(next, row.nextChangeAt)
        : next,
    closing > now ? closing : Infinity,
  );
}

function usePayrollBoundary(
  next: number,
  refresh: () => void,
  refetch: () => Promise<unknown>,
) {
  useEffect(() => {
    if (isDemoClockEnabled() || !Number.isFinite(next)) return;
    let timer: number;
    function schedule() {
      const delay = next - operationsNow();
      if (delay > 0) {
        timer = window.setTimeout(schedule, Math.min(delay, 2_147_483_647));
      } else {
        refresh();
        if (businessMode()) void refetch();
      }
    }
    schedule();
    return () => window.clearTimeout(timer);
  }, [next, refresh, refetch]);
}

function usePayrollPreview(
  period: string,
  payrollRevision: number,
  enabled: boolean,
  teacherId?: string,
) {
  return useQuery({
    queryKey: ["half-month-payroll", businessAccountId(), payrollRevision, teacherId ?? "all", period],
    queryFn: async ({ signal }) =>
      (await businessRequest(
        "/payroll/half-month?period=" +
          period +
          (teacherId ? "&teacherId=" + encodeURIComponent(teacherId) : ""),
        "GET",
        undefined,
        signal,
      )) as Record<string, ReturnType<typeof halfMonthStatement>>,
    enabled: businessMode() && enabled,
    refetchInterval: (query) =>
      Object.values(query.state.data ?? {}).some((statement) =>
        statement.rows.some(
          (row) => row.category === "等待" || row.category === "待核",
        ),
      )
        ? 30_000
        : false,
  });
}

export default function HalfMonthPayroll() {
  const { period, teacherId } = useParams();
  return period && teacherId ? (
    <StatementPage key={period + teacherId} period={period} teacherId={teacherId} />
  ) : (
    <PayrollList />
  );
}

function PayrollList() {
  const { data, can, payrollRevision } = useDemo();
  const run = useBusinessAction();
  const [params, setParams] = useSearchParams();
  const requestedTab = params.get("tab");
  const tab =
    requestedTab === "rates" || requestedTab === "rules"
      ? requestedTab
      : "period";
  const view =
    params.get("view") ?? (requestedTab === "office" ? "office" : "teacher");
  const selectedPeriod = payPeriod.safeParse(params.get("period"));
  const period = selectedPeriod.success ? selectedPeriod.data : currentPeriod();
  const [periodCount, setPeriodCount] = useState(48);
  const periods = useMemo(() => {
    const options = previousPeriods(currentPeriod(), periodCount);
    if (!options.includes(period)) options.push(period);
    return options;
  }, [period, periodCount]);
  const so = params.get("so");
  const search = params.get("q") ?? "";
  const rawStatus = params.get("status");
  const status =
    rawStatus === "待确认" || rawStatus === "已确认" ? rawStatus : "";
  function updateFilters(values: Record<string, string | null>) {
    const next = new URLSearchParams(params);
    next.delete("page");
    for (const [key, value] of Object.entries(values)) {
      if (value === null) next.delete(key);
      else next.set(key, value);
    }
    setParams(next, { replace: true });
  }
  const online = businessMode();
  const allowed = can("field.pay_amount");
  const preview = usePayrollPreview(
    period,
    payrollRevision,
    allowed && tab === "period",
  );
  const [tick, refresh] = useReducer((value: number) => value + 1, 0);
  const statements = useMemo(() => {
    if (!allowed || tab !== "period" || (online && !preview.data)) return [];
    const days = payDates(period);
    const first = days[0],
      end = days[days.length - 1];
    return data.teachers.flatMap((teacher) => {
      const record = data.halfMonthPayroll?.find(
        (r) => r.teacherId === teacher.id && r.period === period,
      );
      const statement = online
        ? preview.data![teacher.id]
        : halfMonthStatement(data, teacher, period);
      if (!statement) return [];
      const inService =
        teacher.status !== "已离职" &&
        (!teacher.startDate || teacher.startDate <= end);
      const accrued = statement.rows.some(
        (r) => !["mode", "teacher-rate", "office", "schedule"].includes(r.key),
      );
      const hasLesson = data.lessons.some(
        (l) => l.teacherId === teacher.id && l.date >= first && l.date <= end,
      );
      if (!record && !inService && !accrued && !hasLesson) return [];
      return [{ teacher, statement, record }];
    });
  }, [allowed, tab, online, preview.data, data, period, tick]);
  const next = statements.reduce(
    (earliest, { statement, record }) =>
      record?.snapshot
        ? earliest
        : Math.min(earliest, nextPayrollChange(statement.rows, period)),
    Infinity,
  );
  usePayrollBoundary(next, refresh, preview.refetch);
  const offices = [
    ...new Set([
      ...statements.map((x) => x.statement.so),
      ...(so === null ? [] : [so]),
    ]),
  ].sort();
  const filtered = statements.filter(
    ({ statement, record }) =>
      (so === null || statement.so === so) &&
      statement.name.toLowerCase().includes(search.trim().toLowerCase()) &&
      (!status || confirmationStatus(record?.status) === status),
  );
  const summary = new Map<
    string,
    {
      count: number;
      teacher: number;
      office: number;
      pending: number;
      confirmed: number;
    }
  >();
  let totalTeacher = 0;
  let totalOffice = 0;
  let totalPending = 0;
  let totalWaiting = 0;
  let confirmedTotal = 0;
  for (const { statement, record } of filtered) {
    const tAmt = sum(statement.rows, "teacher");
    const oAmt = sum(statement.rows, "office");
    const ready = payrollReadiness(statement.rows, period);
    const st = confirmationStatus(record?.status);
    totalTeacher += tAmt;
    totalOffice += oAmt;
    totalPending += ready.review;
    totalWaiting += ready.waiting;
    if (st === "已确认") confirmedTotal++;
    const line = summary.get(statement.so) ?? {
      count: 0,
      teacher: 0,
      office: 0,
      pending: 0,
      confirmed: 0,
    };
    line.count++;
    line.teacher += tAmt;
    line.office += oAmt;
    line.pending += ready.review;
    if (st === "已确认") line.confirmed++;
    summary.set(statement.so, line);
  }
  const latestPeriod = currentPeriod();
  const requestedPage = Number(params.get("page"));
  const lastPage = Math.max(1, Math.ceil(filtered.length / LIST_PAGE_SIZE));
  const page = Number.isSafeInteger(requestedPage)
    ? Math.max(1, Math.min(requestedPage, lastPage))
    : 1;
  const pageRows = filtered.slice(
    (page - 1) * LIST_PAGE_SIZE,
    page * LIST_PAGE_SIZE,
  );
  const submit = (command: HalfMonthCommand) => run(command);
  const downloadTeacherSummary = () => {
    exportCsv(
      period + " 老师薪资汇总",
      buildTeacherSummaryCsvRows(filtered, period),
    );
  };
  const downloadOfficeSummary = () => {
    exportCsv(
      period + " SO 结算汇总",
      buildOfficeSummaryCsvRows(summary, period),
    );
  };
  const downloadAllDetails = () => {
    exportCsv(
      period + " 薪资明细",
      buildPayrollDetailCsvRows(
        data,
        filtered.map(({ teacher, statement, record }) => ({
          teacher,
          teacherId: teacher.id,
          statement,
          status: confirmationStatus(record?.status),
        })),
        period,
      ),
    );
  };
  return (
    <div className="stack half-payroll">
      <PageHeader
        title="薪资"
        action={
          tab === "period" &&
          allowed &&
          can("payroll.export") && (
            <PayrollExportMenu
              disabled={!filtered.length}
              teacherCount={filtered.length}
              officeCount={summary.size}
              onExportTeacherSummary={downloadTeacherSummary}
              onExportOfficeSummary={downloadOfficeSummary}
              onExportAllDetails={downloadAllDetails}
            />
          )
        }
      />
      <Tabs
        value={tab}
        onChange={(value) => updateFilters({ tab: value })}
        items={[
          { value: "period", label: "薪资" },
          { value: "rates", label: "课时单价" },
          { value: "rules", label: "薪资规则" },
        ]}
      />
      {!allowed ? (
        <Panel title="薪资">
          <p>无金额查看权限</p>
        </Panel>
      ) : (
        <>
          {tab === "rules" && (
            <RulesEditor
              values={rulesForPeriod(data)}
              editable={can("pay_rate.edit")}
              save={(values) => submit({ type: "halfPay.rules", values })}
            />
          )}
          {tab === "rates" && <Rates />}
          {tab === "period" && (
            <>
              <div className="payroll-period-bar">
                <div className="payroll-period-nav">
                  <button
                    type="button"
                    className="payroll-period-link"
                    aria-label="上一周期"
                    onClick={() => updateFilters({ period: shiftPeriod(period, -1) })}
                  >
                    <ChevronLeft size={15} />
                    上一周期
                  </button>
                  <Field label="结算周期">
                    <Select
                      aria-label="结算周期"
                      value={period}
                      onValueChange={(value) => {
                        if (value === "earlier") {
                          setPeriodCount(periodCount + 48);
                          return;
                        }
                        updateFilters({ period: value });
                      }}
                    >
                      {periods.map((p) => (
                        <option value={p} key={p}>
                          {periodLabel(p)}
                        </option>
                      ))}
                      <option value="earlier">显示更早周期</option>
                    </Select>
                  </Field>
                  <button
                    type="button"
                    className="payroll-period-link"
                    aria-label="下一周期"
                    disabled={period >= latestPeriod}
                    onClick={() => updateFilters({ period: shiftPeriod(period, 1) })}
                  >
                    下一周期
                    <ChevronRight size={15} />
                  </button>
                  <Badge tone="info">
                    <span className="payroll-inline-icon">
                      <Calendar size={13} />
                      {payoutWindow(period)}
                    </span>
                  </Badge>
                </div>
                <span className="payroll-currency-note">
                  <Coins size={14} />
                  金额单位：菲律宾比索（PHP / ₱）
                </span>
              </div>
              <section className="grid-4 payroll-summary-cards" aria-label="周期概览">
                <StatCard
                  label="老师应付总额"
                  value={money(roundPay(totalTeacher))}
                  note={`当前筛选共 ${filtered.length} 位老师`}
                  icon={
                    <span className="payroll-stat-icon is-brand">
                      <Wallet size={16} />
                    </span>
                  }
                />
                <StatCard
                  label="SO 应付总额"
                  value={money(roundPay(totalOffice))}
                  note={`涉及 ${summary.size} 家 SO`}
                  icon={
                    <span className="payroll-stat-icon is-info">
                      <Building2 size={16} />
                    </span>
                  }
                />
                <StatCard
                  label="待核实项目"
                  value={
                    <>
                      {totalPending}
                      <em> 项</em>
                    </>
                  }
                  note={
                    totalWaiting > 0
                      ? `另有 ${totalWaiting} 项等待课程结束或考勤回传`
                      : totalPending > 0
                        ? "处理完毕后方可确认工资单"
                        : "所有明细已齐备"
                  }
                  icon={
                    <span
                      className={`payroll-stat-icon ${
                        totalPending > 0 ? "is-warning" : "is-success"
                      }`}
                    >
                      <ClipboardCheck size={16} />
                    </span>
                  }
                />
                <StatCard
                  label="确认进度"
                  value={
                    <>
                      {confirmedTotal}
                      <em> / {filtered.length} 位已确认</em>
                    </>
                  }
                  note={
                    filtered.length === 0
                      ? "暂无老师记录"
                      : confirmedTotal < filtered.length
                        ? `待确认 ${filtered.length - confirmedTotal} 位`
                        : "当前筛选老师已全部确认"
                  }
                  icon={
                    <span className="payroll-stat-icon is-success">
                      <CheckCircle2 size={16} />
                    </span>
                  }
                />
              </section>
              <Tabs
                variant="underline"
                value={view}
                onChange={(value) => updateFilters({ view: value })}
                items={[
                  { value: "teacher", label: "老师明细" },
                  { value: "office", label: "SO 汇总" },
                ]}
              />
              <Panel className="payroll-results">
                <div className="record-list-tools payroll-filters">
                  <SearchInput
                    placeholder="搜索老师"
                    value={search}
                    onChange={(value) => updateFilters({ q: value || null })}
                  />
                  <Field label="所属 SO">
                    <Select
                      aria-label="所属 SO"
                      value={so === null ? "" : "so:" + so}
                      onValueChange={(v) =>
                        updateFilters({ so: v ? v.slice(3) : null })
                      }
                    >
                      <option value="">全部 SO</option>
                      {offices.map((name) => (
                        <option key={name} value={"so:" + name}>
                          {name || "未分配 SO"}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="确认状态">
                    <Select
                      aria-label="确认状态"
                      value={status}
                      onValueChange={(value) =>
                        updateFilters({ status: value || null })
                      }
                    >
                      <option value="">全部确认状态</option>
                      <option>待确认</option>
                      <option>已确认</option>
                    </Select>
                  </Field>
                </div>
                <div className="table-wrap">
                  {view === "office" ? (
                    <table>
                      <thead>
                        <tr>
                          <th>SO</th>
                          <th className="payroll-num">老师人数</th>
                          <th className="payroll-num">老师应结合计</th>
                          <th className="payroll-num">SO 应结合计</th>
                          <th className="payroll-num">应发总额</th>
                          <th>待核实</th>
                          <th>确认进度</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...summary].map(([name, line]) => (
                          <tr key={name}>
                            <td>
                              <div className="payroll-so-cell">
                                <span
                                  className="payroll-so-icon"
                                  aria-hidden="true"
                                >
                                  <Building2 size={14} />
                                </span>
                                <span className="payroll-teacher-name">
                                  {name || "—"}
                                </span>
                              </div>
                            </td>
                            <td className="payroll-num">{line.count}</td>
                            <td className="payroll-num">
                              {renderListAmount(line.teacher)}
                            </td>
                            <td className="payroll-num">
                              {renderListAmount(line.office)}
                            </td>
                            <td className="payroll-num payroll-total-cell">
                              {renderListAmount(line.teacher + line.office)}
                            </td>
                            <td>
                              {line.pending > 0 ? (
                                <Badge tone="warning">{line.pending} 项待核</Badge>
                              ) : (
                                <span className="muted">—</span>
                              )}
                            </td>
                            <td>
                              已确认 {line.confirmed}/{line.count}
                            </td>
                            <td>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  updateFilters({ so: name, view: "teacher" });
                                }}
                              >
                                查看老师明细
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>老师</th>
                          <th>计薪方式</th>
                          <th>所属 SO</th>
                          <th className="payroll-num">老师应结</th>
                          <th className="payroll-num">SO 应结</th>
                          <th className="payroll-num">应发总额</th>
                          {["底薪", "奖金", "扣款", "人工调整"].map((g) => (
                            <th className="payroll-wide payroll-num" key={g}>
                              {g}
                            </th>
                          ))}
                          <th>确认状态</th>
                          <th>操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {pageRows.map(({ teacher, statement, record }) => {
                          const { review: pending } = payrollReadiness(
                            statement.rows,
                            period,
                          );
                          const state = confirmationStatus(record?.status);
                          const stateTone =
                            state === "已确认" ? "success" : "warning";
                          return (
                            <tr key={teacher.id}>
                              <td>
                                <div className="payroll-teacher-cell">
                                  {teacher.photo ? (
                                    <span
                                      className="avatar"
                                      style={{ width: 32, height: 32 }}
                                      aria-hidden="true"
                                    >
                                      <img
                                        src={teacher.photo}
                                        alt=""
                                        width={32}
                                        height={32}
                                        loading="lazy"
                                        decoding="async"
                                      />
                                    </span>
                                  ) : (
                                    <Avatar name={statement.name} size={32} />
                                  )}
                                  {can("teacher.view") ? (
                                    <Link
                                      className="payroll-teacher-link"
                                      to={`/teachers/${encodeURIComponent(teacher.id)}`}
                                    >
                                      {statement.name}
                                    </Link>
                                  ) : (
                                    <span className="payroll-teacher-name">
                                      {statement.name}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td>
                                <Badge
                                  tone={
                                    teacher.payMode === "OP"
                                      ? "info"
                                      : teacher.payMode === "NP"
                                        ? "neutral"
                                        : "warning"
                                  }
                                >
                                  {teacher.payMode ?? "未设置"}
                                </Badge>
                              </td>
                              <td>{statement.so || "—"}</td>
                              <td className="payroll-num">
                                {statementSubtotal(statement.rows, "teacher", false)}
                              </td>
                              <td className="payroll-num">
                                {statementSubtotal(statement.rows, "office", false)}
                              </td>
                              <td className="payroll-num payroll-total-cell">
                                {statementTotalSubtotal(statement.rows, false)}
                              </td>
                              <td className="payroll-wide payroll-num">
                                {renderListAmount(
                                  sum(statement.rows, "teacher", "底薪"),
                                )}
                              </td>
                              <td className="payroll-wide payroll-num">
                                {renderListAmount(
                                  sum(statement.rows, "teacher", "奖金"),
                                  "credit",
                                )}
                              </td>
                              <td className="payroll-wide payroll-num">
                                {renderListAmount(
                                  sum(statement.rows, "teacher", "扣款"),
                                  "debit",
                                )}
                              </td>
                              <td className="payroll-wide payroll-num">
                                {renderListAmount(
                                  sum(statement.rows, "teacher", "人工调整"),
                                  "signed",
                                )}
                              </td>
                              <td>
                                <Badge tone={stateTone}>{state}</Badge>
                                {state === "待确认" && pending > 0 && (
                                  <span className="payroll-status-hint">
                                    {pending} 项待核
                                  </span>
                                )}
                              </td>
                              <td>
                                <Link
                                  className="payroll-view-link"
                                  to={`/payroll/${period}/${encodeURIComponent(teacher.id)}`}
                                  state={{ listSearch: params.toString() }}
                                >
                                  查看工资单
                                </Link>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
                {online && preview.isError ? (
                  <p role="alert">
                    薪资预览读取失败。{" "}
                    <Button onClick={() => void preview.refetch()}>
                      重新读取
                    </Button>
                  </p>
                ) : online && preview.isPending ? (
                  <p role="status">正在读取薪资明细。</p>
                ) : !filtered.length ? (
                  <p>该周期暂无符合条件的老师</p>
                ) : (
                  view === "teacher" && (
                    <ListPagination
                      total={filtered.length}
                      page={page}
                      onChange={(n) =>
                        updateFilters({ page: n > 1 ? String(n) : null })
                      }
                    />
                  )
                )}
              </Panel>
            </>
          )}
        </>
      )}
    </div>
  );
}

function StatementPage({
  period,
  teacherId,
}: {
  period: string;
  teacherId: string;
}) {
  const ledgerView = useLedgerView();
  const { data, can, payrollRevision } = useDemo();
  const location = useLocation();
  const allowed = can("field.pay_amount");
  const validPeriod = payPeriod.safeParse(period).success;
  const teacher = data.teachers.find((t) => t.id === teacherId);
  const preview = usePayrollPreview(
    period,
    payrollRevision,
    allowed && validPeriod && !!teacher,
    teacherId,
  );
  const record = data.halfMonthPayroll?.find(
    (r) => r.teacherId === teacherId && r.period === period,
  );
  const [tick, refresh] = useReducer((value: number) => value + 1, 0);
  const statement = useMemo(() => {
    if (!allowed || !validPeriod || !teacher) return;
    return businessMode()
      ? preview.data?.[teacherId]
      : halfMonthStatement(data, teacher, period);
  }, [
    allowed,
    validPeriod,
    teacher,
    teacherId,
    preview.data,
    data,
    period,
    tick,
  ]);
  usePayrollBoundary(
    statement && !record?.snapshot
      ? nextPayrollChange(statement.rows, period)
      : Infinity,
    refresh,
    preview.refetch,
  );
  const listParams = new URLSearchParams(location.state?.listSearch);
  if (validPeriod) listParams.set("period", period);
  let content;
  if (!allowed) content = <p>无金额查看权限</p>;
  else if (!validPeriod || !teacher) content = <p>找不到这份工资单。</p>;
  else if (businessMode() && preview.isError) {
    content = (
      <p role="alert">
        薪资明细读取失败。{" "}
        <Button onClick={() => void preview.refetch()}>重新读取</Button>
      </p>
    );
  } else if (businessMode() && preview.isPending)
    content = <p role="status">正在读取薪资明细。</p>;
  else if (!statement) content = <p>找不到这份工资单。</p>;
  else
    content = (
      <Statement
        ledgerView={ledgerView}
        statement={statement}
        teacherId={teacherId}
        period={period}
        status={confirmationStatus(record?.status)}
      />
    );
  return (
    <section className="stack half-payroll" aria-label="工资单详情">
      <Link
        className="payroll-back-link"
        to={{ pathname: "/payroll", search: listParams.toString() }}
      >
        <ArrowLeft size={14} />
        返回薪资列表
      </Link>
      {content}
    </section>
  );
}

function confirmationStatus(status?: string) {
  return status === "已确认" || status === "已发放" ? "已确认" : "待确认";
}
function shiftPeriod(period: string, delta: -1 | 1) {
  let year = Number(period.slice(0, 4));
  let month = Number(period.slice(5, 7));
  let half = Number(period.slice(-1));
  if (delta === -1) {
    if (half === 1) {
      half = 2;
      if (--month === 0) {
        year--;
        month = 12;
      }
    } else {
      half = 1;
    }
  } else if (half === 2) {
    half = 1;
    if (++month === 13) {
      year++;
      month = 1;
    }
  } else {
    half = 2;
  }
  return `${year}-${String(month).padStart(2, "0")}-${half}`;
}
function payoutWindowValue(period: string) {
  return period.endsWith("-1") ? "本月 20–22 日" : "次月 5–7 日";
}
function payoutWindow(period: string) {
  return "发薪时间：" + payoutWindowValue(period);
}
function currentPeriod() {
  return DEMO_TODAY.slice(0, 7) + (DEMO_TODAY.slice(8) <= "15" ? "-1" : "-2");
}
function periodLabel(period: string) {
  const days = payDates(period);
  return (days[0] + " – " + days.at(-1)).replaceAll("-", "/");
}
function previousPeriods(latest: string, count: number) {
  let year = Number(latest.slice(0, 4)),
    month = Number(latest.slice(5, 7)),
    half = Number(latest.slice(-1));
  return Array.from({ length: count }, () => {
    const value = year + "-" + String(month).padStart(2, "0") + "-" + half;
    if (half === 1 && --month === 0) {
      year--;
      month = 12;
    }
    half = 3 - half;
    return value;
  });
}

type TeacherRateRow = {
  id: string;
  name: string;
  so: string;
  payMode: "OP" | "NP" | undefined;
  teacherRate: number;
  officeRate: number | undefined;
};

function RateEditorModal({
  row,
  focusField,
  onClose,
  onSave,
}: {
  row: TeacherRateRow;
  focusField: "teacher" | "office";
  onClose: () => void;
  onSave: (command: Extract<HalfMonthCommand, { type: "halfPay.teacherRate" }>) => Promise<boolean>;
}) {
  const [teacherRateInput, setTeacherRateInput] = useState(
    row.teacherRate > 0 ? String(row.teacherRate) : "",
  );
  const [officeRateInput, setOfficeRateInput] = useState(
    row.officeRate !== undefined ? String(row.officeRate) : "",
  );
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const parsedTeacher =
    teacherRateInput.trim() === "" ? undefined : Number(teacherRateInput);
  const parsedOffice =
    officeRateInput.trim() === "" ? undefined : Number(officeRateInput);
  const validTeacher =
    parsedTeacher !== undefined &&
    Number.isFinite(parsedTeacher) &&
    parsedTeacher > 0;
  const validOffice =
    parsedOffice !== undefined &&
    Number.isFinite(parsedOffice) &&
    parsedOffice >= 0;
  const previewTotal =
    validTeacher && validOffice
      ? roundPay(parsedTeacher + parsedOffice)
      : undefined;

  const description = [row.name, row.so, row.payMode].filter(Boolean).join(" · ");

  return (
    <Modal
      open
      onClose={onClose}
      title="编辑课时单价"
      description={description}
      width={440}
    >
      <form
        className="stack"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          const teacherTrimmed = teacherRateInput.trim();
          const officeTrimmed = officeRateInput.trim();
          const hasExistingTeacher = row.teacherRate > 0;
          const hasExistingOffice = row.officeRate !== undefined;

          let nextTeacherRate: number | undefined;
          if (teacherTrimmed !== "") {
            const value = Number(teacherTrimmed);
            if (!Number.isFinite(value) || value <= 0) {
              setError("老师单价必须大于 0");
              return;
            }
            nextTeacherRate = value;
          } else if (hasExistingTeacher) {
            setError("老师单价必须大于 0");
            return;
          }

          let nextOfficeRate: number | undefined;
          if (officeTrimmed !== "") {
            const value = Number(officeTrimmed);
            if (!Number.isFinite(value) || value < 0) {
              setError("SO 单价不能小于 0");
              return;
            }
            nextOfficeRate = value;
          } else if (hasExistingOffice) {
            setError("SO 单价不能小于 0");
            return;
          }

          if (nextTeacherRate === undefined && nextOfficeRate === undefined) {
            setError("请至少填写一项课时单价");
            return;
          }

          const teacherChanged =
            nextTeacherRate !== undefined && nextTeacherRate !== row.teacherRate;
          const officeChanged =
            nextOfficeRate !== undefined && nextOfficeRate !== row.officeRate;

          if (!teacherChanged && !officeChanged) {
            onClose();
            return;
          }

          setSaving(true);
          try {
            const command: Extract<HalfMonthCommand, { type: "halfPay.teacherRate" }> = {
              type: "halfPay.teacherRate",
              teacherId: row.id,
              ...(teacherChanged ? { rate: nextTeacherRate } : {}),
              ...(officeChanged ? { officeRate: nextOfficeRate } : {}),
            };
            if (await onSave(command)) onClose();
          } finally {
            setSaving(false);
          }
        }}
      >
        <Field label="老师单价（₱ / 课时）">
          <input
            name="teacherRate"
            type="number"
            step="0.01"
            min={0.01}
            placeholder="请输入老师单价"
            autoFocus={focusField !== "office"}
            value={teacherRateInput}
            onChange={(e) => {
              setTeacherRateInput(e.target.value);
              if (error) setError("");
            }}
          />
        </Field>
        <Field label="SO 单价（₱ / 课时）">
          <input
            name="officeRate"
            type="number"
            step="0.01"
            min={0}
            placeholder="请输入 SO 单价"
            autoFocus={focusField === "office"}
            value={officeRateInput}
            onChange={(e) => {
              setOfficeRateInput(e.target.value);
              if (error) setError("");
            }}
          />
        </Field>
        <div className="payroll-rate-total-box" aria-live="polite">
          <div className="payroll-rate-total-label">
            <span>总单价（₱）</span>
            <small>老师单价 + SO 单价</small>
          </div>
          <div className="payroll-rate-total-value">
            {previewTotal !== undefined ? (
              <strong>{payNumber(previewTotal)} / 课时</strong>
            ) : (
              <span className="muted">待补齐两项单价后自动合计</span>
            )}
          </div>
        </div>
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
        <div className="payroll-actions">
          <Button type="button" onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="submit" variant="primary" loading={saving}>
            保存
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function Rates() {
  const { data, can } = useDemo();
  const run = useBusinessAction();
  const [params, setParams] = useSearchParams();
  const [rateSearch, setRateSearch] = useState("");
  const [soFilter, setSoFilter] = useState("");
  const [onlyUnset, setOnlyUnset] = useState(false);
  const officeNames = useMemo(
    () =>
      [
        ...new Set([
          ...data.teachers.map((t) => t.so).filter(Boolean),
          ...data.catalog
            .filter((c) => c.type === "SO" && c.enabled)
            .map((c) => c.name),
        ]),
      ].sort(),
    [data.teachers, data.catalog],
  );
  const rawRows = useMemo<TeacherRateRow[]>(
    () =>
      data.teachers.map((t) => ({
        id: t.id,
        name: t.name,
        so: t.so,
        payMode: t.payMode,
        teacherRate: t.rate,
        officeRate: effectiveTeacherOfficeRate(data, t),
      })),
    [data],
  );
  const rows = useMemo(() => {
    const q = rateSearch.trim().toLowerCase();
    return rawRows.filter((row) => {
      if (q && !row.name.toLowerCase().includes(q) && !row.so.toLowerCase().includes(q))
        return false;
      if (soFilter && row.so !== soFilter) return false;
      if (onlyUnset && !(row.teacherRate <= 0 || row.officeRate === undefined))
        return false;
      return true;
    });
  }, [rawRows, rateSearch, soFilter, onlyUnset]);
  const editable = can("pay_rate.edit");
  const editId = params.get("edit");
  const focusField = params.get("focus") === "office" ? "office" : "teacher";
  const editing = editable ? rawRows.find((row) => row.id === editId) : undefined;
  const page = useListPage(rows);
  function updateRateView(edit?: string) {
    const next = new URLSearchParams(params);
    next.delete("side");
    next.delete("focus");
    if (edit) next.set("edit", edit);
    else next.delete("edit");
    setParams(next, { replace: true });
  }
  const closeEditor = () => updateRateView();
  return (
    <>
      <Panel className="payroll-results">
        <div className="record-list-tools payroll-filters">
          <SearchInput
            placeholder="搜索老师或 SO"
            value={rateSearch}
            onChange={setRateSearch}
          />
          <Field label="所属 SO">
            <Select
              aria-label="所属 SO"
              value={soFilter ? "so:" + soFilter : ""}
              onValueChange={(v) => setSoFilter(v ? v.slice(3) : "")}
            >
              <option value="">全部 SO</option>
              {officeNames.map((name) => (
                <option key={name} value={"so:" + name}>
                  {name}
                </option>
              ))}
            </Select>
          </Field>
          <label className="select-row">
            <input
              type="checkbox"
              checked={onlyUnset}
              onChange={(e) => setOnlyUnset(e.target.checked)}
            />
            仅看未设置单价
          </label>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>老师</th>
                <th>计薪方式</th>
                <th>所属 SO</th>
                <th className="payroll-num">老师单价（₱）</th>
                <th className="payroll-num">SO 单价（₱）</th>
                <th className="payroll-num">总单价（₱）</th>
                {editable && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {page.rows.map((r) => {
                const teacherUnset = r.teacherRate <= 0;
                const officeUnset = r.officeRate === undefined;
                const totalRate =
                  !teacherUnset && !officeUnset
                    ? roundPay(r.teacherRate + r.officeRate!)
                    : undefined;
                return (
                  <tr key={r.id}>
                    <td>{r.name}</td>
                    <td>
                      <Badge tone={r.payMode === "OP" ? "info" : r.payMode === "NP" ? "neutral" : "warning"}>
                        {r.payMode ?? "未设置"}
                      </Badge>
                    </td>
                    <td>{r.so || "—"}</td>
                    <td className="payroll-num">
                      {teacherUnset ? (
                        <Badge tone="warning">待设置</Badge>
                      ) : (
                        payNumber(r.teacherRate) + " / 课时"
                      )}
                    </td>
                    <td className="payroll-num">
                      {officeUnset ? (
                        <Badge tone="warning">待设置</Badge>
                      ) : (
                        payNumber(r.officeRate!) + " / 课时"
                      )}
                    </td>
                    <td className="payroll-num">
                      {totalRate !== undefined ? (
                        <span className="payroll-rate-total">
                          {payNumber(totalRate)} / 课时
                        </span>
                      ) : (
                        <span className="muted">—</span>
                      )}
                    </td>
                    {editable && (
                      <td>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => updateRateView(r.id)}
                        >
                          编辑
                        </Button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <ListPagination
          total={rows.length}
          page={page.page}
          onChange={page.setPage}
        />
      </Panel>
      {editing && (
        <RateEditorModal
          key={`${editing.id}:${editing.teacherRate}:${editing.officeRate ?? ""}:${focusField}`}
          row={editing}
          focusField={focusField}
          onClose={closeEditor}
          onSave={(command) => run(command)}
        />
      )}
    </>
  );
}
function RulesEditor({
  values,
  editable,
  save,
}: {
  values: ReturnType<typeof rulesForPeriod>;
  editable: boolean;
  save: (
    values: Partial<ReturnType<typeof rulesForPeriod>>,
  ) => Promise<boolean>;
}) {
  const [changes, setChanges] = useState<Partial<
    Record<RuleKey, string>
  > | null>(null);
  const [saving, setSaving] = useState(false);
  const editing = editable && changes !== null;
  return (
    <form
      onSubmit={async (event) => {
        event.preventDefault();
        if (!editing || saving) return;
        const next: Partial<typeof values> = {};
        for (const key of Object.keys(changes) as RuleKey[]) {
          next[key] = Number(changes[key]) / (key.endsWith("Ratio") ? 100 : 1);
        }
        if (!Object.keys(next).length) {
          setChanges(null);
          return;
        }
        setSaving(true);
        try {
          if (await save(next)) setChanges(null);
        } finally {
          setSaving(false);
        }
      }}
    >
      <Panel
        title="薪资规则"
        action={
          editable &&
          (editing ? (
            <div className="payroll-actions">
              <Button
                size="sm"
                disabled={saving}
                onClick={() => setChanges(null)}
              >
                取消
              </Button>
              <Button
                size="sm"
                type="submit"
                variant="primary"
                loading={saving}
              >
                保存规则
              </Button>
            </div>
          ) : (
            <Button size="sm" variant="primary" onClick={() => setChanges({})}>
              编辑
            </Button>
          ))
        }
      >
        <div className="stack">
          <p className="payroll-rule-hint">
            修改并保存后将立即对新发生或新核定的计薪生效；已确认的历史工资单快照不受影响。
          </p>
          <div className="payroll-rule-cards">
            {ruleGroups.map(({ title, details, fields }) => (
              <section
                key={title}
                aria-label={title}
                className="payroll-rule-card"
              >
                <h3>{title}</h3>
                <div className="grid-2 payroll-rule-fields">
                  {fields.map(([key, label]) => (
                    <Field key={key} label={label}>
                      <input
                        type="number"
                        readOnly={!editing}
                        disabled={saving}
                        required={editing}
                        min={key === "attendanceUnits" ? 0.01 : 0}
                        max={key.endsWith("Ratio") ? 100 : undefined}
                        step="any"
                        value={
                          changes?.[key] ??
                          (key.endsWith("Ratio")
                            ? roundPay(values[key] * 100)
                            : values[key])
                        }
                        onChange={(event) =>
                          setChanges({ ...changes, [key]: event.target.value })
                        }
                      />
                    </Field>
                  ))}
                </div>
                <div className="payroll-rule-card-foot">
                  <Tooltip
                    title={`${title} · 规则说明`}
                    side="top"
                    align="start"
                    openDelay={80}
                    content={
                      <ul className="payroll-rule-tooltip-list">
                        {details.map((item) => (
                          <li key={item.label}>
                            <strong>{item.label}：</strong>
                            {item.text}
                          </li>
                        ))}
                      </ul>
                    }
                  >
                    <span
                      className="payroll-rule-help"
                      tabIndex={0}
                      aria-label={`${title}规则说明`}
                    >
                      <AlertCircle size={14} strokeWidth={1.9} aria-hidden="true" />
                      <span>规则说明</span>
                    </span>
                  </Tooltip>
                </div>
              </section>
            ))}
          </div>
        </div>
      </Panel>
    </form>
  );
}
function lessonLabel(data: DemoState, id: string) {
  const l = data.lessons.find((x) => x.id === id);
  if (!l) return "上课记录";
  return [
    l.date,
    l.time,
    data.students.find((s) => s.id === l.studentId)?.name,
    "上课记录",
  ]
    .filter(Boolean)
    .join(" · ");
}
function displayDetail(row: PayEntry, data: DemoState) {
  if (
    row.key.startsWith("renewal:") &&
    row.detail.startsWith("复购前最后一节完课 ")
  )
    return (
      "复购前最后一节完课 · " +
      lessonLabel(data, row.detail.slice("复购前最后一节完课 ".length))
    );
  if (row.key.startsWith("renewal-lesson:") && row.dependsOn)
    return (
      "等待续费前的课程结果：" +
      row.dependsOn
        .map((key) => lessonLabel(data, key.slice("lesson-review:".length)))
        .join("、")
    );
  return row.detail;
}
function renewalSource(row: PayEntry, data: DemoState) {
  const credit = data.credits.find(
    (c) => c.purchaseId === row.source || c.id === row.source,
  );
  const order = data.orders?.find(
    (o) => o.id === (credit?.orderId ?? row.source),
  );
  const names = (
    credit?.purchaseStudentIds ??
    order?.purchaseStudentIds ??
    order?.studentIds ??
    []
  )
    .map((id) => data.students.find((s) => s.id === id)?.name)
    .filter(Boolean);
  return { date: credit?.date || order?.date || row.date, names };
}

function ledgerStudentNamesList(
  row: PayEntry,
  lesson: DemoState["lessons"][number] | undefined,
  teacherLessons: DemoState["lessons"],
  data: DemoState,
): string[] {
  if (row.key.startsWith("renewal")) {
    return [
      ...new Set(
        renewalSource(row, data).names.filter((name): name is string => Boolean(name)),
      ),
    ];
  }
  if (lesson) {
    const name = data.students.find((s) => s.id === lesson.studentId)?.name;
    return name ? [name] : [];
  }
  if (isOpSlotEntry(row) && !row.key.startsWith("reversal:leave:") && row.source.includes("–")) {
    const [startStr, endStr] = row.source.split("–");
    const slotStart = toMinute(startStr);
    const slotEnd = endStr === "23:59" || endStr === "24:00" ? 1440 : toMinute(endStr);
    const matched = teacherLessons
      .filter(
        (item) =>
          item.date === row.date &&
          item.status !== "已取消" &&
          toMinute(item.time) < slotEnd &&
          toMinute(item.time) + item.duration > slotStart,
      )
      .sort((a, b) => a.time.localeCompare(b.time))
      .map((item) => data.students.find((s) => s.id === item.studentId)?.name)
      .filter((name): name is string => Boolean(name));
    return [...new Set(matched)];
  }
  const feedbackId = row.key.startsWith("action:")
    ? data.actions.find((action) => action.id === row.source)?.feedbackId
    : /^(praise|complaint|serious):/.test(row.key)
      ? row.source
      : undefined;
  if (feedbackId) {
    const studentId = data.feedback.find((f) => f.id === feedbackId)?.studentId;
    const name = studentId && data.students.find((s) => s.id === studentId)?.name;
    return name ? [name] : [];
  }
  return [];
}

function renderStudentNames(names: string[]) {
  if (!names.length) return "—";
  if (names.length <= 2) return names.join("、");
  return (
    <Tooltip content={names.join("、")}>
      <span className="payroll-students-more" tabIndex={0}>
        {names.slice(0, 2).join("、")} 等 {names.length} 人
      </span>
    </Tooltip>
  );
}

function sourceLabel(row: PayEntry, data: DemoState, name: string) {
  if (row.key.startsWith("op:") || row.key.startsWith("op-unfinished:"))
    return "固定课表 · " + row.source;
  if (row.key === "office") return row.source + " · 课时单价";
  if (
    ["mode", "teacher-rate", "schedule"].includes(row.key) ||
    row.key.startsWith("historical-rate:")
  )
    return name + " · 老师资料";
  if (row.key === "attendance-award")
    return periodLabel(row.source) + " · 出勤记录";
  if (directLessonEntry.test(row.key)) return lessonLabel(data, row.source);
  if (/^(praise|complaint|serious):/.test(row.key)) {
    const f = data.feedback.find((f) => f.id === row.source);
    const student = data.students.find((s) => s.id === f?.studentId);
    return [row.date, student?.name, "学员反馈"].filter(Boolean).join(" · ");
  }
  if (row.key.startsWith("renewal")) {
    const { date, names } = renewalSource(row, data);
    return [date, ...names, "续费订单"].join(" · ");
  }
  if (row.key.startsWith("action:")) return row.date + " · 扣款记录";
  const adjDate = row.date.includes("T")
    ? formatBeijingDateTime(row.date).slice(0, 10)
    : row.date.slice(0, 10);
  return adjDate + " · 人工调整记录";
}

const setupEntryKeys = new Set(["mode", "office", "teacher-rate", "schedule"]);
const defaultLedgerColumns = [
  "计薪日期",
  "上课时间",
  "学员",
  "流水类型",
  "计薪项目",
  "计薪数量",
  "老师单价",
  "SO 单价",
  "计薪比例",
  "老师金额",
  "SO 金额",
  "说明",
  "明细状态",
] as const;
const ledgerColumns = [
  ...defaultLedgerColumns,
  "课型",
  "课程时长",
  "课程状态",
] as const;
type LedgerColumn = (typeof ledgerColumns)[number];
const ledgerColumnClass: Partial<Record<LedgerColumn, string>> = {
  计薪日期: "payroll-date",
  上课时间: "payroll-class-time",
  学员: "payroll-students",
  流水类型: "payroll-type",
  计薪项目: "payroll-item",
  计薪数量: "payroll-qty",
  老师单价: "payroll-amount",
  "SO 单价": "payroll-amount",
  计薪比例: "payroll-ratio",
  老师金额: "payroll-amount",
  "SO 金额": "payroll-amount",
  说明: "payroll-basis",
  明细状态: "payroll-state",
};
type LedgerType = "底薪" | "奖金" | "扣款" | "人工调整" | "基础配置";
const ledgerTypeOrder: readonly LedgerType[] = [
  "底薪",
  "奖金",
  "扣款",
  "人工调整",
  "基础配置",
];
function ledgerType(row: PayEntry): LedgerType {
  if (
    row.category === "底薪" ||
    /^(op-unfinished|lesson-review|lesson-units|network-pay):/.test(row.key)
  )
    return "底薪";
  if (
    row.category === "奖金" ||
    row.key === "attendance-award" ||
    row.key.startsWith("renewal")
  )
    return "奖金";
  if (
    row.category === "扣款" ||
    /^(cancel|late|complaint|complaint-fee|serious|action):/.test(row.key)
  )
    return "扣款";
  if (row.category === "人工调整") return "人工调整";
  return "基础配置";
}
function ledgerTypeTone(
  type: LedgerType,
): "info" | "success" | "danger" | "neutral" | "warning" {
  switch (type) {
    case "底薪":
      return "info";
    case "奖金":
      return "success";
    case "扣款":
      return "danger";
    case "人工调整":
      return "neutral";
    case "基础配置":
      return "warning";
  }
}
const ledgerTitles: Record<string, string> = {
  "NP 正常完课": "完课底薪",
  "NP 学员缺席": "学员缺席课酬",
  "NP 操作失误（学员已通知）": "操作失误完课底薪",
  "NP CS失误（学员已通知）": "CS失误完课底薪",
  "OP 固定时段": "固定时段底薪",
  "OP 底薪冲减": "固定时段底薪冲减",
  "OP 请假底薪扣减": "固定时段请假扣减",
  "OP 课表未登记": "固定课表未登记",
  老师缺席: "老师缺席扣款",
  老师学员缺席: "老师学员缺席扣款",
  老师取消: "老师取消扣款",
  "老师取消24h内": "老师取消24h内扣款",
  "老师取消1-5天": "老师取消1-5天扣款",
  老师网络设备问题: "老师网络设备问题扣款",
  老师迟到: "老师迟到扣款",
  老师早退: "老师早退扣款",
  迟到或早退: "迟到或早退扣款",
};
function ledgerItemTitle(row: PayEntry) {
  return ledgerTitles[row.title] ?? row.title;
}
function isOpSlotEntry(row: PayEntry) {
  return /^(op|op-unfinished|reversal:leave):/.test(row.key);
}
const directLessonEntry =
  /^(lesson|lesson-review|lesson-units|complaint-fee|reversal|attendance|cancel|late|network-pay):/;
function ledgerState(row: PayEntry) {
  if (row.category === "等待") return "等待结果";
  return row.category === "待核" || row.pendingRates?.length
    ? "待核实"
    : "已计算";
}
function entryAmountPending(row: PayEntry, side: "teacher" | "office") {
  return (
    row.category === "等待" ||
    row.category === "待核" ||
    row.pendingRates?.includes(side)
  );
}
function entryAmount(row: PayEntry, side: "teacher" | "office") {
  if (entryAmountPending(row, side)) return "—";
  const amount = roundPay(row[side]);
  if (amount === 0) return <span className="payroll-zero">0</span>;
  if (amount < 0) {
    return (
      <span className="payroll-debit">-{payNumber(Math.abs(amount))}</span>
    );
  }
  return <span className="payroll-credit">+{payNumber(amount)}</span>;
}

function formatPayRatioText(row: PayEntry): string {
  if (row.payRatio === undefined) return "";
  if (row.payRatio < 0) return "扣回";
  if (
    row.category === "扣款" &&
    (row.title === "老师缺席" ||
      row.title === "老师学员缺席" ||
      row.title === "老师取消" ||
      row.title === "老师取消24h内" ||
      row.title === "老师取消1-5天" ||
      row.title === "老师网络设备问题")
  ) {
    return row.detail.includes("/ 课时")
      ? "固定金额"
      : `${roundPay(row.payRatio)} 倍`;
  }
  return `${roundPay(row.payRatio * 100)}%`;
}

function formatPayRatio(row: PayEntry): ReactNode {
  if (row.payRatio === undefined) return "—";
  if (row.payRatio < 0) return <span className="payroll-debit">扣回</span>;
  return formatPayRatioText(row);
}

function isFixedUnitFineRow(row: PayEntry): boolean {
  return (
    row.category === "扣款" &&
    row.quantityUnit === "课时" &&
    (row.detail.includes("/ 课时") || row.payRatio === 1)
  );
}

function isFixedNpAbsentRow(row: PayEntry): boolean {
  if (
    row.category !== "底薪" ||
    (row.title !== "NP 学员缺席" &&
      row.title !== "NP 操作失误（学员已通知）" &&
      row.title !== "NP CS失误（学员已通知）")
  ) {
    return false;
  }
  if (row.detail.includes("SO 不计薪")) return true;
  return (
    row.payRatio === 1 &&
    row.office === 0 &&
    (row.officeUnitPrice === undefined || row.officeUnitPrice === 0)
  );
}

function formatLedgerNote(
  row: PayEntry,
  lesson: DemoState["lessons"][number] | undefined,
  data: DemoState,
  isLockedTeacher: boolean,
  isLockedOffice: boolean,
): string {
  const missingTeacher = row.pendingRates?.includes("teacher");
  const missingOffice = row.pendingRates?.includes("office");
  const pendingRateText =
    missingTeacher && missingOffice
      ? "老师单价待核、SO 单价待设置"
      : missingTeacher
        ? "老师单价待核"
        : missingOffice
          ? "SO 单价待设置"
          : "";
  const locked = isLockedTeacher || isLockedOffice;

  if (row.category === "底薪") {
    if (row.title === "NP 正常完课") {
      if (pendingRateText) return `正常完课，${pendingRateText}`;
      return locked ? "正常完课，按当日锁定单价计薪" : "正常完课，全额计薪";
    }
    if (row.title === "NP 学员缺席") {
      const prefix =
        lesson?.status === "已取消"
          ? "学员临近取消（历史快照）"
          : "课中-学员缺席";
      if (!isFixedNpAbsentRow(row)) {
        const pct =
          row.payRatio !== undefined ? `${roundPay(row.payRatio * 100)}%` : "历史比例";
        return `${prefix}，按历史口径 ${pct} 计薪`;
      }
      const unitPay =
        row.teacherUnitPrice !== undefined
          ? `₱${roundPay(row.teacherUnitPrice)}/课时`
          : "固定课酬";
      return `${prefix}，NP 固定计薪 ${unitPay}（SO 不计薪）`;
    }
    if (
      row.title === "NP 操作失误（学员已通知）" ||
      row.title === "NP CS失误（学员已通知）"
    ) {
      if (!isFixedNpAbsentRow(row)) {
        const pct =
          row.payRatio !== undefined ? `${roundPay(row.payRatio * 100)}%` : "历史比例";
        return `课后操作失误（学员已通知），按历史口径 ${pct} 计薪`;
      }
      const unitPay =
        row.teacherUnitPrice !== undefined
          ? `₱${roundPay(row.teacherUnitPrice)}/课时`
          : "固定课酬";
      return `课后操作失误（学员已通知），NP 固定计薪 ${unitPay}（SO 不计薪）`;
    }
    if (row.title === "OP 固定时段") {
      if (pendingRateText) return `固定课表保障时段，${pendingRateText}`;
      return locked
        ? "固定课表保障时段，按当日锁定单价计发"
        : "按每周固定课表保障时段计发";
    }
    if (row.title === "OP 请假底薪扣减") {
      return (
        "老师请假覆盖该时段，扣回对应底薪" +
        (pendingRateText ? `（${pendingRateText}）` : "")
      );
    }
    if (row.title === "OP 底薪冲减") {
      const code = lesson ? resolveLessonOutcome(lesson).code : undefined;
      let text = "课程异常，冲减对应底薪";
      if (code === "in_teacher_material") text = "老师教材错误，冲减对应底薪";
      else if (code === "in_teacher_network") text = "老师网络设备问题，冲减对应底薪";
      else if (code === "in_teacher_early") text = "课中-老师早退（≥5分钟），冲减对应底薪";
      else if (code === "post_error_teacher_notified")
        text = "课后操作失误（老师已通知），冲减对应底薪";
      else if (code === "in_both_absent") text = "老师学员缺席，冲减对应底薪";
      else if (code === "in_teacher_absent") text = "老师缺席，冲减对应底薪";
      else if (lesson?.status === "已取消") text = "老师取消/请假，冲减对应底薪";
      else if (lesson) text = "老师缺席，冲减对应底薪";
      return pendingRateText ? `${text}（${pendingRateText}）` : text;
    }
    if (row.title === "网络取消核定课酬") {
      return stripCurrency(row.detail) || "网络问题取消，按核定课酬计发";
    }
  }

  if (row.category === "扣款") {
    if (
      row.title === "老师缺席" ||
      row.title === "老师学员缺席" ||
      row.title === "老师取消" ||
      row.title === "老师取消24h内" ||
      row.title === "老师取消1-5天" ||
      row.title === "老师网络设备问题"
    ) {
      const unitPrice =
        row.teacherUnitPrice !== undefined
          ? roundPay(Math.abs(row.teacherUnitPrice))
          : undefined;
      const qty = row.quantity;
      if (unitPrice !== undefined && qty !== undefined && row.payRatio === 1) {
        return `${row.title}，按固定标准 ${qty} 课时 × ${unitPrice}/课时扣款`;
      }
      const mult =
        row.payRatio !== undefined ? roundPay(Math.abs(row.payRatio)) : undefined;
      return mult
        ? `${row.title}，按 ${mult} 倍课时费扣款`
        : `${row.title}扣款`;
    }
    if (
      row.title === "迟到或早退" ||
      row.title === "老师迟到" ||
      row.title === "老师早退"
    ) {
      const capMatch = row.detail.match(/单节上限\s*₱?([\d.]+)/);
      const splitMatch = row.detail.match(
        /迟到\s*(\d+)\s*分钟\s*\+\s*早退\s*(\d+)\s*分钟/,
      );
      const suffix = capMatch
        ? `，触发单节上限 ${capMatch[1]}`
        : "，按分钟扣款";
      if (splitMatch) {
        return `${splitMatch[0]}（共 ${row.quantity} 分钟）${suffix}`;
      }
      const kind =
        row.title === "老师迟到"
          ? "迟到"
          : row.title === "老师早退"
            ? "早退"
            : (() => {
                const hint = [lesson?.incident?.reason, lesson?.attendance]
                  .filter(Boolean)
                  .join(" ");
                const hasLate =
                  /迟到/.test(hint) ||
                  Boolean(lesson?.teacherAttendance?.includes("迟到"));
                const hasEarly =
                  /早退/.test(hint) ||
                  Boolean(lesson?.teacherAttendance?.includes("早退"));
                return hasEarly && !hasLate
                  ? "早退"
                  : hasLate && !hasEarly
                    ? "迟到"
                    : "迟到或早退";
              })();
      return `${kind} ${row.quantity} 分钟${suffix}`;
    }
    if (row.title === "差评扣款") {
      const pct =
        row.payRatio !== undefined ? roundPay(row.payRatio * 100) + "%" : "100%";
      return `TM 核实差评成立，扣涉事课酬 ${pct}${isLockedTeacher ? "（按涉事课锁定单价）" : ""}`;
    }
    return stripCurrency(row.detail);
  }

  if (
    row.key.startsWith("renewal:") &&
    row.detail.startsWith("复购前最后一节完课 ")
  ) {
    return "学员复购前最后一节完课";
  }
  if (row.key.startsWith("renewal-lesson:")) {
    return stripCurrency(displayDetail(row, data));
  }
  return stripCurrency(row.detail);
}

function amountFormulaLines(row: PayEntry): string[] {
  if (row.quantity === undefined || !row.quantityUnit) return [];
  const lines: string[] = [];
  if (row.category === "底薪") {
    if (isFixedNpAbsentRow(row)) {
      if (row.teacherUnitPrice !== undefined) {
        lines.push(
          `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)} / 课时（固定课酬）= ${signedPayNumber(row.teacher)}`,
        );
      }
      lines.push("SO：不计薪 = 0");
      return lines;
    }
    if (entryAmountPending(row, "teacher")) {
      lines.push("老师：单价待核");
    } else if (row.teacherUnitPrice !== undefined) {
      lines.push(
        row.payRatio !== undefined && row.payRatio < 0
          ? `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)}（扣回）= ${signedPayNumber(row.teacher)}`
          : `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)} × ${roundPay((row.payRatio ?? 1) * 100)}% = ${signedPayNumber(row.teacher)}`,
      );
    }
    if (entryAmountPending(row, "office")) {
      lines.push("SO：单价待设置");
    } else if (row.officeUnitPrice !== undefined) {
      lines.push(
        row.payRatio !== undefined && row.payRatio < 0
          ? `SO：${row.quantity} ${row.quantityUnit} × ${payNumber(row.officeUnitPrice)}（扣回）= ${signedPayNumber(row.office)}`
          : `SO：${row.quantity} ${row.quantityUnit} × ${payNumber(row.officeUnitPrice)} × ${roundPay((row.payRatio ?? 1) * 100)}% = ${signedPayNumber(row.office)}`,
      );
    }
    return lines;
  }
  if (row.category === "扣款") {
    if (
      (row.title === "迟到或早退" ||
        row.title === "老师迟到" ||
        row.title === "老师早退") &&
      row.teacherUnitPrice !== undefined
    ) {
      const capMatch = row.detail.match(/单节上限\s*₱?([\d.]+)/);
      lines.push(
        `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)} / 分钟${capMatch ? `（单节上限 ${capMatch[1]}）` : ""} = ${signedPayNumber(row.teacher)}`,
      );
    } else if (row.title === "差评扣款" && row.teacherUnitPrice !== undefined) {
      lines.push(
        `老师：涉事课酬 ${payNumber(row.teacherUnitPrice)} × ${roundPay((row.payRatio ?? 1) * 100)}% = ${signedPayNumber(row.teacher)}`,
      );
    } else if (
      (row.title === "老师缺席" ||
        row.title === "老师学员缺席" ||
        row.title === "老师取消" ||
        row.title === "老师取消24h内" ||
        row.title === "老师取消1-5天" ||
        row.title === "老师网络设备问题") &&
      !entryAmountPending(row, "teacher") &&
      row.teacherUnitPrice !== undefined
    ) {
      if (isFixedUnitFineRow(row)) {
        lines.push(
          `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)} / 课时（固定标准）= ${signedPayNumber(row.teacher)}`,
        );
      } else {
        lines.push(
          `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)} × ${roundPay(Math.abs(row.payRatio ?? 1))} 倍 = ${signedPayNumber(row.teacher)}`,
        );
      }
    }
    return lines;
  }
  if (row.category === "奖金" && row.teacherUnitPrice !== undefined) {
    lines.push(
      `老师：${row.quantity} ${row.quantityUnit} × ${payNumber(row.teacherUnitPrice)} = ${signedPayNumber(row.teacher)}`,
    );
  }
  return lines;
}

function renderEntryAmountCell(row: PayEntry, side: "teacher" | "office") {
  if (entryAmountPending(row, side)) return "—";
  const amountNode = entryAmount(row, side);
  const canShowTip =
    row.category === "底薪" ||
    (side === "teacher" && (row.category === "扣款" || row.category === "奖金"));
  const lines = canShowTip ? amountFormulaLines(row) : [];
  if (!lines.length) return amountNode;
  return (
    <Tooltip
      title="计薪验算"
      content={
        <div className="payroll-formula-tooltip">
          {lines.map((line) => (
            <div key={line}>{line}</div>
          ))}
        </div>
      }
    >
      <span className="payroll-amount-tip" tabIndex={0}>
        {amountNode}
      </span>
    </Tooltip>
  );
}

function waitingSummaryText(waitingRows: PayEntry[]): string {
  if (!waitingRows.length) return "";
  let upcoming = 0;
  let ongoing = 0;
  let unfinishedSlots = 0;
  let awaitingAttendance = 0;
  let dependent = 0;
  for (const row of waitingRows) {
    if (row.title === "课程尚未开始") upcoming++;
    else if (row.title === "正在上课") ongoing++;
    else if (row.title === "固定时段尚未结束") unfinishedSlots++;
    else if (row.title === "等待最终考勤") awaitingAttendance++;
    else dependent++;
  }
  const parts: string[] = [];
  if (upcoming) parts.push(`${upcoming} 节课程尚未开始`);
  if (ongoing) parts.push(`${ongoing} 节课程正在上课`);
  if (unfinishedSlots) parts.push(`${unfinishedSlots} 个固定时段尚未结束`);
  if (awaitingAttendance) parts.push(`${awaitingAttendance} 节等待考勤回传`);
  if (dependent) parts.push(`${dependent} 项奖扣等待关联课程结算`);
  return parts.length ? `有 ${parts.join("、")}（完成后自动入账）` : "";
}

type LedgerLine = {
  key: string;
  date: string;
  time: string;
  classTime: string;
  type: LedgerType;
  itemTitle: string;
  studentNames: string[];
  state: "已计算" | "待核实";
  row: PayEntry;
  lesson?: DemoState["lessons"][number];
};

function buildStatementLedgerLines(
  data: DemoState,
  teacherId: string,
  statement: ReturnType<typeof halfMonthStatement>,
): LedgerLine[] {
  const teacherLessons = data.lessons.filter(
    (lesson) => lesson.teacherId === teacherId,
  );
  const lessonById = new Map(
    teacherLessons.map((lesson) => [lesson.id, lesson]),
  );
  const lines: LedgerLine[] = statement.rows
    .filter((row) => row.category !== "等待")
    .map((row) => {
      const lessonId =
        row.lessonId ??
        (!isOpSlotEntry(row) && directLessonEntry.test(row.key)
          ? row.source
          : undefined);
      const lesson = lessonId ? lessonById.get(lessonId) : undefined;
      const bjDateTime = row.date.includes("T")
        ? formatBeijingDateTime(row.date)
        : "";
      const date = setupEntryKeys.has(row.key)
        ? ""
        : bjDateTime
          ? bjDateTime.slice(0, 10)
          : row.date.slice(0, 10);
      const slotTime = isOpSlotEntry(row) ? row.source.slice(0, 5) : "";
      const classTime = lesson
        ? date === lesson.date
          ? lesson.time
          : lesson.date + " " + lesson.time
        : isOpSlotEntry(row)
          ? row.source
          : "";
      return {
        key: row.key,
        date,
        time:
          (bjDateTime ? bjDateTime.slice(11, 16) : row.date.slice(11, 16)) ||
          (lesson?.date === date ? lesson.time : slotTime),
        classTime,
        type: ledgerType(row),
        itemTitle: ledgerItemTitle(row),
        studentNames: ledgerStudentNamesList(row, lesson, teacherLessons, data),
        state:
          row.category === "待核" || row.pendingRates?.length
            ? "待核实"
            : "已计算",
        row,
        lesson,
      };
    });
  lines.sort(
    (a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time),
  );
  return lines;
}

function isEntryLockedTeacherRate(
  data: DemoState,
  teacherObj: DemoState["teachers"][number] | undefined,
  statement: ReturnType<typeof halfMonthStatement>,
  row: PayEntry,
  lesson: DemoState["lessons"][number] | undefined,
) {
  if (row.teacherUnitPrice === undefined || statement.teacherRate <= 0) return false;
  if (isFixedUnitFineRow(row) || isFixedNpAbsentRow(row)) return false;
  if (row.quantityUnit === "课时" && row.teacherUnitPrice !== statement.teacherRate) return true;
  if (row.key.startsWith("complaint:") && lesson) {
    const lockedRate =
      data.lessonPayBasis?.[lesson.id]?.teacherRate ??
      teacherObj?.payRateHistory?.find((h) => lesson.date < h.until)?.rate;
    return lockedRate !== undefined && lockedRate !== statement.teacherRate;
  }
  return false;
}

function isEntryLockedOfficeRate(
  statement: ReturnType<typeof halfMonthStatement>,
  row: PayEntry,
) {
  if (isFixedNpAbsentRow(row)) return false;
  return (
    row.officeUnitPrice !== undefined &&
    statement.officeRate !== undefined &&
    row.officeUnitPrice !== statement.officeRate
  );
}

type ExportStatementItem = {
  teacher?: DemoState["teachers"][number];
  teacherId: string;
  statement: ReturnType<typeof halfMonthStatement>;
  status: string;
};

type OfficeSummaryRow = {
  count: number;
  teacher: number;
  office: number;
  pending: number;
  confirmed: number;
};

function buildTeacherSummaryCsvRows(
  items: {
    teacher: DemoState["teachers"][number];
    statement: ReturnType<typeof halfMonthStatement>;
    record: HalfMonthRecord | undefined;
  }[],
  period: string,
): (string | number)[][] {
  const range = periodLabel(period);
  const payout = payoutWindowValue(period);
  const rows: (string | number)[][] = [
    [
      "结算周期",
      "发薪时间",
      "老师",
      "计薪方式",
      "所属 SO",
      "确认状态",
      "货币单位",
      "底薪",
      "奖金",
      "扣款",
      "人工调整",
      "老师应结",
      "SO 应结",
      "应发总额",
      "待核实项数",
    ],
  ];
  for (const { teacher, statement, record } of items) {
    const teacherCalc = statement.rows.filter((r) => !entryAmountPending(r, "teacher"));
    const officeCalc = statement.rows.filter((r) => !entryAmountPending(r, "office"));
    const base = sum(teacherCalc, "teacher", "底薪");
    const bonus = sum(teacherCalc, "teacher", "奖金");
    const deduct = sum(teacherCalc, "teacher", "扣款");
    const adjust = sum(teacherCalc, "teacher", "人工调整");
    const teacherTotal = roundPay(base + bonus + deduct + adjust);
    const officeTotal = sum(officeCalc, "office");
    const grandTotal = roundPay(teacherTotal + officeTotal);
    const review = payrollReadiness(statement.rows, period).review;
    rows.push([
      range,
      payout,
      statement.name,
      statement.mode ?? teacher.payMode ?? "未设置",
      statement.so || "未分配 SO",
      confirmationStatus(record?.status),
      "PHP",
      base,
      bonus,
      deduct,
      adjust,
      teacherTotal,
      officeTotal,
      grandTotal,
      review,
    ]);
  }
  return rows;
}

function buildOfficeSummaryCsvRows(
  summary: Map<string, OfficeSummaryRow>,
  period: string,
): (string | number)[][] {
  const range = periodLabel(period);
  const payout = payoutWindowValue(period);
  const rows: (string | number)[][] = [
    [
      "结算周期",
      "发薪时间",
      "所属 SO",
      "货币单位",
      "老师人数",
      "老师应结合计",
      "SO 应结合计",
      "应发总额",
      "待核实项数",
      "确认进度",
    ],
  ];
  for (const [name, line] of summary) {
    rows.push([
      range,
      payout,
      name || "未分配 SO",
      "PHP",
      line.count,
      roundPay(line.teacher),
      roundPay(line.office),
      roundPay(line.teacher + line.office),
      line.pending,
      `已确认 ${line.confirmed}/${line.count}`,
    ]);
  }
  return rows;
}

function buildPayrollDetailCsvRows(
  data: DemoState,
  items: ExportStatementItem[],
  period: string,
): (string | number)[][] {
  const range = periodLabel(period);
  const payout = payoutWindowValue(period);
  const rows: (string | number)[][] = [
    [
      "结算周期",
      "老师",
      "计薪方式",
      "所属 SO",
      "确认状态",
      "发薪时间",
      "货币单位",
      "计薪日期",
      "上课时间",
      "学员",
      "流水类型",
      "计薪项目",
      "计薪数量",
      "老师单价",
      "SO 单价",
      "计薪比例",
      "老师金额",
      "SO 金额",
      "说明",
      "明细状态",
    ],
  ];
  for (const item of items) {
    const teacherObj =
      item.teacher ?? data.teachers.find((t) => t.id === item.teacherId);
    const modeLabel = item.statement.mode ?? teacherObj?.payMode ?? "未设置";
    const meta = [
      range,
      item.statement.name,
      modeLabel,
      item.statement.so || "—",
      item.status,
      payout,
      "PHP",
    ];
    const lines = buildStatementLedgerLines(data, item.teacherId, item.statement);
    if (!lines.length) {
      rows.push([
        ...meta,
        "",
        "",
        "",
        "",
        "本期无已入账计薪明细",
        "",
        "",
        "",
        "",
        0,
        0,
        "",
        "",
      ]);
      continue;
    }
    for (const line of lines) {
      const lockedTeacher = isEntryLockedTeacherRate(
        data,
        teacherObj,
        item.statement,
        line.row,
        line.lesson,
      );
      const lockedOffice = isEntryLockedOfficeRate(item.statement, line.row);
      const noteText = formatLedgerNote(
        line.row,
        line.lesson,
        data,
        lockedTeacher,
        lockedOffice,
      );
      rows.push([
        ...meta,
        line.date,
        line.classTime,
        line.studentNames.join("、"),
        line.type,
        line.itemTitle,
        line.row.quantity !== undefined && line.row.quantityUnit
          ? `${line.row.quantity} ${line.row.quantityUnit}`
          : "",
        line.row.teacherUnitPrice !== undefined ? line.row.teacherUnitPrice : "",
        line.row.officeUnitPrice !== undefined ? line.row.officeUnitPrice : "",
        formatPayRatioText(line.row),
        entryAmountPending(line.row, "teacher") ? "" : line.row.teacher,
        entryAmountPending(line.row, "office") ? "" : line.row.office,
        noteText,
        line.state,
      ]);
    }
  }
  return rows;
}

function PayrollExportMenu({
  disabled,
  teacherCount,
  officeCount,
  onExportTeacherSummary,
  onExportOfficeSummary,
  onExportAllDetails,
}: {
  disabled: boolean;
  teacherCount: number;
  officeCount: number;
  onExportTeacherSummary: () => void;
  onExportOfficeSummary: () => void;
  onExportAllDetails: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="payroll-export-wrap" ref={wrapRef}>
      <DataTransferButton
        direction="export"
        size="sm"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      />
      {open && (
        <div className="payroll-export-menu" role="menu" aria-label="导出薪资数据">
          <button
            type="button"
            role="menuitem"
            className="payroll-export-item"
            onClick={() => {
              onExportTeacherSummary();
              setOpen(false);
            }}
          >
            <span className="payroll-export-item-title">导出老师薪资汇总</span>
            <span className="payroll-export-item-desc">
              当前筛选 {teacherCount} 位老师，每人一行
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="payroll-export-item"
            onClick={() => {
              onExportOfficeSummary();
              setOpen(false);
            }}
          >
            <span className="payroll-export-item-title">导出 SO 结算汇总</span>
            <span className="payroll-export-item-desc">
              当前筛选 {officeCount} 个 SO，按 SO 汇总
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="payroll-export-item"
            onClick={() => {
              onExportAllDetails();
              setOpen(false);
            }}
          >
            <span className="payroll-export-item-title">导出全部薪资明细</span>
            <span className="payroll-export-item-desc">
              当前筛选 {teacherCount} 位老师的逐条薪资流水
            </span>
          </button>
        </div>
      )}
    </div>
  );
}

function ledgerSource(
  row: PayEntry | undefined,
  teacherId: string,
  can: (permission: string) => boolean,
) {
  const profile = "/teachers/" + encodeURIComponent(teacherId);
  if (!row) return { label: "上课记录" };
  if (row.key === "schedule" || isOpSlotEntry(row))
    return {
      label: "固定课表",
      action: "查看固定课表",
      path: can("teacher.view") ? profile : undefined,
    };
  if (directLessonEntry.test(row.key)) return { label: "上课记录" };
  if (row.key === "mode") {
    return {
      label: "老师资料",
      action: can("teacher.edit") ? "设置计薪方式" : "查看老师资料",
      path: can("teacher.view")
        ? profile + (can("teacher.edit") ? "?edit=payMode" : "")
        : undefined,
    };
  }
  if (row.key === "office" || row.key === "teacher-rate") {
    const office = row.key === "office";
    const edit = can("pay_rate.edit");
    const query = new URLSearchParams({
      tab: "rates",
    });
    if (edit) {
      query.set("edit", teacherId);
      query.set("focus", office ? "office" : "teacher");
    }
    return {
      label: "课时单价",
      action: edit
        ? office
          ? "设置 SO 单价"
          : "设置老师单价"
        : "查看课时单价",
      path: "/payroll?" + query.toString(),
    };
  }
  if (row.key.startsWith("historical-rate:"))
    return {
      label: "老师资料",
      action: "查看老师资料",
      path: can("teacher.view") ? profile : undefined,
    };
  if (row.key === "attendance-award")
    return {
      label: "出勤记录",
      action: "查看出勤记录",
      path: can("teacher.view") ? profile + "?tab=attendance" : undefined,
    };
  if (/^(praise|complaint|serious):/.test(row.key))
    return {
      label: "学员反馈",
      action: "查看反馈",
      path: can("feedback.view")
        ? "/feedback/" + encodeURIComponent(row.source)
        : undefined,
    };
  if (row.key.startsWith("action:"))
    return {
      label: "扣款记录",
      action: "查看扣款记录",
      path: can("feedback.view") ? "/feedback?tab=actions" : undefined,
    };
  return { label: row.key.startsWith("renewal") ? "续费订单" : "人工调整记录" };
}
function canReviewEntry(row: PayEntry) {
  return (
    row.category === "待核" &&
    !/^(op-unfinished|renewal-lesson|lesson-review|complaint-fee):/.test(
      row.key,
    ) &&
    !["mode", "office", "teacher-rate", "schedule"].includes(row.key)
  );
}

function PayrollReview({
  line,
  rows,
  teacherId,
  period,
  canAdjust,
  saving,
  submit,
  onClose,
}: {
  line: LedgerLine;
  rows: PayEntry[];
  teacherId: string;
  period: string;
  canAdjust: boolean;
  saving: boolean;
  submit: (command: HalfMonthCommand) => Promise<boolean>;
  onClose: () => void;
}) {
  const { data, can } = useDemo();
  const { row, lesson } = line;
  const [teacherInput, setTeacherInput] = useState("");
  const [officeInput, setOfficeInput] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const issues = row.pendingRates?.length
    ? row.pendingRates.map((side) =>
        side === "office"
          ? rows.find((r) => r.key === "office")
          : (rows.find((r) => r.key === "historical-rate:" + line.date) ??
            rows.find((r) => r.key === "teacher-rate")),
      )
    : [row];
  const reviewableIssue = issues.find(
    (issue): issue is PayEntry => Boolean(issue && canAdjust && canReviewEntry(issue)),
  );
  const names = line.studentNames.join("、");
  const pendingPeople =
    lesson &&
    (["老师", "学员"] as const).filter((person) =>
      personAttendance(lesson, person).includes("待核实"),
    );
  const attendanceHint =
    lesson &&
    (teacherNoShowHint(lesson)
      ? "开课满 10 分钟时老师仍未到堂，尚无老师的最终考勤记录。"
      : attendanceIssue(lesson) ||
        (pendingPeople?.length
          ? pendingPeople.join("和") + "的考勤尚未核定。"
          : undefined));
  return (
    <Modal open title="核实薪资明细" onClose={onClose} width={560}>
      <div className="stack">
        <dl className="detail-pairs payroll-review-pairs">
          {line.date && (
            <>
              <dt>计薪日期</dt>
              <dd>{line.date}</dd>
            </>
          )}
          {line.classTime && (
            <>
              <dt>上课时间</dt>
              <dd>{line.classTime}</dd>
            </>
          )}
          {names && (
            <>
              <dt>学员</dt>
              <dd>{names}</dd>
            </>
          )}
          {lesson?.material && (
            <>
              <dt>教材</dt>
              <dd>{lesson.material}</dd>
            </>
          )}
          {issues.map((issue, index) => {
            const source = ledgerSource(issue, teacherId, can);
            const courseReview =
              lesson && issue?.key.startsWith("lesson-review:");
            const showLesson =
              lesson && can("lesson.view") && !row.pendingRates?.length;
            return (
              <Fragment key={issue?.key ?? index}>
                <dt>待核项目</dt>
                <dd>{issue?.title ?? line.itemTitle}</dd>
                <dt>核实说明</dt>
                <dd>
                  {issue
                    ? displayDetail(issue, data)
                    : "请核对该课程适用的计薪设置。"}
                </dd>
                {courseReview && (
                  <>
                    {attendanceHint && (
                      <>
                        <dt>考勤说明</dt>
                        <dd>{attendanceHint}</dd>
                      </>
                    )}
                    <dt>课程状态</dt>
                    <dd>{lesson.status}</dd>
                    <dt>老师进堂 / 离堂</dt>
                    <dd>
                      {lesson.teacherIn || "暂无记录"} /{" "}
                      {lesson.teacherOut || "暂无记录"}
                    </dd>
                    <dt>学员进堂 / 离堂</dt>
                    <dd>
                      {lesson.studentIn || "暂无记录"} /{" "}
                      {lesson.studentOut || "暂无记录"}
                    </dd>
                  </>
                )}
                {(source.path || showLesson) && (
                  <>
                    <dt>关联入口</dt>
                    <dd className="row wrap">
                      {source.path && (
                        <Link to={source.path}>{source.action}</Link>
                      )}
                      {showLesson && (
                        <Link
                          to={"/lessons?lesson=" + encodeURIComponent(lesson.id)}
                        >
                          查看上课记录
                        </Link>
                      )}
                    </dd>
                  </>
                )}
              </Fragment>
            );
          })}
        </dl>
        {reviewableIssue && (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                await submit({
                  type: "halfPay.review",
                  teacherId,
                  period,
                  key: reviewableIssue.key,
                  note: noteInput,
                  networkPay: reviewableIssue.key.startsWith("network-pay:")
                    ? {
                        teacher: Number(teacherInput),
                        office: Number(officeInput),
                      }
                    : undefined,
                  historicalRate: reviewableIssue.key.startsWith("historical-rate:")
                    ? Number(teacherInput)
                    : undefined,
                })
              ) {
                onClose();
              }
            }}
          >
            {reviewableIssue.key.startsWith("historical-rate:") && (
              <Field label="该日老师课时单价（₱）" required>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={teacherInput}
                  onChange={(e) => setTeacherInput(e.target.value)}
                />
              </Field>
            )}
            {reviewableIssue.key.startsWith("network-pay:") && (
              <div className="form-grid">
                <Field label="本节老师应得课酬（₱）" required>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={teacherInput}
                    onChange={(e) => setTeacherInput(e.target.value)}
                  />
                </Field>
                <Field label="本节 SO 应得课酬（₱）" required>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={officeInput}
                    onChange={(e) => setOfficeInput(e.target.value)}
                  />
                </Field>
              </div>
            )}
            <Field label="待核处理说明" required>
              <input
                value={noteInput}
                required
                placeholder="填写核实结论及依据"
                onChange={(e) => setNoteInput(e.target.value)}
              />
            </Field>
            {!reviewableIssue.key.startsWith("network-pay:") && (
              <small className="muted">需要补发或补扣时，请另录入人工调整金额。</small>
            )}
            <div className="payroll-actions">
              <Button onClick={onClose}>取消</Button>
              <Button type="submit" variant="primary" loading={saving}>
                保存处理结果
              </Button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

function statementSubtotal(
  rows: PayEntry[],
  side: "teacher" | "office",
  withCurrency = true,
) {
  const calculated = rows.filter((row) => !entryAmountPending(row, side));
  if (
    calculated.length < rows.length &&
    calculated.every((row) => row[side] === 0)
  ) {
    return rows.some(
      (row) => row.category !== "等待" && entryAmountPending(row, side),
    )
      ? "待核"
      : "等待结果";
  }
  const amount = sum(calculated, side);
  return withCurrency ? money(amount) : renderListAmount(amount);
}

function statementTotalSubtotal(rows: PayEntry[], withCurrency = true) {
  const teacherCalculated = rows.filter(
    (row) => !entryAmountPending(row, "teacher"),
  );
  const officeCalculated = rows.filter(
    (row) => !entryAmountPending(row, "office"),
  );
  const teacherZeroPending =
    teacherCalculated.length < rows.length &&
    teacherCalculated.every((row) => row.teacher === 0);
  const officeZeroPending =
    officeCalculated.length < rows.length &&
    officeCalculated.every((row) => row.office === 0);
  if (teacherZeroPending && officeZeroPending) {
    return rows.some(
      (row) =>
        row.category !== "等待" &&
        (entryAmountPending(row, "teacher") ||
          entryAmountPending(row, "office")),
    )
      ? "待核"
      : "等待结果";
  }
  const total = roundPay(
    sum(teacherCalculated, "teacher") + sum(officeCalculated, "office"),
  );
  return withCurrency ? money(total) : renderListAmount(total);
}

function useLedgerView() {
  const [typeFilters, setTypeFilterValues] = useState<string[]>([]);
  const [itemFilters, setItemFilterValues] = useState<string[]>([]);
  const [stateFilters, setStateFilterValues] = useState<string[]>([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [columns, setColumns] =
    useState<readonly LedgerColumn[]>(defaultLedgerColumns);
  const [requestedPage, setDetailPage] = useState(1);
  function setTypeFilters(next: string[]) {
    setTypeFilterValues(next);
    setDetailPage(1);
  }
  function setItemFilters(next: string[]) {
    setItemFilterValues(next);
    setDetailPage(1);
  }
  function setStateFilters(next: string[]) {
    setStateFilterValues(next);
    setDetailPage(1);
  }
  function focusStateFilter(state: string) {
    setTypeFilterValues([]);
    setItemFilterValues([]);
    setStateFilterValues([state]);
    setDetailPage(1);
  }
  function resetFilters() {
    setTypeFilterValues([]);
    setItemFilterValues([]);
    setStateFilterValues([]);
    setDetailPage(1);
  }
  return {
    typeFilters,
    setTypeFilters,
    itemFilters,
    setItemFilters,
    stateFilters,
    setStateFilters,
    focusStateFilter,
    resetFilters,
    columnsOpen,
    setColumnsOpen,
    columns,
    setColumns,
    requestedPage,
    setDetailPage,
  };
}

function Statement({
  ledgerView,
  teacherId,
  statement,
  period,
  status,
}: {
  ledgerView: ReturnType<typeof useLedgerView>;
  teacherId: string;
  statement: ReturnType<typeof halfMonthStatement>;
  period: string;
  status: string;
}) {
  const { data, can } = useDemo();
  const run = useBusinessAction();
  const canAdjust = can("payroll.adjust");
  const canConfirmStatus = can("payroll.confirm");
  const canExport = can("payroll.export");
  const [saving, setSaving] = useState(false);
  async function submit(command: HalfMonthCommand) {
    if (saving) return false;
    setSaving(true);
    try {
      return await run(command);
    } finally {
      setSaving(false);
    }
  }
  const [action, setAction] = useState<"adjust" | "serious" | null>(null);
  const [confirmModal, setConfirmModal] = useState(false);
  const [side, setSide] = useState<"teacher" | "office">("teacher");
  const [adjustDirection, setAdjustDirection] = useState<1 | -1>(1);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [inspectKey, setInspectKey] = useState("");
  const [seriousItem, setSeriousItem] = useState("");
  const { canConfirm } = payrollReadiness(statement.rows, period);
  const days = payDates(period);
  const firstDate = days[0];
  const lastDate = days[days.length - 1];
  const complaints = statement.rows.filter(
    (row) => row.key.startsWith("complaint:") && row.category !== "人工调整",
  );
  const {
    typeFilters,
    setTypeFilters,
    itemFilters,
    setItemFilters,
    stateFilters,
    setStateFilters,
    focusStateFilter,
    resetFilters,
    columnsOpen,
    setColumnsOpen,
    columns,
    setColumns,
    requestedPage,
    setDetailPage,
  } = ledgerView;
  const visibleColumns = ledgerColumns.filter((column) =>
    columns.includes(column),
  );
  const waitingRows = useMemo(
    () => statement.rows.filter((row) => row.category === "等待"),
    [statement.rows],
  );
  const ledger = useMemo(
    () => buildStatementLedgerLines(data, teacherId, statement),
    [data, teacherId, statement],
  );
  const typeOptions = useMemo(() => {
    const available = new Set(ledger.map((line) => line.type));
    return ledgerTypeOrder.filter(
      (type) => type !== "基础配置" || available.has("基础配置"),
    );
  }, [ledger]);
  const itemOptions = useMemo(
    () => [...new Set(ledger.map((line) => line.itemTitle))],
    [ledger],
  );
  const inspectedLine = ledger.find(
    (line) => line.key === inspectKey && line.state === "待核实",
  );
  const hasFilters =
    typeFilters.length > 0 || itemFilters.length > 0 || stateFilters.length > 0;
  const visibleLines = ledger.filter(
    (line) =>
      (!typeFilters.length || typeFilters.includes(line.type)) &&
      (!itemFilters.length || itemFilters.includes(line.itemTitle)) &&
      (!stateFilters.length || stateFilters.includes(line.state)),
  );
  const pending = ledger.filter((line) => line.state === "待核实").length;
  const waiting = waitingRows.length;
  const waitingSummary = waitingSummaryText(waitingRows);
  const page = Math.min(
    requestedPage,
    Math.max(1, Math.ceil(visibleLines.length / LIST_PAGE_SIZE)),
  );
  const visibleRows = visibleLines.slice(
    (page - 1) * LIST_PAGE_SIZE,
    page * LIST_PAGE_SIZE,
  );
  const baseTeacher = sum(statement.rows, "teacher", "底薪");
  const bonusTeacher = sum(statement.rows, "teacher", "奖金");
  const deductTeacher = Math.abs(sum(statement.rows, "teacher", "扣款"));
  const adjustTeacher = sum(statement.rows, "teacher", "人工调整");
  const baseOffice = sum(statement.rows, "office", "底薪");
  const adjustOffice = sum(statement.rows, "office", "人工调整");
  const praiseBonus = roundPay(
    statement.rows
      .filter((r) => r.category === "奖金" && r.key.startsWith("praise:"))
      .reduce((n, r) => n + r.teacher, 0),
  );
  const awardBonus = roundPay(
    statement.rows
      .filter((r) => r.category === "奖金" && r.key === "attendance-award")
      .reduce((n, r) => n + r.teacher, 0),
  );
  const renewalBonus = roundPay(
    statement.rows
      .filter((r) => r.category === "奖金" && r.key.startsWith("renewal"))
      .reduce((n, r) => n + r.teacher, 0),
  );
  const filteredRows = visibleLines.map((line) => line.row);
  const filteredTeacherSum = sum(
    filteredRows.filter((r) => !entryAmountPending(r, "teacher")),
    "teacher",
  );
  const filteredOfficeSum = sum(
    filteredRows.filter((r) => !entryAmountPending(r, "office")),
    "office",
  );
  const closingReached = operationsNow() >= Date.parse(lastDate + "T00:00:00+08:00");
  const statusTone = status === "已确认" ? "success" : "warning";
  const teacherObj = data.teachers.find((t) => t.id === teacherId);
  const isLockedTeacherRate = (row: PayEntry, lesson: DemoState["lessons"][number] | undefined) =>
    isEntryLockedTeacherRate(data, teacherObj, statement, row, lesson);
  const isLockedOfficeRate = (row: PayEntry) =>
    isEntryLockedOfficeRate(statement, row);
  const downloadStatement = () => {
    exportCsv(
      `${period} ${statement.name} 工资单`,
      buildPayrollDetailCsvRows(
        data,
        [{ teacher: teacherObj, teacherId, statement, status }],
        period,
      ),
    );
  };
  const hasLockedRateDiff = ledger.some(
    (line) => isLockedTeacherRate(line.row, line.lesson) || isLockedOfficeRate(line.row),
  );
  const renderLedgerRow = ({
    key,
    date,
    classTime,
    type,
    itemTitle,
    studentNames,
    row,
    lesson,
    state,
  }: LedgerLine) => {
    const source = ledgerSource(row, teacherId, can);
    const lessonPath =
      lesson && can("lesson.view")
        ? "/lessons?lesson=" + encodeURIComponent(lesson.id)
        : undefined;
    const lockedTeacher = isLockedTeacherRate(row, lesson);
    const lockedOffice = isLockedOfficeRate(row);
    const noteText = formatLedgerNote(
      row,
      lesson,
      data,
      lockedTeacher,
      lockedOffice,
    );
    const cells: Record<LedgerColumn, ReactNode> = {
      计薪日期: date || "—",
      上课时间: classTime || "—",
      学员: renderStudentNames(studentNames),
      流水类型: <Badge tone={ledgerTypeTone(type)}>{type}</Badge>,
      计薪项目: itemTitle,
      计薪数量:
        row.quantity !== undefined && row.quantityUnit
          ? row.quantity + " " + row.quantityUnit
          : "—",
      老师金额: renderEntryAmountCell(row, "teacher"),
      "SO 金额": renderEntryAmountCell(row, "office"),
      明细状态: (
        <Badge
          tone={
            state === "待核实"
              ? "warning"
              : state === "已计算"
                ? "success"
                : "neutral"
          }
        >
          {state}
        </Badge>
      ),
      课型: lesson?.kind || "—",
      课程时长: lesson ? lesson.duration + " 分钟" : "—",
      课程状态: lesson?.status || "—",
      老师单价:
        row.teacherUnitPrice !== undefined ? (
          lockedTeacher ? (
            <span className="payroll-locked-rate">
              <span>{payNumber(row.teacherUnitPrice)}</span>
              <Tooltip content={`按课程确认/发生时锁定单价计薪，当前现行老师单价为 ${payNumber(statement.teacherRate)} / 课时`}>
                <span className="payroll-locked-tag" tabIndex={0}>锁定价</span>
              </Tooltip>
            </span>
          ) : (
            payNumber(row.teacherUnitPrice)
          )
        ) : (
          "—"
        ),
      "SO 单价":
        row.officeUnitPrice !== undefined ? (
          lockedOffice ? (
            <span className="payroll-locked-rate">
              <span>{payNumber(row.officeUnitPrice)}</span>
              <Tooltip content={`按课程确认/发生时锁定单价计薪，当前现行 SO 单价为 ${payNumber(statement.officeRate!)} / 课时`}>
                <span className="payroll-locked-tag" tabIndex={0}>锁定价</span>
              </Tooltip>
            </span>
          ) : (
            payNumber(row.officeUnitPrice)
          )
        ) : (
          "—"
        ),
      计薪比例: formatPayRatio(row),
      说明: noteText || "—",
    };
    return (
      <tr key={key}>
        {visibleColumns.map((column) => (
          <td key={column} className={ledgerColumnClass[column]}>
            {cells[column]}
          </td>
        ))}
        <td className="payroll-entry-actions">
          <div className="payroll-entry-action-list">
            {state === "待核实" ? (
              <button
                type="button"
                className="text-link"
                onClick={() => setInspectKey(key)}
              >
                核实
              </button>
            ) : (
              <>
                {row.key.startsWith("complaint-fee:") &&
                  lesson &&
                  (lesson.date < firstDate || lesson.date > lastDate) && (
                    <Link
                      to={`/payroll/${lesson.date.slice(0, 7)}-${Number(lesson.date.slice(8)) <= 15 ? 1 : 2}/${encodeURIComponent(teacherId)}`}
                      state={{ listSearch: "?period=" + period }}
                    >
                      查看涉事周期工资单
                    </Link>
                  )}
                {source.path && <Link to={source.path}>{source.action}</Link>}
                {row.key.startsWith("renewal-lesson:") && can("lesson.view")
                  ? row.dependsOn?.map((depKey) => {
                      const id = depKey.slice("lesson-review:".length);
                      return (
                        <Link
                          key={id}
                          to={"/lessons?lesson=" + encodeURIComponent(id)}
                        >
                          {lessonLabel(data, id)}
                        </Link>
                      );
                    })
                  : lessonPath && <Link to={lessonPath}>查看上课记录</Link>}
                {!source.path &&
                  !lessonPath &&
                  !(
                    row.key.startsWith("renewal-lesson:") &&
                    can("lesson.view") &&
                    row.dependsOn?.length
                  ) &&
                  "—"}
              </>
            )}
          </div>
        </td>
      </tr>
    );
  };
  const lessonsHistoryLink =
    "/lessons?" +
    new URLSearchParams({
      q: statement.name,
      from: firstDate,
      to: lastDate,
    }).toString();
  return (
    <div className="stack payroll-statement">
      <div className="payroll-statement-head">
        <div className="payroll-statement-title-row">
          <h1>{statement.name} · 工资单</h1>
          <Badge tone={statusTone}>{status}</Badge>
        </div>
        <div className="row payroll-statement-actions">
          <span className="payroll-currency-note">
            <Coins size={14} />
            金额单位：菲律宾比索（PHP / ₱）
          </span>
          {canExport && (
            <DataTransferButton
              direction="export"
              size="sm"
              onClick={downloadStatement}
            >
              导出工资单
            </DataTransferButton>
          )}
          {status === "待确认" && canAdjust && complaints.length > 0 && (
            <Button
              size="sm"
              onClick={() => {
                setSeriousItem("");
                setAction("serious");
              }}
            >
              登记严重违规
            </Button>
          )}
          {status === "待确认" && canAdjust && (
            <Button
              size="sm"
              onClick={() => {
                setSide("teacher");
                setAdjustDirection(1);
                setAmount("");
                setNote("");
                setAction("adjust");
              }}
            >
              人工调整
            </Button>
          )}
          {status === "待确认" && canConfirmStatus && (
            <Button
              size="sm"
              variant="primary"
              disabled={saving || !canConfirm}
              onClick={() => setConfirmModal(true)}
            >
              确认薪资
            </Button>
          )}
        </div>
      </div>
      <section className="payroll-meta-card" aria-label="工资单基本信息">
        <dl className="payroll-meta-grid">
          <div className="payroll-meta-item">
            <dt>结算周期</dt>
            <dd>{periodLabel(period)}</dd>
          </div>
          <div className="payroll-meta-item">
            <dt>发薪时间</dt>
            <dd>{payoutWindowValue(period)}</dd>
          </div>
          <div className="payroll-meta-item">
            <dt>所属 SO</dt>
            <dd>{statement.so || "—"}</dd>
          </div>
          <div className="payroll-meta-item">
            <dt>计薪方式</dt>
            <dd className="payroll-meta-mode">
              {statement.mode ? (
                <>
                  <Badge tone={statement.mode === "OP" ? "info" : "neutral"}>
                    {statement.mode}
                  </Badge>
                  <small>
                    {statement.mode === "OP" ? "固定时段" : "按课计薪"}
                  </small>
                </>
              ) : (
                <Badge tone="warning">待设置</Badge>
              )}
            </dd>
          </div>
          <div className="payroll-meta-item">
            <dt>老师单价</dt>
            <dd>
              {statement.teacherRate > 0 ? (
                <>
                  <span>{payNumber(statement.teacherRate)}</span>
                  <span className="payroll-meta-unit">/ 课时</span>
                </>
              ) : (
                <Badge tone="warning">待设置</Badge>
              )}
            </dd>
          </div>
          <div className="payroll-meta-item">
            <dt>SO 单价</dt>
            <dd>
              {statement.officeRate !== undefined ? (
                <>
                  <span>{payNumber(statement.officeRate)}</span>
                  <span className="payroll-meta-unit">/ 课时</span>
                </>
              ) : (
                <Badge tone="warning">待设置</Badge>
              )}
            </dd>
          </div>
        </dl>
      </section>
      {status === "待确认" && !canConfirm && (
        <div className="notice notice-warning row wrap">
          <span>
            暂不可确认工资单：
            {[
              pending > 0 ? `有 ${pending} 项待核实` : "",
              waitingSummary,
              !closingReached ? `需等到周期最后一天（${lastDate}）且当日课程与固定时段全部结束` : "",
            ]
              .filter(Boolean)
              .join("；")}
            。
          </span>
          {pending > 0 && (
            <Button size="xs" onClick={() => focusStateFilter("待核实")}>
              仅看待核实
            </Button>
          )}
        </div>
      )}
      <Panel title="应结汇总">
        <div className="payroll-formula-grid">
          <div className="payroll-formula-box">
            <div className="payroll-formula-head">
              <span>{pending || waiting ? "老师已计算小计" : "老师应结"}</span>
              <strong aria-label={pending || waiting ? "老师已计算小计" : "老师应结"}>
                {statementSubtotal(statement.rows, "teacher", false)}
              </strong>
            </div>
            <div className="payroll-formula-line">
              <span>底薪 {payNumber(baseTeacher)}</span>
              <span>+ 奖金 {payNumber(bonusTeacher)}</span>
              <span>− 扣款 {payNumber(deductTeacher)}</span>
              <span>+ 人工调整 {signedPayNumber(adjustTeacher)}</span>
            </div>
            {(praiseBonus > 0 || awardBonus > 0 || renewalBonus > 0) && (
              <div className="payroll-formula-sub">
                <span>奖金构成：</span>
                {praiseBonus > 0 && <span>好评奖 {payNumber(praiseBonus)}</span>}
                {awardBonus > 0 && <span>全勤奖 {payNumber(awardBonus)}</span>}
                {renewalBonus > 0 && <span>续费奖 {payNumber(renewalBonus)}</span>}
              </div>
            )}
          </div>
          <div className="payroll-formula-box">
            <div className="payroll-formula-head">
              <span>{pending || waiting ? "SO 已计算小计" : "SO 应结"}</span>
              <strong aria-label={pending || waiting ? "SO 已计算小计" : "SO 应结"}>
                {statementSubtotal(statement.rows, "office", false)}
              </strong>
            </div>
            <div className="payroll-formula-line">
              <span>底薪 {payNumber(baseOffice)}</span>
              <span>+ 人工调整 {signedPayNumber(adjustOffice)}</span>
            </div>
          </div>
        </div>
      </Panel>
      <Panel title="薪资明细" className="payroll-ledger">
        <div
          className="record-list-tools payroll-ledger-tools"
          role="group"
          aria-label="薪资明细筛选"
        >
          <Select
            multiple
            checkboxOptions
            className="payroll-multi-select"
            aria-label="流水类型"
            value={typeFilters.length ? typeFilters : ["全部"]}
            onValueChange={(next) =>
              setTypeFilters(normalizeMultiFilter(typeFilters, next))
            }
          >
            <option value="全部">全部流水类型</option>
            {typeOptions.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </Select>
          <Select
            multiple
            checkboxOptions
            className="payroll-multi-select"
            aria-label="计薪项目"
            value={itemFilters.length ? itemFilters : ["全部"]}
            onValueChange={(next) =>
              setItemFilters(normalizeMultiFilter(itemFilters, next))
            }
          >
            <option value="全部">全部计薪项目</option>
            {itemOptions.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </Select>
          <Select
            multiple
            checkboxOptions
            className="payroll-multi-select"
            aria-label="明细状态"
            value={stateFilters.length ? stateFilters : ["全部"]}
            onValueChange={(next) =>
              setStateFilters(normalizeMultiFilter(stateFilters, next))
            }
          >
            <option value="全部">全部明细状态</option>
            <option value="已计算">已计算</option>
            <option value="待核实">待核实</option>
          </Select>
          {hasFilters && (
            <Button size="sm" variant="ghost" onClick={resetFilters}>
              重置筛选
            </Button>
          )}
          <div className="payroll-ledger-tools-right">
            {hasFilters && visibleLines.length > 0 && (
              <span className="payroll-filter-summary">
                已筛 {visibleLines.length} 项 · 老师 {signedPayNumber(filteredTeacherSum)} / SO {signedPayNumber(filteredOfficeSum)}
              </span>
            )}
            {can("lesson.view") && (
              <Link className="payroll-view-link" to={lessonsHistoryLink}>
                查看当期上课记录
              </Link>
            )}
            <Button
              size="sm"
              aria-expanded={columnsOpen}
              onClick={() => setColumnsOpen(!columnsOpen)}
            >
              <SlidersHorizontal size={14} />
              显示列
            </Button>
          </div>
        </div>
        {columnsOpen && (
          <div
            className="inset row wrap payroll-column-options"
            role="group"
            aria-label="可选显示列"
          >
            {ledgerColumns.map((column) => (
              <label key={column} className="select-row">
                <input
                  type="checkbox"
                  checked={columns.includes(column)}
                  onChange={(e) =>
                    setColumns(
                      e.target.checked
                        ? [...columns, column]
                        : columns.filter((c) => c !== column),
                    )
                  }
                />
                {column}
              </label>
            ))}
          </div>
        )}
        {status !== "待确认" && (
          <p className="payroll-ledger-note">
            课程资料来自当前上课记录，金额取自已确认工资单。
          </p>
        )}
        {hasLockedRateDiff && (
          <div className="notice notice-info payroll-locked-rate-notice">
            部分明细按课程确认或发生时锁定的历史单价计薪，与页头现行单价不同，已在单价旁标示「锁定价」。
          </div>
        )}
        <div
          className="table-wrap payroll-ledger-scroll"
          role="region"
          aria-label="薪资明细滚动区"
          tabIndex={0}
        >
          <table aria-label="薪资明细">
            <thead>
              <tr>
                {visibleColumns.map((column) => (
                  <th key={column} className={ledgerColumnClass[column]}>
                    {column}
                  </th>
                ))}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map(renderLedgerRow)}
              {!visibleLines.length && (
                <tr>
                  <td colSpan={visibleColumns.length + 1}>
                    {hasFilters
                      ? "没有符合筛选条件的明细。"
                      : waiting > 0
                        ? "本期暂无已生成或待核实的薪资流水，未开始及等待考勤回传的课程将在完成后自动入账。"
                        : "本期没有薪资明细。"}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <ListPagination
          total={visibleLines.length}
          page={page}
          onChange={setDetailPage}
        />
      </Panel>
      {inspectedLine && (
        <PayrollReview
          line={inspectedLine}
          rows={statement.rows}
          teacherId={teacherId}
          period={period}
          canAdjust={canAdjust && status === "待确认"}
          saving={saving}
          submit={submit}
          onClose={() => setInspectKey("")}
        />
      )}
      {confirmModal && (
        <Modal
          open
          title="确认半月工资单"
          onClose={() => setConfirmModal(false)}
          width={440}
        >
          <div className="stack">
            <p>
              确认后将锁定 <strong>{statement.name}</strong>（{periodLabel(period)}）的薪资快照，后续修改规则或单价不再改动本期已确认金额。
            </p>
            <div className="inset">
              老师应结：{statementSubtotal(statement.rows, "teacher", false)} · SO 应结：{statementSubtotal(statement.rows, "office", false)}（单位：PHP）
            </div>
            <div className="payroll-actions">
              <Button onClick={() => setConfirmModal(false)}>取消</Button>
              <Button
                variant="primary"
                loading={saving}
                onClick={async () => {
                  if (
                    await submit({
                      type: "halfPay.status",
                      teacherId,
                      period,
                      status: "已确认",
                    })
                  ) {
                    setConfirmModal(false);
                  }
                }}
              >
                确认锁定
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {status === "待确认" && canAdjust && action === "serious" && (
        <Modal open title="登记严重违规" onClose={() => setAction(null)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (
                seriousItem &&
                (await submit({
                  type: "halfPay.serious",
                  teacherId,
                  period,
                  feedbackId: seriousItem,
                }))
              )
                setAction(null);
            }}
          >
            <Field label="已核实差评">
              <Select value={seriousItem} onValueChange={setSeriousItem}>
                <option value="">请选择</option>
                {complaints.map((row) => (
                  <option key={row.key} value={row.source}>
                    {sourceLabel(row, data, statement.name)}
                  </option>
                ))}
              </Select>
            </Field>
            <Button
              type="submit"
              disabled={saving || !seriousItem}
              variant="secondary"
            >
              转为严重违规待核
            </Button>
          </form>
        </Modal>
      )}
      {status === "待确认" && canAdjust && action === "adjust" && (
        <Modal open title="人工调整" onClose={() => setAction(null)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              const signed = adjustDirection * Math.abs(Number(amount));
              if (
                await submit({
                  type: "halfPay.adjust",
                  teacherId,
                  period,
                  side,
                  amount: signed,
                  note,
                })
              ) {
                setAction(null);
              }
            }}
          >
            <Field label="调整对象">
              <Select
                value={side}
                onValueChange={(value) =>
                  setSide(value === "office" ? "office" : "teacher")
                }
              >
                <option value="teacher">老师</option>
                <option value="office">SO</option>
              </Select>
            </Field>
            <Field label="调整方向">
              <div className="payroll-direction-toggle">
                <Button
                  size="sm"
                  variant={adjustDirection === 1 ? "primary" : "secondary"}
                  onClick={() => setAdjustDirection(1)}
                >
                  增加 (+)
                </Button>
                <Button
                  size="sm"
                  variant={adjustDirection === -1 ? "danger-solid" : "secondary"}
                  onClick={() => setAdjustDirection(-1)}
                >
                  扣减 (−)
                </Button>
              </div>
            </Field>
            <Field label="调整金额（正数）" required>
              <input
                type="number"
                min="0.01"
                step="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
            {Number(amount) > 0 && (
              <div className="inset">
                本次将记入：{adjustDirection === 1 ? "+" : "−"}
                {money(Math.abs(Number(amount)))}（{side === "teacher" ? "老师" : "SO"}）
              </div>
            )}
            <Field label="调整原因" required>
              <input
                required
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </Field>
            <div className="payroll-actions">
              <Button onClick={() => setAction(null)}>取消</Button>
              <Button type="submit" variant="primary" loading={saving}>
                添加调整
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
