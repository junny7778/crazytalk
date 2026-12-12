import { useEffect, useState } from "react";
import { CheckCircle2, Clock3, ShieldAlert } from "lucide-react";
import {
  cancellationCharge,
  getStudentCancelEntitlement,
  operationsNow,
  scheduleUnits,
  teacherName as resolveTeacherName,
  type Lesson,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Badge, Button, Field, Modal, Select } from "@crazytalk/ui";
import { useBusinessAction } from "../pages/operations/common";
import "./student-courses.css";

function cancelKindsFor(responsibility: "学员" | "老师" | "平台"): string[] {
  if (responsibility === "学员") {
    return ["学员请假", "换老师", "换时间", "停课"];
  }
  if (responsibility === "老师") {
    return ["老师取消", "老师缺席", "教材错误或重复"];
  }
  return ["误操作", "其他"];
}

function formatEntitlementUsage(
  entitlement: ReturnType<typeof getStudentCancelEntitlement>,
) {
  const totalWaived = entitlement.used + entitlement.overrideCount;
  return entitlement.overrideCount > 0
    ? `累计已免扣 ${totalWaived} 次，含组长特批 ${entitlement.overrideCount} 次`
    : `累计已免扣 ${totalWaived} 次`;
}

export function VerifyExternalCancelModal({
  lesson,
  onClose,
  onVerified,
}: {
  lesson: Lesson | null;
  onClose: () => void;
  onVerified?: () => void;
}) {
  const { data, can, preview } = useDemo();
  const run = useBusinessAction();

  const [responsibility, setResponsibility] = useState<"学员" | "老师" | "平台">(
    "学员",
  );
  const [cancelKind, setCancelKind] = useState("学员请假");
  const [waiverMode, setWaiverMode] = useState<
    "none" | "entitlement" | "leader_override"
  >("none");
  const [cancelledAt, setCancelledAt] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!lesson) return;
    setResponsibility("学员");
    setCancelKind("学员请假");
    setWaiverMode("none");
    setCancelledAt("");
    setReason("");
    setError("");
  }, [lesson]);

  const student = lesson
    ? data.students.find((item) => item.id === lesson.studentId)
    : undefined;
  const canExtraWaive = can("lesson.waive_extra");
  const entitlement = lesson
    ? getStudentCancelEntitlement(data, lesson.studentId)
    : null;

  const cancelAtIso = cancelledAt
    ? cancelledAt.length === 16
      ? `${cancelledAt}:00+08:00`
      : cancelledAt
    : new Date(operationsNow()).toISOString();

  const cancelLeadMinutes = lesson
    ? (Date.parse(`${lesson.date}T${lesson.time}:00+08:00`) -
        Date.parse(cancelAtIso)) /
      60_000
    : Number.NaN;

  const isStudentLeaveWithin3h =
    responsibility === "学员" &&
    cancelKind === "学员请假" &&
    Number.isFinite(cancelLeadMinutes) &&
    cancelLeadMinutes < 180;

  const effectiveWaiverMode: "none" | "entitlement" | "leader_override" =
    !isStudentLeaveWithin3h || !entitlement
      ? "none"
      : waiverMode === "entitlement" && entitlement.remaining > 0
        ? "entitlement"
        : waiverMode === "leader_override" &&
            entitlement.remaining === 0 &&
            canExtraWaive
          ? "leader_override"
          : "none";

  const plannedCancelUnits = lesson
    ? (lesson.plannedUnits ?? scheduleUnits(lesson.duration) ?? 1)
    : 1;

  const expectedCharge = lesson
    ? (cancellationCharge(
        lesson,
        responsibility,
        cancelKind,
        effectiveWaiverMode !== "none",
        cancelAtIso,
      ) ?? 0)
    : 0;

  async function submit() {
    if (!lesson || submitting) return;
    if (!reason.trim()) {
      setError("请填写核实说明");
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const cancelledIso = cancelledAt
        ? cancelledAt.length === 16
          ? `${cancelledAt}:00+08:00`
          : cancelledAt
        : undefined;
      const ok = await run({
        type: "lesson.verifyCancel",
        id: lesson.id,
        responsibility,
        kind: cancelKind,
        reason: reason.trim(),
        waived: effectiveWaiverMode !== "none",
        waiverMode: effectiveWaiverMode,
        ...(cancelledIso ? { cancelledAt: cancelledIso } : {}),
      });
      if (ok) {
        onClose();
        onVerified?.();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={Boolean(lesson)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="核实外部取消"
      width={560}
      footer={
        <div className="sc-cancel-footer">
          <div className="sc-cancel-charge-summary">
            {effectiveWaiverMode === "entitlement" && (
              <Badge tone="info">使用免扣权益</Badge>
            )}
            {effectiveWaiverMode === "leader_override" && (
              <Badge tone="info">组长特批免扣</Badge>
            )}
            <small>预计扣除 {expectedCharge} 课时</small>
          </div>
          <div className="sc-cancel-footer-actions">
            <Button disabled={submitting} onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submitting}
              disabled={preview || !reason.trim()}
              onClick={submit}
            >
              确认核实
            </Button>
          </div>
        </div>
      }
    >
      {lesson && (
        <div className="stack">
          <dl className="detail-pairs">
            <dt>学员</dt>
            <dd>{student?.name || lesson.studentId}</dd>
            <dt>老师</dt>
            <dd>{resolveTeacherName(data, lesson.teacherId)}</dd>
            <dt>原上课时间</dt>
            <dd>
              {lesson.date} {lesson.time}（{lesson.duration} 分钟）
            </dd>
            {lesson.note && (
              <>
                <dt>同步记录</dt>
                <dd>{lesson.note}</dd>
              </>
            )}
          </dl>

          <div className="sc-cancel-grid-2">
            <Field label="取消原因方" required>
              <Select
                aria-label="取消原因方"
                value={responsibility}
                onValueChange={(value) => {
                  if (
                    value === "学员" ||
                    value === "老师" ||
                    value === "平台"
                  ) {
                    setResponsibility(value);
                    setCancelKind(cancelKindsFor(value)[0]);
                    setWaiverMode("none");
                  }
                }}
              >
                <option value="学员">学员</option>
                <option value="老师">老师</option>
                <option value="平台">平台</option>
              </Select>
            </Field>
            <Field label="取消类型" required>
              <Select
                aria-label="取消类型"
                value={cancelKind}
                onValueChange={(value) => {
                  setCancelKind(value);
                  if (value !== "学员请假") setWaiverMode("none");
                }}
              >
                {cancelKindsFor(responsibility).map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </Select>
            </Field>
          </div>

          {responsibility === "学员" &&
            cancelKind === "学员请假" &&
            entitlement && (
              <div
                className={`sc-entitlement-card ${
                  !isStudentLeaveWithin3h
                    ? "is-free"
                    : entitlement.remaining > 0
                      ? "is-within"
                      : "is-exhausted"
                }`}
              >
                {!isStudentLeaveWithin3h ? (
                  <>
                    <div className="sc-entitlement-head">
                      <CheckCircle2 size={16} />
                      <strong>提前 3 小时以上取消 · 不扣学员课时</strong>
                    </div>
                    <p className="sc-entitlement-desc">
                      不消耗免扣课时权益，当前剩余 {entitlement.remaining} /{" "}
                      {entitlement.granted} 次（
                      {formatEntitlementUsage(entitlement)}）。
                    </p>
                  </>
                ) : entitlement.remaining > 0 ? (
                  <>
                    <div className="sc-entitlement-head">
                      <Clock3 size={16} />
                      <strong>
                        课前 3 小时内取消 · 默认扣除 {plannedCancelUnits} 课时
                      </strong>
                    </div>
                    <p className="sc-entitlement-desc">
                      免扣课时权益剩余 {entitlement.remaining} /{" "}
                      {entitlement.granted} 次（
                      {formatEntitlementUsage(entitlement)}）
                      {entitlement.shared ? "，共享订单共用" : ""}。
                    </p>
                    <label className="sc-waiver-check">
                      <input
                        type="checkbox"
                        checked={effectiveWaiverMode === "entitlement"}
                        onChange={(event) =>
                          setWaiverMode(
                            event.target.checked ? "entitlement" : "none",
                          )
                        }
                      />
                      <span>
                        使用 1 次免扣课时权益（本节不扣课时，使用后剩余{" "}
                        {Math.max(0, entitlement.remaining - 1)} 次）
                      </span>
                    </label>
                  </>
                ) : (
                  <>
                    <div className="sc-entitlement-head">
                      <ShieldAlert size={16} />
                      <strong>
                        {entitlement.granted > 0
                          ? "课前 3 小时内取消 · 免扣课时权益已用完"
                          : "课前 3 小时内取消 · 暂无免扣课时权益"}
                      </strong>
                    </div>
                    <p className="sc-entitlement-desc">
                      {canExtraWaive
                        ? `默认扣除 ${plannedCancelUnits} 课时`
                        : `将扣除 ${plannedCancelUnits} 课时`}
                      ，当前剩余 0 / {entitlement.granted} 次（
                      {formatEntitlementUsage(entitlement)}）
                      {entitlement.shared ? "，共享订单共用" : ""}。
                    </p>
                    {canExtraWaive ? (
                      <label className="sc-waiver-check">
                        <input
                          type="checkbox"
                          checked={effectiveWaiverMode === "leader_override"}
                          onChange={(event) =>
                            setWaiverMode(
                              event.target.checked
                                ? "leader_override"
                                : "none",
                            )
                          }
                        />
                        <span>
                          教务组长特批免扣课时（本节不扣课时，请在核实说明中写明依据）
                        </span>
                      </label>
                    ) : (
                      <p className="sc-entitlement-note">
                        如需特批免扣，请联系教务组长或管理员操作。
                      </p>
                    )}
                  </>
                )}
              </div>
            )}

          <Field
            label="实际取消时间（北京时间，选填）"
            hint="补录或核对课前 3 小时时间差时填写，留空按当前核实时间计算。"
          >
            <input
              aria-label="实际取消时间"
              type="datetime-local"
              value={cancelledAt}
              onChange={(event) => setCancelledAt(event.target.value)}
            />
          </Field>

          <Field label="核实说明" required>
            <textarea
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="例如：与家长及老师核对确认为学员临时有事外部取消，按规则结算课时"
            />
          </Field>

          {error && (
            <p role="alert" className="danger">
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
