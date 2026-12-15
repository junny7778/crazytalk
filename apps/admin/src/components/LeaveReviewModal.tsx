import { useEffect, useMemo, useState } from "react";
import {
  formatBeijingDateTime,
  leaveAffectsLesson,
  type Leave,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Badge, Button, Field, Modal } from "@crazytalk/ui";
import { useBusinessAction } from "../pages/operations/common";

export function LeaveReviewModal({
  leave,
  onClose,
  onReviewed,
}: {
  leave: Leave | null;
  onClose: () => void;
  onReviewed?: () => void;
}) {
  const { data, preview } = useDemo();
  const run = useBusinessAction();
  const [waiveCancelPenalty, setWaiveCancelPenalty] = useState(false);
  const [reviewNote, setReviewNote] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!leave) return;
    setWaiveCancelPenalty(Boolean(leave.waiveCancelPenalty));
    setReviewNote("");
  }, [leave]);

  const teacher = leave
    ? data.teachers.find((item) => item.id === leave.teacherId)
    : undefined;

  const affectedLessons = useMemo(() => {
    if (!leave) return [];
    return data.lessons
      .filter(
        (item) =>
          item.teacherId === leave.teacherId &&
          item.status === "未开始" &&
          leaveAffectsLesson(leave, item),
      )
      .sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
  }, [data.lessons, leave]);

  const isLessonsMode = (leave?.mode ?? "time_range") === "lessons";

  async function submit(approve: boolean) {
    if (!leave || submitting) return;
    setSubmitting(true);
    try {
      const ok = await run({
        type: "leave.review",
        id: leave.id,
        approve,
        note: reviewNote.trim() || undefined,
        ...(approve && waiveCancelPenalty ? { waiveCancelPenalty: true } : {}),
      });
      if (ok) {
        onClose();
        onReviewed?.();
      }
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
      title={isLessonsMode ? "审批老师取消课申请" : "审批老师请假申请"}
      width={520}
      footer={
        <>
          <Button disabled={submitting} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="danger"
            loading={submitting}
            disabled={preview}
            onClick={() => submit(false)}
          >
            驳回
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={preview}
            onClick={() => submit(true)}
          >
            审批通过
          </Button>
        </>
      }
    >
      {leave && (
        <div className="stack">
          <dl className="detail-pairs">
            <dt>老师</dt>
            <dd>{teacher?.name || leave.teacherId}</dd>
            <dt>申请类型</dt>
            <dd>
              <Badge tone="info">
                {isLessonsMode ? "取消指定课节" : "按时间段请假"}
              </Badge>
            </dd>
            <dt>申请时段</dt>
            <dd>
              {formatBeijingDateTime(leave.start).slice(0, 16)} 至{" "}
              {formatBeijingDateTime(leave.end).slice(0, 16)}
            </dd>
            {leave.submittedAt && (
              <>
                <dt>提交时间</dt>
                <dd>{formatBeijingDateTime(leave.submittedAt).slice(0, 16)}</dd>
              </>
            )}
            <dt>请假 / 取消原因</dt>
            <dd>{leave.reason}</dd>
          </dl>

          <div className="inset stack">
            <strong>
              受影响未开始课程（{affectedLessons.length} 节）
            </strong>
            {affectedLessons.length ? (
              <div className="stack">
                {affectedLessons.slice(0, 8).map((item) => {
                  const student = data.students.find(
                    (s) => s.id === item.studentId,
                  );
                  return (
                    <div key={item.id} className="row between">
                      <span>
                        {item.date} {item.time} · {student?.name || item.studentId}
                      </span>
                      <small className="muted">{item.duration} 分钟</small>
                    </div>
                  );
                })}
                {affectedLessons.length > 8 && (
                  <small className="muted">
                    还有 {affectedLessons.length - 8} 节课程
                  </small>
                )}
              </div>
            ) : (
              <small className="muted">
                当前时段暂无受影响的未开始已排课程。
              </small>
            )}
          </div>

          <label className="row">
            <input
              type="checkbox"
              checked={waiveCancelPenalty}
              onChange={(event) => setWaiveCancelPenalty(event.target.checked)}
            />
            <span>特殊情况豁免老师取消扣款</span>
          </label>

          <Field label="审批备注（选填）">
            <textarea
              rows={2}
              value={reviewNote}
              onChange={(event) => setReviewNote(event.target.value)}
              placeholder="例如：同意请假，已同步教务通知学员"
            />
          </Field>

          <p className="muted">
            审批通过后不会自动取消课程，将标记受影响课程并生成对应教务（CS）待办通知学员。
          </p>
        </div>
      )}
    </Modal>
  );
}
