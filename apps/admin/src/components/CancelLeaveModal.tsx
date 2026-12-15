import { useEffect, useMemo, useState } from "react";
import {
  formatBeijingHalfHour,
  getLeaveCancelBounds,
  halfMonthPeriodsInRange,
  operationsNow,
  validateLeaveCancelAt,
  type Leave,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Button, DatePicker, Field, Modal, TimePicker } from "@crazytalk/ui";
import { useBusinessAction } from "../pages/operations/common";

function formatClock(value: string) {
  return value.includes("T") ? value.replace("T", " ").slice(0, 16) : value;
}

export function CancelLeaveModal({
  leave,
  teacherName,
  onClose,
}: {
  leave: Leave | null;
  teacherName?: string;
  onClose: () => void;
}) {
  const { data, preview } = useDemo();
  const run = useBusinessAction();
  const [cancelDate, setCancelDate] = useState("");
  const [cancelTime, setCancelTime] = useState("00:00");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const nowMs = operationsNow();
  const bounds = useMemo(
    () => (leave ? getLeaveCancelBounds(leave, nowMs) : null),
    [leave, nowMs],
  );

  useEffect(() => {
    if (!leave || !bounds?.canCancel) return;
    const def = bounds.defaultCancelAt;
    setCancelDate(def.slice(0, 10));
    setCancelTime(def.slice(11, 16));
    setReason("");
    // Only reset modal inputs when switching which leave is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leave?.id]);

  const cancelAt = cancelDate && cancelTime ? `${cancelDate}T${cancelTime}` : "";
  const validation = useMemo(() => {
    if (!leave) return null;
    return validateLeaveCancelAt(leave, cancelAt, nowMs);
  }, [leave, cancelAt, nowMs]);

  const payrollLocked = useMemo(() => {
    if (!leave || !validation?.ok) return false;
    const lockStart =
      validation.kind === "full"
        ? leave.start.slice(0, 10)
        : validation.normalizedCancelAt.slice(0, 10);
    const lockEnd = leave.end.slice(0, 10);
    const periods = halfMonthPeriodsInRange(lockStart, lockEnd);
    return (data.halfMonthPayroll ?? []).some(
      (item) =>
        item.teacherId === leave.teacherId &&
        periods.includes(item.period) &&
        item.status !== "待确认",
    );
  }, [data.halfMonthPayroll, leave, validation]);

  const isLessonsMode = (leave?.mode ?? "time_range") === "lessons";
  const minDate = bounds?.canCancel
    ? formatBeijingHalfHour(bounds.minMs).slice(0, 10)
    : undefined;
  const maxDate = bounds?.canCancel
    ? formatBeijingHalfHour(bounds.endMs - 1).slice(0, 10)
    : undefined;

  const canSubmit =
    Boolean(leave) &&
    !preview &&
    !submitting &&
    Boolean(validation?.ok) &&
    !payrollLocked &&
    Boolean(reason.trim());

  async function submit() {
    if (!leave || !validation?.ok || !canSubmit) return;
    setSubmitting(true);
    try {
      const ok = await run({
        type: "leave.cancel",
        id: leave.id,
        cancelAt: validation.normalizedCancelAt,
        reason: reason.trim(),
      });
      if (ok) onClose();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open={Boolean(leave)}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={
        teacherName ? `取消请假 · ${teacherName}` : "取消请假"
      }
      width={520}
      footer={
        <>
          <Button disabled={submitting} onClick={onClose}>
            暂不取消
          </Button>
          <Button
            variant="danger-solid"
            loading={submitting}
            disabled={!canSubmit}
            onClick={submit}
          >
            确认取消请假
          </Button>
        </>
      }
    >
      {leave && (
        <div className="stack">
          <div className="inset">
            <dl className="detail-pairs">
              <dt>请假类型</dt>
              <dd>
                {isLessonsMode
                  ? `取消指定课节（${leave.lessonIds?.length ?? leave.affectedLessonIds?.length ?? 0} 节）`
                  : "按时间段请假"}
              </dd>
              <dt>当前请假时段</dt>
              <dd>
                {formatClock(leave.start)} 至 {formatClock(leave.end)}
              </dd>
              {leave.originalEnd && (
                <>
                  <dt>最初结束时间</dt>
                  <dd>{formatClock(leave.originalEnd)}</dd>
                </>
              )}
              <dt>原请假原因</dt>
              <dd>{leave.reason}</dd>
            </dl>
          </div>

          <Field label="取消生效时间" required>
            <div className="ops-leave-dt-row">
              <DatePicker
                aria-label="取消日期"
                placeholder="年 / 月 / 日"
                mode="date"
                min={minDate}
                max={maxDate}
                value={cancelDate}
                onValueChange={setCancelDate}
              />
              <TimePicker
                label="取消时刻"
                halfHourOnly
                value={cancelTime}
                onChange={setCancelTime}
              />
            </div>
          </Field>

          {validation && !validation.ok ? (
            <div className="notice notice-danger" role="alert">
              <span>{validation.error}</span>
            </div>
          ) : payrollLocked ? (
            <div className="notice notice-danger" role="alert">
              <span>取消时段所在的半月工资单已确认或已发放，无法取消请假。</span>
            </div>
          ) : validation?.ok ? (
            <div className="notice notice-info">
              <span>
                {validation.kind === "full"
                  ? `将全部取消本次请假（${formatClock(leave.start)} 至 ${formatClock(leave.end)}），整段解锁可排课。`
                  : `将提前结束本次请假：保留 ${formatClock(leave.start)} 至 ${formatClock(validation.normalizedCancelAt)} 请假，从 ${formatClock(validation.normalizedCancelAt)} 起至 ${formatClock(leave.end)} 解锁可排课。`}
              </span>
            </div>
          ) : null}

          <Field label="取消原因" required>
            <textarea
              aria-label="取消原因"
              rows={3}
              placeholder="请填写取消请假原因（必填），取消后将同步通知老师并记入日志"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </Field>
        </div>
      )}
    </Modal>
  );
}
