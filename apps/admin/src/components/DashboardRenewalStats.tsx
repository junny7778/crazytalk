import { Fragment, useMemo, useState } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  DEMO_TODAY,
  computeRenewalMonthlyStats,
  getRenewalRecordOrganization,
  isValidRenewalMonth,
  shiftRenewalMonth,
  type DemoState,
} from "@crazytalk/shared";
import {
  Button,
  DataExplanation,
  DatePicker,
  Panel,
  Select,
  StatCard,
  Tabs,
  tokens,
} from "@crazytalk/ui";
import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import DataTransferButton from "./DataTransferButton";
import { downloadTable } from "../lib/export";

type OrgViewMode = "team" | "group" | "owner";

export default function DashboardRenewalStats({
  allData,
  team,
  group,
  channel,
  project,
  onNavigate,
}: {
  allData: DemoState;
  team: string;
  group: string;
  channel: string;
  project: string;
  onNavigate: (path: string) => void;
}) {
  const [month, setMonth] = useState(() => DEMO_TODAY.slice(0, 7));
  const [owner, setOwner] = useState("全部教务");
  const [orgView, setOrgView] = useState<OrgViewMode>("team");
  const [expandedTeams, setExpandedTeams] = useState<string[]>([]);
  const [expandedGroups, setExpandedGroups] = useState<string[]>([]);

  const ownerOptions = useMemo(() => {
    const names = new Set<string>();
    for (const r of allData.renewals ?? []) {
      const org = getRenewalRecordOrganization(allData, r);
      if (team && org.team !== team) continue;
      if (group && org.group !== group) continue;
      names.add(org.owner);
    }
    return [...names].filter(Boolean).sort((a, b) => a.localeCompare(b, "zh-CN"));
  }, [allData, team, group]);

  const effectiveOwner = ownerOptions.includes(owner) ? owner : "全部教务";

  const stats = useMemo(
    () =>
      computeRenewalMonthlyStats(allData, {
        month,
        monthsCount: 6,
        team,
        group,
        owner: effectiveOwner === "全部教务" ? "" : effectiveOwner,
        channel,
        project,
      }),
    [allData, month, team, group, effectiveOwner, channel, project],
  );

  const drillPath = (opts: {
    poolStatus?: string;
    targetTeam?: string;
    targetGroup?: string;
    targetOwner?: string;
  }) => {
    const query = new URLSearchParams({
      mode: "renewal",
      renewalMonth: stats.month,
    });
    if (opts.poolStatus) query.set("poolStatus", opts.poolStatus);
    const t = opts.targetTeam ?? team;
    const g = opts.targetGroup ?? group;
    const o =
      opts.targetOwner ?? (effectiveOwner === "全部教务" ? "" : effectiveOwner);
    if (t) query.set("team", t);
    if (g) query.set("group", g);
    if (o) query.set("owner", o);
    if (channel && channel !== "全部渠道") query.set("channel", channel);
    if (project && project !== "全部项目") query.set("project", project);
    return `/students?${query.toString()}`;
  };

  const toggleTeam = (key: string) =>
    setExpandedTeams((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  const toggleGroup = (key: string) =>
    setExpandedGroups((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );

  const exportRows = useMemo(() => {
    if (orgView === "team") {
      return stats.byTeam.flatMap((t) => [
        [
          t.label,
          "队伍汇总",
          t.carryOverCount,
          t.newEnteredCount,
          t.pendingEndCount,
          t.renewedCount,
          t.notRenewedCount,
          t.exitedCount,
          t.renewalRate === null ? "—" : `${t.renewalRate}%`,
          t.renewedUnits,
          t.renewedAmount,
        ],
        ...t.groups.flatMap((g) => [
          [
            `  ${t.label} · ${g.label}`,
            "组别汇总",
            g.carryOverCount,
            g.newEnteredCount,
            g.pendingEndCount,
            g.renewedCount,
            g.notRenewedCount,
            g.exitedCount,
            g.renewalRate === null ? "—" : `${g.renewalRate}%`,
            g.renewedUnits,
            g.renewedAmount,
          ],
          ...g.owners.map((o) => [
            `    ${o.label}`,
            "教务明细",
            o.carryOverCount,
            o.newEnteredCount,
            o.pendingEndCount,
            o.renewedCount,
            o.notRenewedCount,
            o.exitedCount,
            o.renewalRate === null ? "—" : `${o.renewalRate}%`,
            o.renewedUnits,
            o.renewedAmount,
          ]),
        ]),
      ]);
    }
    const list = orgView === "group" ? stats.byGroup : stats.byOwner;
    return list.map((item) => [
      orgView === "owner" && item.team
        ? `${item.label}（${item.team} · ${item.group || "待分配"}）`
        : item.label,
      orgView === "group" ? "组别" : "教务",
      item.carryOverCount,
      item.newEnteredCount,
      item.pendingEndCount,
      item.renewedCount,
      item.notRenewedCount,
      item.exitedCount,
      item.renewalRate === null ? "—" : `${item.renewalRate}%`,
      item.renewedUnits,
      item.renewedAmount,
    ]);
  }, [orgView, stats]);

  const { summary } = stats;

  return (
    <div className="stack">
      <div className="row wrap between">
        <div className="row wrap">
          <Button
            size="sm"
            variant="ghost"
            aria-label="上月续费统计"
            onClick={() => setMonth((cur) => shiftRenewalMonth(cur, -1))}
          >
            <ChevronLeft size={14} />
          </Button>
          <div className="visit-month-picker">
            <DatePicker
              mode="month"
              placeholder="选择统计月份"
              value={month}
              onValueChange={(nextMonth) => {
                if (nextMonth && isValidRenewalMonth(nextMonth)) {
                  setMonth(nextMonth);
                }
              }}
            />
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-label="下月续费统计"
            onClick={() => setMonth((cur) => shiftRenewalMonth(cur, 1))}
          >
            <ChevronRight size={14} />
          </Button>
          <Select
            className="compact-select"
            aria-label="续费统计教务筛选"
            value={effectiveOwner}
            onValueChange={setOwner}
          >
            <option value="全部教务">全部教务</option>
            {ownerOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
        </div>
        <DataTransferButton
          direction="export"
          size="sm"
          disabled={!exportRows.length}
          onClick={() =>
            void downloadTable(
              `续费统计_${stats.month}`,
              [
                "组织/教务",
                "层级",
                "月初结转",
                "本月新入池",
                "月末待续费",
                "本月已续费",
                "本月不续费",
                "本月退池",
                "续费率",
                "续费课时",
                "续费金额(元)",
              ],
              exportRows,
            )
          }
        >
          导出续费统计
        </DataTransferButton>
      </div>

      <section className="grid-4" aria-label="续费核心指标">
        <StatCard
          variant="dashboard-featured"
          label={`${stats.month} 续费率`}
          value={
            summary.renewalRate === null ? (
              "—"
            ) : (
              <>
                {summary.renewalRate}
                <em>%</em>
              </>
            )
          }
          note={`本月已续费 ${summary.renewedCount} ÷ 应续费 ${summary.poolBase}`}
          onClick={() => onNavigate(drillPath({ poolStatus: "all" }))}
        />
        <StatCard
          variant="dashboard"
          label="本月已续费"
          value={
            <>
              {summary.renewedCount}
              <em> 单</em>
            </>
          }
          note={`续费 ${summary.renewedUnits} 课时 · ¥${summary.renewedAmount.toLocaleString("zh-CN")}`}
          onClick={() => onNavigate(drillPath({ poolStatus: "已续费" }))}
        />
        <StatCard
          variant="dashboard"
          label="月末待续费"
          value={
            <>
              {summary.pendingEndCount}
              <em> 单</em>
            </>
          }
          note={`月初结转 ${summary.carryOverCount} · 本月新入池 ${summary.newEnteredCount}`}
          onClick={() => onNavigate(drillPath({ poolStatus: "待续费" }))}
        />
        <StatCard
          variant="dashboard"
          label="本月不续费"
          value={
            <>
              {summary.notRenewedCount}
              <em> 单</em>
            </>
          }
          note={`不计入续费率分母 · 本月退池 ${summary.exitedCount} 单`}
          onClick={() => onNavigate(drillPath({ poolStatus: "不续费" }))}
        />
      </section>

      <Panel
        title="按月续费趋势"
        action={<small>近 6 个月 · 应续费与已续费对比</small>}
      >
        <div className="dashboard-chart">
          <ResponsiveContainer>
            <ComposedChart
              data={stats.monthlyTrend}
              margin={{ top: 12, left: 12, right: 16, bottom: 8 }}
            >
              <CartesianGrid
                vertical={false}
                stroke={tokens.gray[200]}
                strokeDasharray="4 4"
              />
              <XAxis
                dataKey="label"
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11 }}
                tickMargin={10}
              />
              <YAxis
                yAxisId="count"
                allowDecimals={false}
                width={42}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11 }}
              />
              <YAxis
                yAxisId="rate"
                orientation="right"
                domain={[0, 100]}
                width={44}
                tickFormatter={(v) => `${v}%`}
                tickLine={false}
                axisLine={false}
                tick={{ fontSize: 11 }}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 10,
                  border: `1px solid ${tokens.gray[200]}`,
                }}
              />
              <Bar
                yAxisId="count"
                isAnimationActive={false}
                dataKey="poolBase"
                name="应续费"
                fill={tokens.gray[200]}
                radius={[4, 4, 0, 0]}
                barSize={20}
              />
              <Bar
                yAxisId="count"
                isAnimationActive={false}
                dataKey="renewedCount"
                name="已续费"
                fill={tokens.brand[500]}
                radius={[4, 4, 0, 0]}
                barSize={20}
              />
              <Line
                yAxisId="rate"
                isAnimationActive={false}
                type="monotone"
                dataKey="renewalRate"
                name="续费率(%)"
                stroke={tokens.chart[1]}
                strokeWidth={2}
                dot={{ r: 3 }}
                connectNulls={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
        <div className="dashboard-data-note">
          <DataExplanation title="按月续费统计口径">
            <p>
              本月已续费 = 续费日期落在本月内的续费单数（含余额超过 {allData.rules.lowBalance} 课时前的提前续费）。
            </p>
            <p>
              月末待续费 = 截至本月底仍在待续费池中的单数（含上月结转与本月新入池，不含本月已续费、本月不续费或已停课/结课/退费退池）。
            </p>
            <p>
              续费率 = 本月已续费 ÷（本月已续费 + 月末待续费）；已标记「不续费」与停课/结课/退费「已退池」均不计入分母；共享同一订单的多名学员仅计 1 单。
            </p>
          </DataExplanation>
        </div>
      </Panel>

      <Panel
        title="组织续费统计"
        action={
          <Tabs
            variant="chips"
            value={orgView}
            onChange={(v) => setOrgView(v as OrgViewMode)}
            items={[
              { value: "team", label: "按队伍" },
              { value: "group", label: "按组别" },
              { value: "owner", label: "按教务" },
            ]}
          />
        }
      >
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{orgView === "team" ? "队伍 / 组别 / 教务" : orgView === "group" ? "队伍 · 组别" : "负责教务"}</th>
                <th>月初结转</th>
                <th>本月新入池</th>
                <th>月末待续费</th>
                <th>本月已续费</th>
                <th>本月不续费</th>
                <th>本月退池</th>
                <th>续费率</th>
                <th>续费课时</th>
                <th>续费金额（元）</th>
              </tr>
            </thead>
            <tbody>
              {orgView === "team" ? (
                stats.byTeam.map((t) => {
                  const teamOpen = expandedTeams.includes(t.key);
                  return (
                    <Fragment key={t.key}>
                      <tr className="group-row" onClick={() => toggleTeam(t.key)}>
                        <td>
                          <button type="button" className="text-link">
                            {teamOpen ? "▾" : "▸"} {t.label}
                          </button>
                        </td>
                        <td>{t.carryOverCount}</td>
                        <td>{t.newEnteredCount}</td>
                        <td>
                          <button
                            type="button"
                            className="text-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate(drillPath({ poolStatus: "待续费", targetTeam: t.team }));
                            }}
                          >
                            {t.pendingEndCount} <ArrowUpRight size={12} />
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="text-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate(drillPath({ poolStatus: "已续费", targetTeam: t.team }));
                            }}
                          >
                            {t.renewedCount} <ArrowUpRight size={12} />
                          </button>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="text-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate(drillPath({ poolStatus: "不续费", targetTeam: t.team }));
                            }}
                          >
                            {t.notRenewedCount} <ArrowUpRight size={12} />
                          </button>
                        </td>
                        <td>{t.exitedCount}</td>
                        <td>{t.renewalRate === null ? "—" : `${t.renewalRate}%`}</td>
                        <td>{t.renewedUnits}</td>
                        <td>¥{t.renewedAmount.toLocaleString("zh-CN")}</td>
                      </tr>
                      {teamOpen &&
                        t.groups.map((g) => {
                          const groupOpen = expandedGroups.includes(g.key);
                          return (
                            <Fragment key={g.key}>
                              <tr onClick={() => toggleGroup(g.key)}>
                                <td>
                                  <button type="button" className="text-link renewal-tree-indent-1">
                                    {groupOpen ? "▾" : "▸"} {g.label}
                                  </button>
                                </td>
                                <td>{g.carryOverCount}</td>
                                <td>{g.newEnteredCount}</td>
                                <td>
                                  <button
                                    type="button"
                                    className="text-link"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigate(
                                        drillPath({
                                          poolStatus: "待续费",
                                          targetTeam: g.team,
                                          targetGroup: g.group,
                                        }),
                                      );
                                    }}
                                  >
                                    {g.pendingEndCount}
                                  </button>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="text-link"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigate(
                                        drillPath({
                                          poolStatus: "已续费",
                                          targetTeam: g.team,
                                          targetGroup: g.group,
                                        }),
                                      );
                                    }}
                                  >
                                    {g.renewedCount}
                                  </button>
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="text-link"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onNavigate(
                                        drillPath({
                                          poolStatus: "不续费",
                                          targetTeam: g.team,
                                          targetGroup: g.group,
                                        }),
                                      );
                                    }}
                                  >
                                    {g.notRenewedCount}
                                  </button>
                                </td>
                                <td>{g.exitedCount}</td>
                                <td>{g.renewalRate === null ? "—" : `${g.renewalRate}%`}</td>
                                <td>{g.renewedUnits}</td>
                                <td>¥{g.renewedAmount.toLocaleString("zh-CN")}</td>
                              </tr>
                              {groupOpen &&
                                g.owners.map((o) => (
                                  <tr key={o.key}>
                                    <td>
                                      <span className="renewal-tree-indent-2">{o.label}</span>
                                    </td>
                                    <td>{o.carryOverCount}</td>
                                    <td>{o.newEnteredCount}</td>
                                    <td>
                                      <button
                                        type="button"
                                        className="text-link"
                                        onClick={() =>
                                          onNavigate(
                                            drillPath({
                                              poolStatus: "待续费",
                                              targetTeam: o.team,
                                              targetGroup: o.group,
                                              targetOwner: o.owner,
                                            }),
                                          )
                                        }
                                      >
                                        {o.pendingEndCount}
                                      </button>
                                    </td>
                                    <td>
                                      <button
                                        type="button"
                                        className="text-link"
                                        onClick={() =>
                                          onNavigate(
                                            drillPath({
                                              poolStatus: "已续费",
                                              targetTeam: o.team,
                                              targetGroup: o.group,
                                              targetOwner: o.owner,
                                            }),
                                          )
                                        }
                                      >
                                        {o.renewedCount}
                                      </button>
                                    </td>
                                    <td>
                                      <button
                                        type="button"
                                        className="text-link"
                                        onClick={() =>
                                          onNavigate(
                                            drillPath({
                                              poolStatus: "不续费",
                                              targetTeam: o.team,
                                              targetGroup: o.group,
                                              targetOwner: o.owner,
                                            }),
                                          )
                                        }
                                      >
                                        {o.notRenewedCount}
                                      </button>
                                    </td>
                                    <td>{o.exitedCount}</td>
                                    <td>{o.renewalRate === null ? "—" : `${o.renewalRate}%`}</td>
                                    <td>{o.renewedUnits}</td>
                                    <td>¥{o.renewedAmount.toLocaleString("zh-CN")}</td>
                                  </tr>
                                ))}
                            </Fragment>
                          );
                        })}
                    </Fragment>
                  );
                })
              ) : (
                (orgView === "group" ? stats.byGroup : stats.byOwner).map((item) => (
                  <tr key={item.key}>
                    <td>
                      <strong>{item.label}</strong>
                      {orgView === "owner" && item.team && (
                        <small className="muted" style={{ display: "block" }}>
                          {item.team} · {item.group || "待分配"}
                        </small>
                      )}
                    </td>
                    <td>{item.carryOverCount}</td>
                    <td>{item.newEnteredCount}</td>
                    <td>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() =>
                          onNavigate(
                            drillPath({
                              poolStatus: "待续费",
                              targetTeam: item.team,
                              targetGroup: item.group,
                              targetOwner: item.owner,
                            }),
                          )
                        }
                      >
                        {item.pendingEndCount} <ArrowUpRight size={12} />
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() =>
                          onNavigate(
                            drillPath({
                              poolStatus: "已续费",
                              targetTeam: item.team,
                              targetGroup: item.group,
                              targetOwner: item.owner,
                            }),
                          )
                        }
                      >
                        {item.renewedCount} <ArrowUpRight size={12} />
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="text-link"
                        onClick={() =>
                          onNavigate(
                            drillPath({
                              poolStatus: "不续费",
                              targetTeam: item.team,
                              targetGroup: item.group,
                              targetOwner: item.owner,
                            }),
                          )
                        }
                      >
                        {item.notRenewedCount} <ArrowUpRight size={12} />
                      </button>
                    </td>
                    <td>{item.exitedCount}</td>
                    <td>{item.renewalRate === null ? "—" : `${item.renewalRate}%`}</td>
                    <td>{item.renewedUnits}</td>
                    <td>¥{item.renewedAmount.toLocaleString("zh-CN")}</td>
                  </tr>
                ))
              )}
              {(orgView === "team" ? stats.byTeam : orgView === "group" ? stats.byGroup : stats.byOwner).length > 0 && (
                <tr className="group-row">
                  <td>合计</td>
                  <td>{summary.carryOverCount}</td>
                  <td>{summary.newEnteredCount}</td>
                  <td>{summary.pendingEndCount}</td>
                  <td>{summary.renewedCount}</td>
                  <td>{summary.notRenewedCount}</td>
                  <td>{summary.exitedCount}</td>
                  <td>{summary.renewalRate === null ? "—" : `${summary.renewalRate}%`}</td>
                  <td>{summary.renewedUnits}</td>
                  <td>¥{summary.renewedAmount.toLocaleString("zh-CN")}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {(orgView === "team" ? stats.byTeam : orgView === "group" ? stats.byGroup : stats.byOwner).length === 0 && (
          <p className="dashboard-empty">当前筛选范围内暂无 {stats.month} 续费池数据</p>
        )}
      </Panel>
    </div>
  );
}
