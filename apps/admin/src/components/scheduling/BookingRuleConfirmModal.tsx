import { useEffect, useState } from "react";
import {
  formatBookingLeadTime,
  minutes,
  resolveTeacherTmName,
  type BookingBatchRuleSummary,
  type DemoState,
} from "@crazytalk/shared";
import { Badge, Button, Modal } from "@crazytalk/ui";
import { AlertTriangle } from "lucide-react";

const DAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const dayOf = (date: string) => new Date(`${date}T12:00:00+08:00`).getUTCDay();
const formatClock = (totalMinutes: number) =>
  `${String(Math.floor(totalMinutes / 60) % 24).padStart(2, "0")}:${String(totalMinutes % 60).padStart(2, "0")}`;

export function BookingRuleConfirmModal({
  open,
  summary,
  studentName,
  duration,
  data,
  submitting,
  onClose,
  onConfirm,
}: {
  open: boolean;
  summary: BookingBatchRuleSummary | null;
  studentName: string;
  duration: number;
  data: DemoState;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (flags: {
    nearTermAcknowledged: boolean;
    overrideBookingRules: boolean;
  }) => void;
}) {
  const [acknowledged, setAcknowledged] = useState(false);

  useEffect(() => {
    setAcknowledged(false);
  }, [open, summary]);

  if (!open || !summary || !summary.requiresConfirmation) return null;

  const affectedItems = summary.items.filter(
    (item) =>
      item.evaluation.requiresOverride || item.evaluation.requiresNearTermAck,
  );

  const title =
    summary.requiresOverride && summary.requiresNearTermAck
      ? "约课时间提醒与特批确认"
      : summary.requiresOverride
        ? "管理员特批约课确认"
        : "临近开课约课提醒";

  return (
    <Modal
      open
      onClose={submitting ? () => {} : onClose}
      title={title}
      width={560}
      footer={
        <>
          <Button variant="ghost" disabled={submitting} onClick={onClose}>
            返回调整
          </Button>
          <Button
            variant="primary"
            disabled={!acknowledged || submitting}
            loading={submitting}
            onClick={() =>
              onConfirm({
                nearTermAcknowledged: summary.requiresNearTermAck,
                overrideBookingRules: summary.requiresOverride,
              })
            }
          >
            确认继续约课
          </Button>
        </>
      }
    >
      <div className="stack">
        {summary.requiresNearTermAck && (
          <div className="booking-rule-confirm-banner is-warning" role="alert">
            <AlertTriangle size={18} />
            <div>
              <strong>时间很临近，请务必先通知 TM 和老师</strong>
              <p>
                以下课程距离开课不足 2 小时，请务必通知对应 TM 和老师，确认后再约课；提交后系统也将自动向对应 TM 发送飞书提醒。
              </p>
            </div>
          </div>
        )}
        {summary.requiresOverride && (
          <div className="booking-rule-confirm-banner is-danger" role="alert">
            <AlertTriangle size={18} />
            <div>
              <strong>本次约课将使用管理员特批权限</strong>
              <p>
                所选课次命中了系统禁止约课时间窗口（课前 30 分钟内，或前一日 18:00 后首节课前 / 无课日全天禁约）。请确认已通知对应 TM 和老师，提交后将记录特批日志并向对应 TM 发送飞书提醒。
              </p>
            </div>
          </div>
        )}
        <ul className="booking-rule-confirm-list" aria-label="受影响的临近或特批课次">
          {affectedItems.map((item) => {
            const teacher = data.teachers.find((t) => t.id === item.teacherId);
            const teacherLabel = teacher?.name || item.teacherId;
            const tmLabel = resolveTeacherTmName(data, item.teacherId);
            const endTime = formatClock(minutes(item.time) + duration);
            return (
              <li
                key={`${item.date}/${item.time}/${item.teacherId}`}
                className="booking-rule-confirm-item"
              >
                <div className="row between wrap">
                  <strong>
                    {item.date}（{DAYS[dayOf(item.date)]}）{item.time}–{endTime}
                  </strong>
                  <div className="row wrap">
                    {item.evaluation.within30m && (
                      <Badge tone="danger">特批 · 课前30分钟内</Badge>
                    )}
                    {item.evaluation.preFirstLesson && (
                      <Badge tone="danger">
                        特批 · 早于首节 {item.evaluation.firstLessonTime}
                      </Badge>
                    )}
                    {item.evaluation.noLessonAfterCutoff && (
                      <Badge tone="danger">特批 · 当日无课禁约</Badge>
                    )}
                    {item.evaluation.nearTerm && (
                      <Badge tone="warning">
                        临近 · 约 {formatBookingLeadTime(item.evaluation.leadMinutes)}后开课
                      </Badge>
                    )}
                  </div>
                </div>
                <small className="muted">
                  学员：{studentName || "未指定"} · 老师：{teacherLabel} · 负责 TM：{tmLabel}
                </small>
              </li>
            );
          })}
        </ul>
        <label className="booking-rule-confirm-ack">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
          />
          <span>我已确认通知对应 TM 和老师，继续约课</span>
        </label>
      </div>
    </Modal>
  );
}
