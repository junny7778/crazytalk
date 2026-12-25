import { useEffect, useMemo, useState } from "react";
import {
  evaluateBatchCancelLessons,
  mapCancelKindToCategory,
  schedulingNow,
  type LessonCancelCategory,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Badge, Button, Field, Modal, Select, useToast } from "@crazytalk/ui";

const WEEKDAY_LABELS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

export type BatchCancelCompletedResult = {
  cancelledCount: number;
  skippedCount: number;
  releasedUnits: number;
  singleStudentId?: string;
  singleStudentName?: string;
  message: string;
};

export function BatchCancelLessonsModal({
  open,
  lessonIds,
  onClose,
  onCompleted,
}: {
  open: boolean;
  lessonIds: string[];
  onClose: () => void;
  onCompleted: (result: BatchCancelCompletedResult) => void;
}) {
  const { data, act, can, preview } = useDemo();
  const toast = useToast();
  const [responsibility, setResponsibility] = useState<"学员" | "老师">("学员");
  const [kind, setKind] = useState("换时间");
  const [reason, setReason] = useState("");
  const [showAllBlocked, setShowAllBlocked] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [nowMs, setNowMs] = useState(schedulingNow);

  useEffect(() => {
    if (!open) {
      setResponsibility("学员");
      setKind("换时间");
      setReason("");
      setShowAllBlocked(false);
      setError("");
      return;
    }
    setNowMs(schedulingNow());
    const timer = window.setInterval(() => setNowMs(schedulingNow()), 30_000);
    return () => window.clearInterval(timer);
  }, [open]);

  const evaluation = useMemo(
    () => evaluateBatchCancelLessons(data, lessonIds, nowMs),
    [data, lessonIds, nowMs],
  );

  const studentName = (id?: string) =>
    (id && data.students.find((s) => s.id === id)?.name) || "未知学员";
  const teacherName = (id?: string) =>
    (id && data.teachers.find((t) => t.id === id)?.name) || "未知老师";

  const kindOptions =
    responsibility === "学员"
      ? ["换时间", "换老师", "停课", "退费", "学员请假"]
      : ["老师请假/取消", "老师离职", "老师课表调整"];

  const outcomeCategory: LessonCancelCategory = mapCancelKindToCategory(
    kind,
    responsibility,
    240,
  );

  const canSubmit =
    !saving &&
    !preview &&
    can("student.reschedule") &&
    evaluation.eligible.length > 0 &&
    Boolean(reason.trim());

  async function submit() {
    if (!canSubmit) {
      if (!reason.trim()) setError("请填写取消原因说明");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const targetIds = evaluation.eligible.map((item) => item.id);
      const res = await act({
        type: "lesson.cancelBatch",
        ids: targetIds,
        responsibility,
        kind,
        outcomeCategory,
        reason: reason.trim(),
      });
      toast(res.message);
      const singleStudentId =
        evaluation.studentIds.length === 1 ? evaluation.studentIds[0] : undefined;
      onCompleted({
        cancelledCount: evaluation.eligible.length,
        skippedCount: evaluation.blocked.length,
        releasedUnits: evaluation.totalReleasedUnits,
        singleStudentId,
        singleStudentName: singleStudentId ? studentName(singleStudentId) : undefined,
        message: res.message,
      });
      setReason("");
      setShowAllBlocked(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "批量取消失败，请重试");
    } finally {
      setSaving(false);
    }
  }

  const visibleBlocked = showAllBlocked
    ? evaluation.blocked
    : evaluation.blocked.slice(0, 5);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (saving) return;
        setError("");
        onClose();
      }}
      title="批量取消课程汇总"
      width={680}
      footer={
        <div className="row between" style={{ width: "100%" }}>
          <small className="muted">
            {evaluation.eligible.length > 0
              ? `本次将取消 ${evaluation.eligible.length} 节（释放 ${evaluation.totalReleasedUnits} 课时占用）`
              : "当前没有符合批量取消条件的课程"}
          </small>
          <div className="row">
            <Button variant="ghost" disabled={saving} onClick={onClose}>
              取消
            </Button>
            <Button
              variant="primary"
              disabled={!canSubmit}
              loading={saving}
              onClick={submit}
            >
              {saving
                ? "正在批量取消"
                : `确认批量取消 ${evaluation.eligible.length} 节`}
            </Button>
          </div>
        </div>
      }
    >
      <div className="stack batch-cancel-modal">
        <section className="batch-cancel-stats" aria-label="批量取消统计">
          <div className="batch-cancel-stat">
            <span>本次勾选</span>
            <strong>{lessonIds.length} 节</strong>
          </div>
          <div className="batch-cancel-stat is-eligible">
            <span>可取消</span>
            <strong>{evaluation.eligible.length} 节</strong>
            <small>预计释放 {evaluation.totalReleasedUnits} 课时占用</small>
          </div>
          <div
            className={`batch-cancel-stat ${evaluation.blocked.length > 0 ? "is-blocked" : ""}`}
          >
            <span>不可取消</span>
            <strong>{evaluation.blocked.length} 节</strong>
            <small>{evaluation.blocked.length > 0 ? "提交时将自动跳过" : "全部符合取消条件"}</small>
          </div>
        </section>

        {evaluation.studentIds.length > 1 && (
          <p className="batch-cancel-multi-warning" role="status">
            本次可取消课程涉及 {evaluation.studentIds.length} 位学员，请仔细核对下方时段汇总后再提交，避免误取消无关学员课程。
          </p>
        )}

        <section className="stack" aria-label="取消时段汇总">
          <h4>取消时段汇总</h4>
          {evaluation.slotGroups.length > 0 ? (
            <ul className="batch-cancel-slot-list">
              {evaluation.slotGroups.map((group) => (
                <li
                  key={`${group.studentId}-${group.teacherId}-${group.weekday}-${group.time}`}
                >
                  <div className="row between wrap">
                    <strong>
                      {studentName(group.studentId)} · {teacherName(group.teacherId)} · 每
                      {WEEKDAY_LABELS[group.weekday]} {group.time}
                    </strong>
                    <Badge tone="info">
                      {group.count} 节 · 释放 {group.releasedUnits} 课时
                    </Badge>
                  </div>
                  <small className="muted">
                    日期范围：
                    {group.firstDate === group.lastDate
                      ? group.firstDate
                      : `${group.firstDate} 至 ${group.lastDate}`}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">没有可批量取消的时段。</p>
          )}
        </section>

        {evaluation.blocked.length > 0 && (
          <section className="stack batch-cancel-blocked" aria-label="不可取消课程">
            <div className="row between wrap">
              <h4>不可取消课程（{evaluation.blocked.length} 节，将自动跳过）</h4>
              {evaluation.blocked.length > 5 && (
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => setShowAllBlocked((prev) => !prev)}
                >
                  {showAllBlocked ? "收起明细" : `展开全部 ${evaluation.blocked.length} 节`}
                </Button>
              )}
            </div>
            <ul className="batch-cancel-blocked-list">
              {visibleBlocked.map((item) => (
                <li key={item.lessonId}>
                  <span>
                    {item.lesson
                      ? `${item.lesson.date} ${item.lesson.time} · ${studentName(item.lesson.studentId)} · ${teacherName(item.lesson.teacherId)}`
                      : item.lessonId}
                  </span>
                  <small className="danger">{item.reason}</small>
                </li>
              ))}
            </ul>
          </section>
        )}

        {evaluation.eligible.length > 0 && (
          <section className="stack batch-cancel-form" aria-label="确认取消原因">
            <h4>确认取消原因</h4>
            <div className="form-grid">
              <Field label="取消发起方" required>
                <Select
                  aria-label="取消发起方"
                  value={responsibility}
                  onValueChange={(value) => {
                    if (value === "学员" || value === "老师") {
                      setResponsibility(value);
                      setKind(value === "学员" ? "换时间" : "老师请假/取消");
                    }
                  }}
                >
                  <option value="学员">CS / 学员发起</option>
                  <option value="老师">TM / 老师发起</option>
                </Select>
              </Field>
              <Field label="业务分类（三级）" required>
                <Select
                  aria-label="取消业务分类"
                  value={kind}
                  onValueChange={setKind}
                >
                  {kindOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="取消原因说明" required>
              <textarea
                aria-label="批量取消原因说明"
                rows={3}
                value={reason}
                placeholder="例如：学员调整固定频次，每周由 3 节改为 2 节，取消每周五 19:00 固定时段"
                onChange={(e) => {
                  setReason(e.target.value);
                  setError("");
                }}
              />
            </Field>
            <small className="muted">
              说明：批量取消仅处理距开课 ≥ 3 小时的未开始课程，均不扣课时、不消耗新购免扣权益，并按「老师 + 学员」合并发送 1 条汇总通知。
            </small>
          </section>
        )}

        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
