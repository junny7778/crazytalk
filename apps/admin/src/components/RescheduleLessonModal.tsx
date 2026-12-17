import { useEffect, useState } from "react";
import { Clock3 } from "lucide-react";
import {
  availabilitySummary,
  DEMO_TODAY,
  getStateIndexes,
  isAvailable,
  isDemoClockEnabled,
  isLessonInClassInChangeLockWindow,
  isRegularTime,
  schedulingBookingIssue,
  schedulingNow,
  type Lesson,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import {
  Button,
  DatePicker,
  Field,
  Modal,
  Select,
  TimePicker,
  useToast,
} from "@crazytalk/ui";

export function RescheduleLessonModal({
  lesson,
  onClose,
  onRescheduled,
}: {
  lesson: Lesson | null;
  onClose: () => void;
  onRescheduled?: (next: {
    date: string;
    time: string;
    teacherId: string;
  }) => void;
}) {
  const { data, act, preview } = useDemo();
  const toast = useToast();
  const indexes = getStateIndexes(data);

  const [nowMs, setNowMs] = useState(schedulingNow);
  useEffect(() => {
    if (isDemoClockEnabled()) return;
    const timer = window.setInterval(() => setNowMs(schedulingNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const [rescheduleDate, setRescheduleDate] = useState(DEMO_TODAY);
  const [rescheduleTime, setRescheduleTime] = useState("19:00");
  const [rescheduleTeacher, setRescheduleTeacher] = useState(
    data.teachers[0]?.id || "",
  );
  const [moveResponsibility, setMoveResponsibility] = useState<
    "老师" | "学员" | "平台"
  >("平台");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (!lesson) return;
    setRescheduleDate(lesson.date);
    setRescheduleTime(lesson.time);
    setRescheduleTeacher(lesson.teacherId);
    setMoveResponsibility("平台");
    setReason("");
    setError("");
  }, [lesson?.id]);

  const moveTeacher = rescheduleTeacher
    ? indexes.teachersById.get(rescheduleTeacher)
    : undefined;
  const moveOutside = Boolean(
    lesson &&
      moveTeacher &&
      !isRegularTime(
        moveTeacher,
        rescheduleDate,
        rescheduleTime,
        lesson.duration,
      ),
  );
  const movePrecheck = lesson
    ? schedulingBookingIssue(data, lesson.studentId, [rescheduleTeacher]) ||
      isAvailable(
        data,
        rescheduleTeacher,
        rescheduleDate,
        rescheduleTime,
        lesson.duration,
        lesson.studentId,
        lesson.id,
        false,
      )[0] ||
      (rescheduleDate &&
      rescheduleTime &&
      isLessonInClassInChangeLockWindow(
        { date: rescheduleDate, time: rescheduleTime },
        nowMs,
      )
        ? "新上课时间距离当前不足 20 分钟（或已过时），请选择更晚的时间"
        : "")
    : "";

  async function submit() {
    if (!lesson || actionBusy) return;
    setError("");
    setActionBusy(true);
    try {
      const result = await act({
        type: "lesson.reschedule",
        id: lesson.id,
        date: rescheduleDate,
        time: rescheduleTime,
        teacherId: rescheduleTeacher,
        reason,
        responsibility: moveResponsibility,
        confirmationNote: reason,
      });
      toast(result.message, { undo: result.undo });
      onClose();
      onRescheduled?.({
        date: rescheduleDate,
        time: rescheduleTime,
        teacherId: rescheduleTeacher,
      });
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : "调课失败，请检查填写内容";
      setError(message);
      toast(message, { tone: "error" });
    } finally {
      setActionBusy(false);
    }
  }

  return (
    <Modal
      open={Boolean(lesson)}
      onClose={() => {
        if (!actionBusy) onClose();
      }}
      title="调整这节课"
      footer={
        <>
          <Button disabled={actionBusy} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={actionBusy}
            disabled={
              preview ||
              actionBusy ||
              !rescheduleDate ||
              !rescheduleTime ||
              !rescheduleTeacher ||
              Boolean(movePrecheck) ||
              moveOutside
            }
            onClick={submit}
          >
            {actionBusy ? "正在改期" : "确认调整"}
          </Button>
        </>
      }
    >
      <div className="stack">
        {lesson && (
          <div className="notice">
            原安排：{lesson.date} {lesson.time}
            <br />
            新安排：{rescheduleDate} {rescheduleTime} · 老师不变
          </div>
        )}
        <div className="form-grid">
          <Field label="上课日期" required>
            <DatePicker
              placeholder="上课日期"
              mode="date"
              value={rescheduleDate}
              min={DEMO_TODAY}
              onValueChange={(nextValue) => setRescheduleDate(nextValue)}
            />
          </Field>
          <Field label="上课时间" required>
            <TimePicker
              halfHourOnly
              label="上课时间"
              value={rescheduleTime}
              onChange={(value) => setRescheduleTime(value)}
            />
          </Field>
        </div>
        <Field label="老师">
          <Select
            value={rescheduleTeacher}
            disabled
            onValueChange={(value) => setRescheduleTeacher(value)}
          >
            {data.teachers
              .filter((t) => t.status === "在职" && !t.offboarding)
              .map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
          </Select>
        </Field>
        <small>
          如需换老师，请到学员档案办理换师，取消原预约后重新排课。
        </small>
        <Field label="调课发起方">
          <Select
            value={moveResponsibility}
            onValueChange={(value) =>
              setMoveResponsibility(
                value === "老师" || value === "学员" ? value : "平台",
              )
            }
          >
            <option>平台</option>
            <option>老师</option>
            <option>学员</option>
          </Select>
        </Field>
        <Field label="调整原因">
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：学员临时有事"
          />
        </Field>
        {moveTeacher && <small>常规时间：{availabilitySummary(moveTeacher)}</small>}
        {moveOutside && (
          <p className="danger" role="alert">
            只能安排在老师可上课时间内，请选择老师常规可用时段。
          </p>
        )}
        {movePrecheck && !moveOutside && (
          <p className="danger" role="alert">
            {movePrecheck}
          </p>
        )}
        <div className="notice notice-info">
          <Clock3 size={17} />
          确认后更新学员课表和老师日程。
        </div>
        {error && (
          <p className="danger" role="alert">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
