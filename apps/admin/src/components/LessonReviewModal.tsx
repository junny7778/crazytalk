import { useEffect, useState } from "react";
import {
  cancellationCharge,
  cancellationParty,
  formatDate,
  hasFinalPayrollAttendance,
  isDemoClockEnabled,
  lessonAttendanceBlocker,
  needsLessonOutcomeReview,
  operationsNow,
  type DemoState,
  type Lesson,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Button, Drawer, Field, Modal, Select } from "@crazytalk/ui";
import {
  recordAttendance as lessonRecordAttendance,
  teacherNoShowHint,
} from "../lib/lessonAttendance";
import { isOverdueLesson } from "../lib/lessonOrder";
import { useBusinessAction } from "../pages/operations/common";

/** Check whether a pending lesson only needs final credit confirmation without extra verification. */
export function isLessonCreditConfirmation(
  lesson: Lesson,
  now: number,
  reports: DemoState["reports"],
): boolean {
  return (
    lesson.status === "待确认" &&
    hasFinalPayrollAttendance(lesson) &&
    !lesson.incident &&
    !lessonAttendanceBlocker(lesson, now, reports)
  );
}

/** Return the primary review action label for a lesson needing confirmation, verification, or account linking. */
export function lessonReviewLabel(
  lesson: Lesson,
  now: number,
  reports: DemoState["reports"],
): string {
  if (lesson.attendance === "账号待关联") return "关联学员";
  if (isLessonCreditConfirmation(lesson, now, reports)) return "确认学员课时";
  if (isOverdueLesson(lesson, now) && !needsLessonOutcomeReview(lesson, now)) {
    return "人工核定";
  }
  return "核实";
}

/** Determine whether a lesson currently exposes the outcome review or account-linking action. */
export function shouldShowLessonReviewAction(lesson: Lesson, now: number): boolean {
  if (lesson.status === "待确认") {
    return !lessonRecordAttendance(lesson, now).includes("等待回传");
  }
  return needsLessonOutcomeReview(lesson, now) || isOverdueLesson(lesson, now);
}

export function LessonReviewDrawer({
  lesson,
  now,
  onClose,
}: {
  lesson: Lesson | null;
  now?: number;
  onClose: () => void;
}) {
  const { data } = useDemo();
  const run = useBusinessAction();
  const [liveNow, setLiveNow] = useState(operationsNow);
  useEffect(() => {
    if (now !== undefined || isDemoClockEnabled()) return;
    const timer = window.setInterval(() => setLiveNow(operationsNow()), 30_000);
    return () => window.clearInterval(timer);
  }, [now]);

  const effectiveNow = now ?? liveNow;
  const activeLesson = lesson
    ? (data.lessons.find((item) => item.id === lesson.id) ?? lesson)
    : null;
  const isAccountLink = activeLesson?.attendance === "账号待关联";

  const [decisionKind, setDecisionKind] = useState<"扣课" | "不扣" | "缺席">(
    "扣课",
  );
  const [incident, setIncident] = useState("");
  const [cancelledAt, setCancelledAt] = useState("");
  const [networkOutcome, setNetworkOutcome] = useState<"正常完课" | "取消" | "">(
    "",
  );
  const [delay, setDelay] = useState("");
  const [reason, setReason] = useState("");
  const [units, setUnits] = useState("");
  const [linkStudent, setLinkStudent] = useState(data.students[0]?.id || "");

  useEffect(() => {
    if (!activeLesson) return;
    if (activeLesson.attendance === "账号待关联") {
      setLinkStudent(activeLesson.studentId || data.students[0]?.id || "");
      return;
    }
    const finalAttendance = isLessonCreditConfirmation(
      activeLesson,
      effectiveNow,
      data.reports,
    );
    const previous = needsLessonOutcomeReview(activeLesson, effectiveNow)
      ? (activeLesson.incident?.reason ?? "")
      : "";
    const party = cancellationParty(previous);
    const tag =
      activeLesson.teacherAttendance?.length === 1
        ? activeLesson.teacherAttendance[0]
        : undefined;
    const reported =
      !previous &&
      !activeLesson.classInAttendanceIssue &&
      activeLesson.classInTeacherExceptionMinutes !== undefined &&
      (tag === "迟到" || tag === "早退");
    setIncident(
      finalAttendance
        ? lessonRecordAttendance(activeLesson, effectiveNow).join("、")
        : reported
          ? "老师" + tag
          : party
            ? party + "取消"
            : previous,
    );
    const cancellationTime = Date.parse(activeLesson.cancellation?.at ?? "");
    setCancelledAt(
      Number.isFinite(cancellationTime)
        ? new Date(cancellationTime + 8 * 3600000).toISOString().slice(0, 16)
        : "",
    );
    setNetworkOutcome("");
    setReason("");
    setDelay(reported ? String(activeLesson.classInTeacherExceptionMinutes) : "");
    const initialUnits =
      activeLesson.confirmedUnits ??
      (finalAttendance ? activeLesson.plannedUnits : undefined);
    setUnits(initialUnits === undefined ? "" : String(initialUnits));
    setDecisionKind("扣课");
  }, [activeLesson?.id, activeLesson?.attendance]);

  const deciding = isAccountLink ? null : activeLesson;
  const student = (id: string) => data.students.find((s) => s.id === id);
  const teacher = (id: string) => data.teachers.find((t) => t.id === id);

  const reviewReason =
    deciding &&
    lessonAttendanceBlocker(deciding, effectiveNow, data.reports)?.detail;
  const creditOnly = Boolean(
    deciding &&
      isLessonCreditConfirmation(deciding, effectiveNow, data.reports),
  );
  const timed =
    !creditOnly && (incident === "老师迟到" || incident === "老师早退");
  const party = cancellationParty(incident);
  const network = incident.includes("网络");
  const cancelReview =
    !!party ||
    incident === "教材错误或重复" ||
    (network && networkOutcome === "取消");
  const actualCancel = cancelledAt
    ? new Date(cancelledAt + "+08:00").toISOString()
    : undefined;
  const cancelCharge = !party
    ? 0
    : deciding && actualCancel
      ? cancellationCharge(
          deciding,
          party,
          party === "学员" ? "学员请假" : "老师请假",
          deciding.cancellation?.responsibility === party &&
            deciding.cancellation?.waived === true,
          actualCancel,
        )
      : undefined;
  const balance = deciding ? student(deciding.studentId)?.balance : undefined;

  return (
    <>
      <Drawer
        open={!!deciding}
        onClose={onClose}
        title={creditOnly ? "确认学员课时" : "核实上课记录"}
        footer={
          <>
            <Button onClick={onClose}>取消</Button>
            <Button
              variant="primary"
              disabled={
                !incident ||
                (!!party && !actualCancel) ||
                (network && !networkOutcome) ||
                ((!creditOnly || decisionKind === "不扣") && !reason.trim()) ||
                (timed &&
                  (!delay ||
                    !Number.isInteger(Number(delay)) ||
                    Number(delay) < 0)) ||
                (!cancelReview &&
                  decisionKind !== "不扣" &&
                  (!units.trim() ||
                    !Number.isFinite(Number(units)) ||
                    Number(units) <= 0))
              }
              onClick={async () =>
                deciding &&
                (await run(
                  {
                    type: "lesson.resolve",
                    ids: [deciding.id],
                    decision: cancelReview
                      ? (cancelCharge ?? 0) > 0
                        ? "扣课"
                        : "不扣"
                      : decisionKind,
                    cancelledAt: party ? actualCancel : undefined,
                    networkOutcome:
                      network && networkOutcome ? networkOutcome : undefined,
                    conclusion: creditOnly ? undefined : incident,
                    minutes: timed ? Number(delay) : undefined,
                    reason:
                      reason.trim() ||
                      (creditOnly ? "按 ClassIn 最终考勤确认学员课时" : ""),
                    ...(!cancelReview && decisionKind !== "不扣"
                      ? { units: Number(units) }
                      : {}),
                  },
                  onClose,
                ))
              }
            >
              {creditOnly ? "确认课时" : "确认核实"}
            </Button>
          </>
        }
      >
        {deciding && (
          <div className="lesson-review">
            {reviewReason && <p className="inset">{reviewReason}</p>}
            {!deciding.classInAttendanceIssue && teacherNoShowHint(deciding) && (
              <div className="inset">
                <strong>
                  {new Date(
                    deciding.attendanceMessages!.老师!,
                  ).toLocaleTimeString("zh-CN", {
                    timeZone: "Asia/Shanghai",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}{" "}
                  · {teacherNoShowHint(deciding)}
                </strong>{" "}
                · 待核实
              </div>
            )}
            <dl className="detail-pairs">
              <dt>学员</dt>
              <dd>{student(deciding.studentId)?.name || "未关联学员"}</dd>
              <dt>老师</dt>
              <dd>{teacher(deciding.teacherId)?.name}</dd>
              <dt>计划上课</dt>
              <dd>
                {formatDate(deciding.date)} {deciding.time}
              </dd>
              <dt>时长</dt>
              <dd>{deciding.duration} 分钟</dd>
            </dl>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>人员</th>
                    <th>进入时间</th>
                    <th>离开时间</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>老师</td>
                    <td>{deciding.teacherIn || "暂无记录"}</td>
                    <td>{deciding.teacherOut || "暂无记录"}</td>
                  </tr>
                  <tr>
                    <td>学员</td>
                    <td>
                      {deciding.studentIn || (creditOnly ? "未到堂" : "暂无记录")}
                    </td>
                    <td>
                      {deciding.studentOut || (creditOnly ? "未到堂" : "暂无记录")}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            {creditOnly ? (
              <p>
                ClassIn 最终考勤：
                {lessonRecordAttendance(deciding, effectiveNow).join("、")}。
              </p>
            ) : (
              <Field label="核实结论" required>
                <Select
                  value={incident}
                  placeholder="请选择核实结论"
                  onValueChange={(value) => {
                    if (value !== incident) setDelay("");
                    setIncident(value);
                    setDecisionKind(
                      value === "老师缺席"
                        ? "不扣"
                        : value === "学员缺席"
                          ? "缺席"
                          : "扣课",
                    );
                  }}
                >
                  {[
                    "正常上课",
                    "老师缺席",
                    "学员缺席",
                    "老师迟到",
                    "老师早退",
                    "学员取消",
                    "学员网络设备问题",
                    "老师取消",
                    "老师网络设备问题",
                    "教材错误或重复",
                    "换老师",
                    "换时间",
                    "停课",
                    "误操作",
                    "其他",
                  ].map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </Select>
              </Field>
            )}
            {party && (
              <Field label="实际取消时间（北京时间）" required>
                <input
                  type="datetime-local"
                  value={cancelledAt}
                  onChange={(e) => setCancelledAt(e.target.value)}
                />
              </Field>
            )}
            {network && (
              <Field label="实际上课结果" required>
                <Select
                  value={networkOutcome}
                  placeholder="请选择实际上课结果"
                  onValueChange={(v) =>
                    setNetworkOutcome(v as "正常完课" | "取消")
                  }
                >
                  <option>正常完课</option>
                  <option>取消</option>
                </Select>
              </Field>
            )}
            {cancelReview && cancelCharge !== undefined && (
              <p>
                核定为取消，本节
                {cancelCharge
                  ? `扣 ${cancelCharge} 课时`
                  : "不扣课时，已扣课时将退回"}
                。
              </p>
            )}
            {timed && (
              <Field label="核实分钟数" required>
                <input
                  type="number"
                  min="0"
                  value={delay}
                  onChange={(e) => setDelay(e.target.value)}
                />
              </Field>
            )}
            {incident && !cancelReview && incident !== "老师缺席" && (
              <Field label="课时处理">
                <Select
                  value={decisionKind === "不扣" ? "不扣" : "扣课"}
                  onValueChange={(v) =>
                    setDecisionKind(
                      v === "不扣"
                        ? "不扣"
                        : incident === "学员缺席"
                          ? "缺席"
                          : "扣课",
                    )
                  }
                >
                  <option>扣课</option>
                  <option>不扣</option>
                </Select>
              </Field>
            )}
            {incident && !cancelReview && decisionKind !== "不扣" && (
              <Field
                label="本节扣课数量"
                required
                hint="请按已核实业务口径填写，不按分钟数自动换算。"
              >
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={units}
                  onChange={(event) => setUnits(event.target.value)}
                />
              </Field>
            )}
            {incident && !cancelReview && (
              <p>
                {decisionKind === "不扣" ? "本节不扣课" : "本节扣课"} · 当前余额{" "}
                {balance ?? "—"} 课时
                {balance !== undefined &&
                  (decisionKind === "不扣" || Number(units) > 0) &&
                  `，处理后 ${balance - (decisionKind === "不扣" ? 0 : Number(units))} 课时`}
              </p>
            )}
            <Field
              label={creditOnly ? "课时处理说明" : "核实依据"}
              required={!creditOnly || decisionKind === "不扣"}
            >
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  creditOnly ? "免扣课时请填写原因" : "例如：老师未到场，已与学员确认"
                }
              />
            </Field>
          </div>
        )}
      </Drawer>

      <Modal
        open={isAccountLink && !!activeLesson}
        onClose={onClose}
        title="关联学员账号"
        footer={
          <>
            <Button onClick={onClose}>取消</Button>
            <Button
              variant="primary"
              onClick={async () =>
                activeLesson &&
                (await run(
                  {
                    type: "lesson.link",
                    id: activeLesson.id,
                    studentId: linkStudent,
                  },
                  onClose,
                ))
              }
            >
              确认关联
            </Button>
          </>
        }
      >
        <Field label="选择对应学员">
          <Select
            value={linkStudent}
            onValueChange={(value) => setLinkStudent(value)}
          >
            {data.students.map((s) => (
              <option value={s.id} key={s.id}>
                {s.name} {s.groupName ? `· ${s.groupName}` : ""}
              </option>
            ))}
          </Select>
        </Field>
        <p className="ops-subtitle">
          关联后，这个账号的上课记录会归入对应学员。
        </p>
      </Modal>
    </>
  );
}
