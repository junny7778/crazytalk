import { creditTypeLabel } from "../lib/creditLabels";
import { Link } from "react-router-dom";
import { useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import {
  getScheduleCredits,
  getStateIndexes,
  getStudentCancelEntitlement,
  getStudentSummary,
  type Student,
} from "@crazytalk/shared";
import { Badge, Button, EmptyState, Field, Modal, Panel, useToast } from "@crazytalk/ui";
import type { StudentAction } from "./StudentActions";
import type { StudentRecordTarget } from "../lib/studentActivity";
import MarkNotRenewingModal from "./MarkNotRenewingModal";
import { RecordFields } from "./StudentRecordDrawer";

export default function StudentCredits({
  student,
  onAction,
  onRenew,
  onOpen,
}: {
  student: Student;
  onAction: (action: StudentAction) => void;
  onRenew?: () => void;
  onOpen: (target: StudentRecordTarget) => void;
}) {
  const { data, can, act } = useDemo();
  const indexes = getStateIndexes(data);
  const [visibleCredits, setVisibleCredits] = useState(25);
  const toast = useToast();
  const summary = getStudentSummary(data, student.id);
  const cancelEntitlement = getStudentCancelEntitlement(data, student.id);
  const [deductOpen, setDeductOpen] = useState(false);
  const [deductUnits, setDeductUnits] = useState("");
  const [deductReason, setDeductReason] = useState("");
  const [deductError, setDeductError] = useState("");
  const [notRenewingRenewalId, setNotRenewingRenewalId] = useState<string | null>(null);
  const [restoringRenewalId, setRestoringRenewalId] = useState<string | null>(null);
  const memberOrders = (data.orders ?? []).filter(order => order.studentIds.includes(student.id));
  const deduction = deductOpen ? getScheduleCredits(data, student.id, 0, 1) : undefined;
  const available = deduction?.available ?? 0;
  const deductionBalance = deduction?.balance ?? student.balance;
  const amount = Number(deductUnits);
  const canDeduct = memberOrders.length === 1 && student.status !== "退费" && !deduction?.error && Number.isFinite(amount) && amount > 0 && amount <= available && Boolean(deductReason.trim());
  const afterDeduction = Math.round((deductionBalance - amount) * 1e8) / 1e8;
  async function saveDeduction() {
    try {
      const result = await act({ type: "credit.deduct", studentId: student.id, units: amount, reason: deductReason });
      toast(result.message);
      setDeductOpen(false);
    } catch (cause) {
      setDeductError(cause instanceof Error ? cause.message : "扣减失败，请检查填写内容");
    }
  }
  const credits = data.credits
    .filter((item) => item.studentId === student.id || !!item.orderId && data.orders?.some(o=>o.id===item.orderId && o.studentIds.includes(student.id)))
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        (b.recordedAt || "").localeCompare(a.recordedAt || ""),
    );
  const renewal = credits.find((item) => item.type === "续费");
  const renewalRecords = (data.renewals ?? [])
    .filter((r) => r.studentId === student.id || r.studentIds.includes(student.id))
    .sort((a, b) => b.cycleNo - a.cycleNo || b.enteredDate.localeCompare(a.enteredDate));
  const activePendingRenewal = renewalRecords.find((r) => r.status === "待续费");
  return (
    <div className="stack">
      <Panel title="课时余额" action={can("credit.add") && <Button variant="primary" size="sm" onClick={() => onAction("credit")}>加课时</Button>}>
        {memberOrders.length ? <div className="table-wrap"><table>
          <thead><tr><th>剩余课时</th><th>使用学员</th></tr></thead>
          <tbody>{memberOrders.map(order => <tr key={order.id}>
            <td>{order.balance} 课时</td>
            <td>{(order.memberCount ?? order.studentIds.length) > 1 && <span>共享课时 · {order.memberCount ?? order.studentIds.length} 人共用　</span>}
              {order.studentIds.map((id, index) => <span key={id}>{index > 0 && "、"}<Link to={`/students/${id}`}>{indexes.studentsById.get(id)?.name ?? id}</Link></span>)}
            </td></tr>)}</tbody>
        </table></div> : <p>{student.balance} 课时</p>}
      </Panel>
      <Modal open={deductOpen} onClose={() => setDeductOpen(false)} title={`给 ${student.name} 扣减课时`}
        footer={<><Button onClick={() => setDeductOpen(false)}>取消</Button><Button variant="danger-solid" disabled={!canDeduct} onClick={saveDeduction}>确认扣减</Button></>}>
        <div className="stack">
          <p className="muted">用于多加纠正、历史余额调整。正常上课请通过课程确认扣课，避免重复扣减。</p>
          {student.status === "退费" && <p role="alert">退费学员的课包已冻结，请先办理复课。</p>}
          {memberOrders.length > 1 && <p>请先在「加课时 → 共享已有课时」核对并合并历史余额。</p>}
          {memberOrders.length === 1 && (memberOrders[0].memberCount ?? memberOrders[0].studentIds.length) > 1 &&
            <p>共享余额 · {memberOrders[0].studentIds.map(id => indexes.studentsById.get(id)?.name).join("、")}</p>}
          <Field label="扣减课时" required>
            <input aria-label="扣减课时" type="number" min="0" max={available} step="any" value={deductUnits} onChange={(e) => setDeductUnits(e.target.value)} />
          </Field>
          <Field label="扣减原因" required>
            <textarea aria-label="扣减原因" value={deductReason} onChange={(e) => setDeductReason(e.target.value)} placeholder="说明需要纠正的记录及原因" />
          </Field>
          {deduction?.error ? <p role="alert">{deduction.error}</p> : <>
            <p>已预约占用 {deduction?.reserved} 课时，可排课余额 {available} 课时</p>
            <div className="inset">当前剩余 {deductionBalance} 课时{amount > 0 && amount <= available && ` → 扣减后 ${afterDeduction} 课时`}</div>
            {deductUnits && (!Number.isFinite(amount) || amount <= 0 || amount > available) && <p role="alert">请输入大于 0 且不超过可排课余额的扣减量。</p>}
          </>}
          {deductError && <p role="alert">{deductError}</p>}
        </div>
      </Modal>
      <Panel title="课时与续课信息">
        <RecordFields
          values={[
            ["购课总课时", summary.totalUnits ?? "待核实"],
            ...(summary.totalUnits === null &&
            summary.historicalTotalUnits !== null
              ? [
                  ["历史总课时", summary.historicalTotalUnits] satisfies [
                    string,
                    number,
                  ],
                  [
                    "已登记购课",
                    `${summary.systemPurchaseUnits} 课时`,
                  ] satisfies [string, string],
                ]
              : []),
            [
              "剩余课时",
              `${student.balance} 课时`,
            ],
            ["买单日期", summary.purchaseDate],
            ["是否续课", summary.renewalStatus],
            [
              "免扣权益（3h内取消/缺席共用）",
              `剩余 ${cancelEntitlement.remaining} / ${cancelEntitlement.granted} 次（${
                cancelEntitlement.overrideCount > 0
                  ? `累计已免扣 ${cancelEntitlement.used + cancelEntitlement.overrideCount} 次，含组长特批 ${cancelEntitlement.overrideCount} 次`
                  : `已免扣 ${cancelEntitlement.used} 次`
              }）`,
            ],
          ]}
        />
      </Panel>
      <Panel
        title="课时与充值明细"
        action={
          can("credit.add") && (
            <div className="row">
              <Button variant="primary" size="sm" onClick={() => { setDeductUnits(""); setDeductReason(""); setDeductError(""); setDeductOpen(true); }}>扣减课时</Button>
            </div>
          )
        }
      >
        {credits.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>业务日期</th>
                  <th>事项</th>
                  <th>学员</th>
                  <th>课时变动</th>
                  <th>变动后余额</th>
                  <th>登记金额</th>
                  <th>说明</th>
                  <th>经办人</th>
                </tr>
              </thead>
              <tbody>
                {credits.slice(0, visibleCredits).map((item) => (
                  <tr key={item.id}>
                    <td>{item.date}</td>
                    <td>
                      <button
                        className="text-link"
                        onClick={() => onOpen({ kind: "credit", id: item.id })}
                      >
                        {creditTypeLabel(item.type)}
                      </button>
                    </td>
                    <td>
                      {indexes.studentsById.get(item.studentId)?.name ?? item.studentId}
                    </td>
                    <td>
                      {item.units > 0 ? "+" : ""}
                      {item.units}
                    </td>
                    <td>{item.balance}</td>
                    <td>{item.amount ?? "未登记"}</td>
                    <td>{item.note || "未填写"}</td>
                    <td>{item.operator || "未记录"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {credits.length > visibleCredits && (
              <div className="row center" style={{ marginTop: 12 }}>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setVisibleCredits((n) => n + 25)}
                >
                  显示更多明细（剩余 {credits.length - visibleCredits} 条）
                </Button>
              </div>
            )}
          </div>
        ) : (
          <EmptyState
            title="暂无课时记录"
            description="登记购课、补偿或确认课程结果后，可以在这里查看明细。"
          />
        )}
      </Panel>
      <Panel
        title="续费跟进"
        action={
          <div className="row wrap">
            {activePendingRenewal && can("student.edit") && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setNotRenewingRenewalId(activePendingRenewal.id)}
              >
                标记不续费
              </Button>
            )}
            {can("credit.add") && (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => (onRenew ? onRenew() : onAction("credit"))}
              >
                登记续费
              </Button>
            )}
          </div>
        }
      >
        <div className="stack">
          {activePendingRenewal && (
            <div className="inset row between wrap">
              <span>
                当前处于<strong>待续费池</strong>（{activePendingRenewal.enteredDate} 入池，入池时{" "}
                {activePendingRenewal.enteredBalance} 课时）
              </span>
              <Badge tone="warning">待续费</Badge>
            </div>
          )}
          {renewalRecords.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>轮次</th>
                    <th>入池日期</th>
                    <th>续费状态</th>
                    <th>续费日期</th>
                    <th>续费课时</th>
                    <th>登记金额</th>
                    <th>负责教务</th>
                    {can("student.edit") && <th>操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {renewalRecords.map((item) => (
                    <tr key={item.id}>
                      <td>第 {item.cycleNo} 轮</td>
                      <td>{item.enteredDate}</td>
                      <td>
                        <Badge
                          tone={
                            item.status === "待续费"
                              ? "warning"
                              : item.status === "已续费"
                                ? "success"
                                : item.status === "不续费"
                                  ? "danger"
                                  : "neutral"
                          }
                        >
                          {item.status}
                        </Badge>
                      </td>
                      <td>
                        {item.status === "已续费" && item.renewedDate ? (
                          item.renewedDate
                        ) : item.status === "不续费" ? (
                          <>
                            {item.notRenewedDate || "—"}
                            {item.notRenewedReason && (
                              <small className="muted" style={{ display: "block" }}>
                                原因：{item.notRenewedReason}
                              </small>
                            )}
                          </>
                        ) : item.status === "已退池" && item.exitedDate ? (
                          `${item.exitedDate}（${item.exitReason || "退池"}）`
                        ) : (
                          "—"
                        )}
                      </td>
                      <td>
                        {item.status === "已续费" && item.renewedUnits !== undefined
                          ? `+${item.renewedUnits} 课时`
                          : "—"}
                      </td>
                      <td>
                        {item.status === "已续费" && item.renewedAmount !== undefined
                          ? `¥${item.renewedAmount}`
                          : "—"}
                      </td>
                      <td>{item.owner || "未分配"}</td>
                      {can("student.edit") && (
                        <td>
                          {item.status === "待续费" ? (
                            <button
                              type="button"
                              className="text-link"
                              onClick={() => setNotRenewingRenewalId(item.id)}
                            >
                              标记不续费
                            </button>
                          ) : item.status === "不续费" ? (
                            <button
                              type="button"
                              className="text-link"
                              disabled={restoringRenewalId === item.id}
                              onClick={async () => {
                                if (restoringRenewalId) return;
                                setRestoringRenewalId(item.id);
                                try {
                                  const res = await act({
                                    type: "renewal.restorePending",
                                    renewalId: item.id,
                                    studentId: student.id,
                                  });
                                  toast(res.message);
                                } catch (cause) {
                                  toast(
                                    cause instanceof Error ? cause.message : "恢复失败，请重试",
                                    { tone: "error" },
                                  );
                                } finally {
                                  setRestoringRenewalId(null);
                                }
                              }}
                            >
                              {restoringRenewalId === item.id ? "恢复中…" : "恢复待续费"}
                            </button>
                          ) : (
                            "—"
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : renewal ? (
            <p>
              最近一次续费：{renewal.date}，新增 {renewal.units} 课时
              {renewal.amount === undefined ? "" : `，登记金额 ${renewal.amount}`}
              。
            </p>
          ) : (
            <EmptyState
              title="暂无续费记录"
              description="登记续费或进入待续费池后，可在这里查看历次续费状态与日期。"
            />
          )}
        </div>
        <MarkNotRenewingModal
          open={Boolean(notRenewingRenewalId)}
          studentName={student.name}
          renewalId={notRenewingRenewalId}
          studentId={student.id}
          onClose={() => setNotRenewingRenewalId(null)}
        />
      </Panel>
    </div>
  );
}
