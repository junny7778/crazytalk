import { useEffect, useMemo, useRef, useState, type MutableRefObject } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  DEMO_TODAY,
  currentVisitMonth,
  filterRenewalRecordsForMonth,
  formatRenewalStudentNames,
  getRenewalCurrentBalance,
  getRenewalRecordOrganization,
  isRenewalExitedInMonth,
  isRenewalNotRenewedInMonth,
  isRenewalPendingAtMonthEnd,
  isRenewalRenewedInMonth,
  isValidRenewalMonth,
  organizationView,
  recentVisitMonths,
  type RenewalRecord,
} from "@crazytalk/shared";
import { useDemo, useStateIndexes } from "@crazytalk/shared/react";
import {
  Badge,
  Button,
  DatePicker,
  EmptyState,
  SearchInput,
  Select,
  useToast,
} from "@crazytalk/ui";
import ListPagination from "./ListPagination";
import MarkNotRenewingModal from "./MarkNotRenewingModal";
import { OrganizationFilters } from "./OrganizationFilters";
import { downloadTable } from "../lib/export";

function statusTone(
  status: RenewalRecord["status"],
): "warning" | "success" | "danger" | "neutral" {
  if (status === "待续费") return "warning";
  if (status === "已续费") return "success";
  if (status === "不续费") return "danger";
  return "neutral";
}

function formatMonthSelectLabel(ym: string, currentYear: string) {
  const [y, m] = ym.split("-");
  const mNum = Number(m);
  return y === currentYear ? `${mNum}月` : `${y.slice(2)}年${mNum}月`;
}

export default function StudentRenewalPool({
  onRenew,
  onVisit,
  onQuickView,
  exportRef,
  onMetaChange,
}: {
  onRenew: (studentId: string) => void;
  onVisit: (studentId: string) => void;
  onQuickView: (studentId: string) => void;
  exportRef?: MutableRefObject<(() => Promise<void>) | null>;
  onMetaChange?: (meta: { count: number; exporting: boolean }) => void;
}) {
  const { data, can, act } = useDemo();
  const indexes = useStateIndexes();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [exporting, setExporting] = useState(false);
  const [notRenewingTarget, setNotRenewingTarget] = useState<{
    renewalId: string;
    studentId: string;
    studentName: string;
  } | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);

  const q = params.get("q") || "";
  const renewalMonth = params.get("renewalMonth") || "";
  const rawPoolStatus = params.get("poolStatus");
  const poolStatus: "" | RenewalRecord["status"] =
    rawPoolStatus === "待续费" ||
    rawPoolStatus === "已续费" ||
    rawPoolStatus === "不续费" ||
    rawPoolStatus === "已退池"
      ? rawPoolStatus
      : "";
  const channelFilter = params.get("channel") || "";
  const projectFilter = params.get("project") || "";
  const teamFilter = params.get("team") || "";
  const groupFilter = params.get("group") || "";
  const ownerFilter = params.get("owner") || "";
  const requestedPage = Math.max(1, Number(params.get("page")) || 1);

  const activeBaseMonth = currentVisitMonth(DEMO_TODAY);
  const currentYear = activeBaseMonth.slice(0, 4);
  const recentMonths = useMemo(
    () => [...recentVisitMonths(activeBaseMonth, 3)].reverse(),
    [activeBaseMonth],
  );
  const [customMonthMode, setCustomMonthMode] = useState(false);
  const showCustomMonthPicker =
    customMonthMode || (Boolean(renewalMonth) && !recentMonths.includes(renewalMonth));
  const monthSelectValue = showCustomMonthPicker ? "__custom__" : renewalMonth;

  const update = (key: string, value: string) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      value ? next.set(key, value) : next.delete(key);
      if (key !== "page") next.delete("page");
      return next;
    });

  const orgVisibleIds = useMemo(
    () => new Set(organizationView(data, params).students.map((s) => s.id)),
    [data, params],
  );

  const enriched = useMemo(() => {
    return (data.renewals ?? []).map((record) => {
      const org = getRenewalRecordOrganization(data, record, indexes);
      const student = indexes.studentsById.get(record.studentId);
      const names = formatRenewalStudentNames(record, indexes.studentsById);
      const balance = getRenewalCurrentBalance(record, data, indexes);
      const channel = record.channel || student?.channel || "";
      const project = record.project || student?.project || "";
      return {
        record,
        org,
        student,
        names,
        balance,
        channel,
        project,
      };
    });
  }, [data, indexes]);

  const ownerOptions = useMemo(
    () =>
      [...new Set(enriched.map((item) => item.org.owner).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, "zh-CN"),
      ),
    [enriched],
  );

  const channelEntry = channelFilter
    ? data.catalog.find((c) => c.type === "渠道" && c.name === channelFilter)
    : undefined;
  const channelOptions = useMemo(
    () => [
      ...new Set([
        ...data.catalog.filter((c) => c.type === "渠道" && c.enabled).map((c) => c.name),
        ...enriched.map((item) => item.channel).filter(Boolean),
      ]),
    ],
    [data.catalog, enriched],
  );
  const projectOptions = useMemo(
    () => [
      ...new Set([
        ...data.catalog
          .filter(
            (p) =>
              p.type === "项目" &&
              p.enabled &&
              (!channelEntry || p.channelIds?.includes(channelEntry.id)),
          )
          .map((p) => p.name),
        ...enriched
          .filter((item) => !channelFilter || item.channel === channelFilter)
          .map((item) => item.project)
          .filter(Boolean),
      ]),
    ],
    [data.catalog, channelEntry, channelFilter, enriched],
  );

  const dimensionMatched = useMemo(() => {
    const keyword = q.trim().toLowerCase();
    return enriched.filter(({ record, org, student, names, channel, project }) => {
      if (teamFilter || groupFilter) {
        if (teamFilter && org.team !== teamFilter) return false;
        if (groupFilter && org.group !== groupFilter) return false;
      } else if (
        record.studentIds.length > 0 &&
        !record.studentIds.some((id) => orgVisibleIds.has(id))
      ) {
        return false;
      }
      if (channelFilter && channel !== channelFilter) return false;
      if (projectFilter && project !== projectFilter) return false;
      if (ownerFilter && org.owner !== ownerFilter) return false;
      if (keyword) {
        const memberPhone = record.studentIds
          .map((id) => indexes.studentsById.get(id)?.phone || "")
          .join(" ");
        const haystack = `${record.studentId} ${record.studentIds.join(" ")} ${names.displayName} ${student?.englishName || ""} ${student?.groupName || ""} ${memberPhone} ${org.owner}`.toLowerCase();
        if (!haystack.includes(keyword)) return false;
      }
      return true;
    });
  }, [
    enriched,
    teamFilter,
    groupFilter,
    orgVisibleIds,
    channelFilter,
    projectFilter,
    ownerFilter,
    q,
    indexes.studentsById,
  ]);

  const counts = useMemo(() => {
    const records = dimensionMatched.map((item) => item.record);
    if (!renewalMonth) {
      const pending = records.filter((r) => r.status === "待续费").length;
      const renewed = records.filter((r) => r.status === "已续费").length;
      const notRenewed = records.filter((r) => r.status === "不续费").length;
      const exited = records.filter((r) => r.status === "已退池").length;
      return { pending, renewed, notRenewed, exited, all: records.length };
    }
    const pending = records.filter((r) => isRenewalPendingAtMonthEnd(r, renewalMonth)).length;
    const renewed = records.filter((r) => isRenewalRenewedInMonth(r, renewalMonth)).length;
    const notRenewed = records.filter((r) => isRenewalNotRenewedInMonth(r, renewalMonth)).length;
    const exited = records.filter((r) => isRenewalExitedInMonth(r, renewalMonth)).length;
    return { pending, renewed, notRenewed, exited, all: pending + renewed + notRenewed + exited };
  }, [dimensionMatched, renewalMonth]);

  const filtered = useMemo(() => {
    const byId = new Map(dimensionMatched.map((item) => [item.record.id, item]));
    const ordered = filterRenewalRecordsForMonth(
      dimensionMatched.map((item) => item.record),
      { month: renewalMonth, poolStatus },
    );
    return ordered.map((r) => byId.get(r.id)!);
  }, [dimensionMatched, renewalMonth, poolStatus]);

  const page = Math.min(requestedPage, Math.max(1, Math.ceil(filtered.length / 25)));
  async function handleRestorePending(record: RenewalRecord) {
    if (restoringId) return;
    setRestoringId(record.id);
    try {
      const result = await act({
        type: "renewal.restorePending",
        renewalId: record.id,
        studentId: record.studentId,
      });
      toast(result.message);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "恢复失败，请重试", {
        tone: "error",
      });
    } finally {
      setRestoringId(null);
    }
  }

  const pageRows = filtered.slice((page - 1) * 25, page * 25);

  const summaryRate =
    counts.pending + counts.renewed > 0
      ? `${Math.round((counts.renewed / (counts.pending + counts.renewed)) * 1000) / 10}%`
      : "—";

  async function handleExport() {
    if (exporting || !filtered.length) return;
    setExporting(true);
    try {
      await downloadTable(
        `续费名单_${renewalMonth || "全部月份"}`,
        [
          "学员",
          "共享成员",
          "所属队伍",
          "所属组别",
          "负责教务",
          "渠道",
          "项目",
          "当前剩余课时",
          "入池时剩余课时",
          "入池日期",
          "续费状态",
          "续费日期",
          "续费课时",
          "登记金额（元）",
          "不续费日期",
          "不续费原因",
          "退池日期",
          "退池原因",
        ],
        filtered.map(({ record, org, names, balance, channel, project }) => [
          names.primaryName,
          names.sharedNames.join("、"),
          org.team,
          org.group,
          org.owner,
          channel,
          project,
          balance,
          record.enteredBalance,
          record.enteredDate,
          record.status,
          record.renewedDate || "",
          record.renewedUnits ?? "",
          record.renewedAmount ?? "",
          record.notRenewedDate || "",
          record.notRenewedReason || "",
          record.exitedDate || "",
          record.exitReason || "",
        ]),
      );
      toast(`已导出 ${filtered.length} 条续费记录`);
    } catch {
      toast("导出未完成，请重试", { tone: "error" });
    } finally {
      setExporting(false);
    }
  }

  const latestExportRef = useRef(handleExport);
  latestExportRef.current = handleExport;
  useEffect(() => {
    if (!exportRef) return;
    exportRef.current = () => latestExportRef.current();
    return () => {
      exportRef.current = null;
    };
  }, [exportRef]);
  useEffect(() => {
    onMetaChange?.({ count: filtered.length, exporting });
  }, [onMetaChange, filtered.length, exporting]);

  return (
    <div className="stack">
      <div className="renewal-pool-summary" role="region" aria-label="续费池汇总">
        <div className="renewal-pool-kpi">
          <span>{renewalMonth ? `${renewalMonth} 应续费` : "应续费总数"}</span>
          <strong>{counts.pending + counts.renewed}</strong>
          <small className="muted">待续费 + 已续费</small>
        </div>
        <div className="renewal-pool-kpi">
          <span>{renewalMonth ? "月末待续费" : "待续费"}</span>
          <strong>{counts.pending}</strong>
          <small className="muted">剩余 ≤ {data.rules.lowBalance} 课时待跟进</small>
        </div>
        <div className="renewal-pool-kpi">
          <span>{renewalMonth ? "本月已续费" : "已续费"}</span>
          <strong>{counts.renewed}</strong>
          <small className="muted">已完成续费充值</small>
        </div>
        <div className="renewal-pool-kpi">
          <span>续费率</span>
          <strong>{summaryRate}</strong>
          <small className="muted">已续费 ÷ 应续费</small>
        </div>
      </div>

      <div className="toolbar">
        <SearchInput
          value={q}
          onChange={(v) => update("q", v)}
          placeholder="搜索学员、ID、手机号或教务"
        />
        <Select
          aria-label="续费状态筛选"
          value={poolStatus}
          onValueChange={(v) => update("poolStatus", v)}
        >
          <option value="">全部记录</option>
          <option value="待续费">待续费</option>
          <option value="已续费">已续费</option>
          <option value="不续费">不续费</option>
          <option value="已退池">已退池</option>
        </Select>
        <Select
          aria-label="续费统计月份"
          value={monthSelectValue}
          onValueChange={(nextValue) => {
            if (nextValue === "__custom__") {
              setCustomMonthMode(true);
              update("renewalMonth", renewalMonth || activeBaseMonth);
              return;
            }
            setCustomMonthMode(false);
            update("renewalMonth", nextValue);
          }}
        >
          <option value="">全部月份</option>
          {recentMonths.map((ym, idx) => {
            const prefix = idx === 0 ? "本月" : idx === 1 ? "上月" : "前月";
            return (
              <option key={ym} value={ym}>
                {prefix}（{formatMonthSelectLabel(ym, currentYear)}）
              </option>
            );
          })}
          <option value="__custom__">指定月份…</option>
        </Select>
        {showCustomMonthPicker && (
          <div className="visit-month-picker">
            <DatePicker
              placeholder="选择月份"
              mode="month"
              value={renewalMonth || activeBaseMonth}
              onValueChange={(nextMonth) => {
                if (nextMonth && isValidRenewalMonth(nextMonth)) {
                  update("renewalMonth", nextMonth);
                }
              }}
            />
          </div>
        )}
        <Select
          aria-label="渠道筛选"
          value={channelFilter}
          onValueChange={(nextChannel) => {
            setParams((current) => {
              const next = new URLSearchParams(current);
              nextChannel ? next.set("channel", nextChannel) : next.delete("channel");
              if (nextChannel && next.get("project")) {
                next.delete("project");
              }
              next.delete("page");
              return next;
            });
          }}
        >
          <option value="">全部渠道</option>
          {channelOptions.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
        <Select
          aria-label="项目筛选"
          value={projectFilter}
          onValueChange={(v) => update("project", v)}
        >
          <option value="">全部项目</option>
          {projectOptions.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
        <OrganizationFilters data={data} />
        <Select
          aria-label="负责教务筛选"
          value={ownerFilter}
          onValueChange={(v) => update("owner", v)}
        >
          <option value="">全部教务</option>
          {ownerOptions.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
        </Select>
      </div>

      {pageRows.length ? (
        <div className="table-wrap">
          <table className="students-table renewal-pool-table">
            <thead>
              <tr>
                <th>学员</th>
                <th>所属队伍</th>
                <th>所属组别</th>
                <th>负责教务</th>
                <th>当前剩余课时</th>
                <th>入池日期</th>
                <th>续费状态</th>
                <th>续费日期</th>
                <th>续费课时 / 金额</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map(({ record, org, names, balance }) => {
                const displayStatus: RenewalRecord["status"] =
                  renewalMonth && isRenewalPendingAtMonthEnd(record, renewalMonth)
                    ? "待续费"
                    : record.status;
                return (
                  <tr key={record.id}>
                    <td>
                      <Link to={`/students/${record.studentId}?tab=credits`}>
                        <strong>{names.primaryName}</strong>
                      </Link>
                      {names.sharedNames.length > 0 && (
                        <small className="muted" style={{ display: "block" }}>
                          共享：{names.sharedNames.join("、")}
                        </small>
                      )}
                    </td>
                    <td>{org.team}</td>
                    <td>{org.group}</td>
                    <td>{org.owner}</td>
                    <td>
                      <strong>{balance} 课时</strong>
                      <small className="muted" style={{ display: "block" }}>
                        入池时 {record.enteredBalance} 课时
                      </small>
                    </td>
                    <td>{record.enteredDate}</td>
                    <td>
                      <Badge tone={statusTone(displayStatus)}>
                        {displayStatus}
                      </Badge>
                    </td>
                    <td>
                      {displayStatus === "已续费" && record.renewedDate ? (
                        record.renewedDate
                      ) : displayStatus === "不续费" ? (
                        <>
                          {record.notRenewedDate || "—"}
                          {record.notRenewedReason && (
                            <small className="muted" style={{ display: "block" }}>
                              原因：{record.notRenewedReason}
                            </small>
                          )}
                        </>
                      ) : record.status === "已退池" && record.exitedDate ? (
                        `${record.exitedDate}（${record.exitReason || "退池"}）`
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      {displayStatus === "已续费" && record.renewedUnits !== undefined ? (
                        <>
                          +{record.renewedUnits} 课时
                          {record.renewedAmount !== undefined && (
                            <small className="muted" style={{ display: "block" }}>
                              ¥{record.renewedAmount}
                            </small>
                          )}
                        </>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>
                      <div className="student-row-actions">
                        <Link
                          className="student-name"
                          to={`/students/${record.studentId}?tab=credits`}
                        >
                          查看
                        </Link>
                        <Button
                          size="xs"
                          variant="ghost"
                          onClick={() => onQuickView(record.studentId)}
                        >
                          速览
                        </Button>
                        {record.status === "待续费" && can("credit.add") && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => onRenew(record.studentId)}
                          >
                            登记续费
                          </Button>
                        )}
                        {record.status === "待续费" && can("student.edit") && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() => onVisit(record.studentId)}
                          >
                            续费回访
                          </Button>
                        )}
                        {record.status === "待续费" && can("student.edit") && (
                          <Button
                            size="xs"
                            variant="ghost"
                            onClick={() =>
                              setNotRenewingTarget({
                                renewalId: record.id,
                                studentId: record.studentId,
                                studentName: names.primaryName,
                              })
                            }
                          >
                            标记不续费
                          </Button>
                        )}
                        {record.status === "不续费" && can("student.edit") && (
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={restoringId === record.id}
                            onClick={() => void handleRestorePending(record)}
                          >
                            {restoringId === record.id ? "恢复中…" : "恢复待续费"}
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState
          title="暂无符合条件的续费记录"
          description="可切换状态页签或调整月份、队伍与教务筛选条件。"
        />
      )}

      <ListPagination
        total={filtered.length}
        page={page}
        onChange={(p) => update("page", String(p))}
      />
      <MarkNotRenewingModal
        open={Boolean(notRenewingTarget)}
        studentName={notRenewingTarget?.studentName || ""}
        renewalId={notRenewingTarget?.renewalId ?? null}
        studentId={notRenewingTarget?.studentId ?? null}
        onClose={() => setNotRenewingTarget(null)}
      />
    </div>
  );
}
