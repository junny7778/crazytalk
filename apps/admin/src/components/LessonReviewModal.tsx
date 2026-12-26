import { useEffect, useState } from "react";
import {
  LESSON_CANCEL_CATEGORY_META,
  LESSON_FINALIZED_PRIMARIES,
  LESSON_OUTCOME_CODES_BY_PRIMARY,
  LESSON_OUTCOME_META,
  computeLeadMinutes,
  defaultCancelCategoryForCode,
  deriveStudentCancelOutcomeCode,
  deriveTeacherCancelOutcomeCode,
  formatDate,
  getStudentCancelEntitlement,
  hasFinalPayrollAttendance,
  isDemoClockEnabled,
  isPreCancelOutcomeCode,
  isStudentCancelOutcomeCode,
  isTeacherCancelOutcomeCode,
  lessonAttendanceBlocker,
  needsLessonOutcomeReview,
  normalizeCancelCategoryForCode,
  operationsNow,
  resolveLessonOutcome,
  scheduleUnits,
  validCancelCategoriesForCode,
  validateTeacherTimingMinutes,
  type DemoState,
  type Lesson,
  type LessonCancelCategory,
  type LessonFinalizedPrimary,
  type LessonOutcomeCode,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Badge, Button, Drawer, Field, Modal, Select } from "@crazytalk/ui";
import {
  recordAttendance as lessonRecordAttendance,
  teacherNoShowHint,
} from "../lib/lessonAttendance";
import { isOverdueLesson } from "../lib/lessonOrder";
import { useBusinessAction } from "../pages/operations/common";
import { StudentWaiverCard } from "./StudentWaiverCard";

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

function safeBeijingDatetimeIso(value: string): string | undefined {
  if (!value) return undefined;
  const ms = Date.parse(`${value}+08:00`);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : undefined;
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
  const { data, can, preview } = useDemo();
  const run = useBusinessAction();
  const [saving, setSaving] = useState(false);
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

  const [primary, setPrimary] = useState<LessonFinalizedPrimary | "">("");
  const [selectedCode, setSelectedCode] = useState<LessonOutcomeCode | "">("");
  const [selectedCategory, setSelectedCategory] = useState<
    LessonCancelCategory | ""
  >("");
  const [decisionKind, setDecisionKind] = useState<"扣课" | "不扣" | "缺席">("扣课");
  const [cancelledAt, setCancelledAt] = useState("");
  const [delay, setDelay] = useState("");
  const [waiverMode, setWaiverMode] = useState<
    "none" | "entitlement" | "leader_override"
  >("none");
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
    const resolved = resolveLessonOutcome(activeLesson, effectiveNow, data.tasks);
    const initialCode: LessonOutcomeCode | "" = finalAttendance
      ? (resolved.suggestedCode ?? "completed")
      : activeLesson.classInAttendanceIssue
        ? ""
        : (resolved.code ?? resolved.suggestedCode ?? "");
    if (initialCode) {
      setPrimary(LESSON_OUTCOME_META[initialCode].primary);
      setSelectedCode(initialCode);
      setSelectedCategory(
        normalizeCancelCategoryForCode(initialCode, resolved.category) ?? "",
      );
    } else {
      setPrimary("");
      setSelectedCode("");
      setSelectedCategory("");
    }
    const cancellationTime = Date.parse(
      activeLesson.outcome?.cancelledAt ?? activeLesson.cancellation?.at ?? "",
    );
    setCancelledAt(
      Number.isFinite(cancellationTime)
        ? new Date(cancellationTime + 8 * 3600000).toISOString().slice(0, 16)
        : "",
    );
    const initialMin =
      activeLesson.outcome?.minutes ??
      activeLesson.incident?.minutes ??
      activeLesson.classInTeacherExceptionMinutes;
    setDelay(
      initialMin !== undefined &&
        (initialCode === "completed_teacher_late" ||
          initialCode === "completed_teacher_early" ||
          initialCode === "in_teacher_early")
        ? String(initialMin)
        : "",
    );
    setWaiverMode("none");
    setReason("");
    const planned =
      activeLesson.confirmedUnits ??
      activeLesson.plannedUnits ??
      scheduleUnits(activeLesson.duration);
    setUnits(planned !== undefined ? String(planned) : "");
    setDecisionKind(
      initialCode && !LESSON_OUTCOME_META[initialCode].defaultDeduct
        ? "不扣"
        : initialCode === "in_student_absent" || initialCode === "in_both_absent"
          ? "缺席"
          : "扣课",
    );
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
  const actualCancel = safeBeijingDatetimeIso(cancelledAt);

  const effectiveCode: LessonOutcomeCode | "" = selectedCode;
  const availableCategories = effectiveCode
    ? validCancelCategoriesForCode(effectiveCode)
    : [];
  const effectiveCategory: LessonCancelCategory | undefined = effectiveCode
    ? normalizeCancelCategoryForCode(
        effectiveCode,
        selectedCategory || undefined,
      )
    : undefined;

  const meta = effectiveCode ? LESSON_OUTCOME_META[effectiveCode] : undefined;
  const timed = !creditOnly && Boolean(meta?.requiresMinutes);
  const minuteError =
    timed && delay.trim() !== "" && effectiveCode
      ? validateTeacherTimingMinutes(
          effectiveCode,
          Number(delay),
          activeLesson ?? undefined,
        )
      : "";
  const needsCancelTime =
    !creditOnly &&
    Boolean(
      effectiveCode &&
        (isTeacherCancelOutcomeCode(effectiveCode) ||
          isStudentCancelOutcomeCode(effectiveCode)),
    );
  const isPreCancel = Boolean(
    effectiveCode && isPreCancelOutcomeCode(effectiveCode),
  );
  const canExtraWaive = can("lesson.waive_extra");
  const entitlement = deciding
    ? getStudentCancelEntitlement(data, deciding.studentId, deciding.id)
    : null;
  const plannedUnits = deciding
    ? (deciding.plannedUnits ?? scheduleUnits(deciding.duration) ?? 1)
    : 1;
  const showsWaiverCard = Boolean(
    meta?.supportsWaiver || effectiveCode === "pre_student_cancel_gt_3h",
  );
  const effectiveWaiverMode: "none" | "entitlement" | "leader_override" =
    !meta?.supportsWaiver || !entitlement
      ? "none"
      : waiverMode === "entitlement" && entitlement.remaining > 0
        ? "entitlement"
        : waiverMode === "leader_override" &&
            entitlement.remaining === 0 &&
            canExtraWaive
          ? "leader_override"
          : "none";

  const forcedNoDeduct = Boolean(
    effectiveCode &&
      (effectiveCode === "in_teacher_absent" ||
        effectiveCode === "in_teacher_early" ||
        effectiveCode === "in_teacher_network" ||
        effectiveCode === "in_teacher_material" ||
        effectiveCode.startsWith("post_error_") ||
        (isPreCancel && effectiveCode !== "pre_student_cancel_lt_3h") ||
        effectiveWaiverMode !== "none"),
  );
  const finalDecision: "扣课" | "不扣" | "缺席" = forcedNoDeduct
    ? "不扣"
    : effectiveCode === "pre_student_cancel_lt_3h"
      ? "扣课"
      : decisionKind;
  const allowsCreditChoice = Boolean(
    effectiveCode &&
      !forcedNoDeduct &&
      !isPreCancel &&
      !meta?.supportsWaiver,
  );
  const balance = deciding
    ? (data.orders?.find((o) => o.id === deciding.orderId)?.balance ??
        student(deciding.studentId)?.balance)
    : undefined;
  const projectedBalance =
    balance !== undefined
      ? Math.round(
          (balance -
            (finalDecision === "不扣" ? 0 : Number(units)) +
            (meta?.autoCompensate ? plannedUnits : 0)) *
            1e8,
        ) / 1e8
      : undefined;

  return (
    <>
      <Drawer
        open={!!deciding}
        onClose={onClose}
        title={creditOnly ? "确认学员课时" : "核实上课记录"}
        footer={
          <>
            <Button disabled={saving} onClick={onClose}>取消</Button>
            <Button
              variant="primary"
              disabled={
                saving ||
                preview ||
                !effectiveCode ||
                (needsCancelTime && !actualCancel) ||
                ((!creditOnly ||
                  (finalDecision === "不扣" && effectiveWaiverMode === "none")) &&
                  !reason.trim()) ||
                (timed && (!delay.trim() || Boolean(minuteError))) ||
                (finalDecision !== "不扣" &&
                  (!units.trim() ||
                    !Number.isFinite(Number(units)) ||
                    Number(units) <= 0))
              }
              onClick={async () => {
                if (!deciding || !effectiveCode || saving) return;
                setSaving(true);
                try {
                  await run(
                    {
                      type: "lesson.resolve",
                      ids: [deciding.id],
                      decision: finalDecision,
                      outcomeCode: effectiveCode,
                      ...(effectiveCategory
                        ? { outcomeCategory: effectiveCategory }
                        : {}),
                      conclusion: creditOnly
                        ? undefined
                        : LESSON_OUTCOME_META[effectiveCode].subLabel,
                      cancelledAt: needsCancelTime ? actualCancel : undefined,
                      minutes: timed ? Number(delay) : undefined,
                      waived: effectiveWaiverMode !== "none",
                      waiverMode: effectiveWaiverMode,
                      reason:
                        reason.trim() ||
                        (effectiveWaiverMode === "entitlement"
                          ? "使用新购免扣权益确认学员缺席"
                          : effectiveWaiverMode === "leader_override"
                            ? "教务组长特批免扣课时"
                            : creditOnly
                              ? "按 ClassIn 最终考勤确认学员课时"
                              : ""),
                      ...(finalDecision !== "不扣"
                        ? { units: Number(units) }
                        : {}),
                    },
                    onClose,
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? "提交中…" : creditOnly ? "确认课时" : "确认核实"}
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
              <div className="inset row between wrap">
                <span>
                  ClassIn 最终考勤：
                  <strong>
                    {lessonRecordAttendance(deciding, effectiveNow).join("、")}
                  </strong>
                </span>
                {meta && (
                  <div className="row wrap" style={{ gap: 4 }}>
                    <Badge tone={meta.tone}>{meta.primary}</Badge>
                    <Badge tone={meta.tone}>{meta.subLabel}</Badge>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="sc-cancel-grid-2">
                  <Field label="一级状态" required>
                    <Select
                      aria-label="一级状态"
                      value={primary}
                      placeholder="请选择一级状态"
                      onValueChange={(value) => {
                        const nextPrimary = value as LessonFinalizedPrimary;
                        setPrimary(nextPrimary);
                        const firstCode =
                          LESSON_OUTCOME_CODES_BY_PRIMARY[nextPrimary][0];
                        setSelectedCode(firstCode);
                        setSelectedCategory(
                          defaultCancelCategoryForCode(firstCode) ?? "",
                        );
                        setWaiverMode("none");
                        setDelay("");
                        const nextMeta = LESSON_OUTCOME_META[firstCode];
                        setDecisionKind(
                          !nextMeta.defaultDeduct
                            ? "不扣"
                            : firstCode === "in_student_absent" ||
                                firstCode === "in_both_absent"
                              ? "缺席"
                              : "扣课",
                        );
                      }}
                    >
                      {LESSON_FINALIZED_PRIMARIES.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="二级状态（核实结论）" required>
                    <Select
                      aria-label="核实结论"
                      value={selectedCode}
                      placeholder="请选择二级状态"
                      onValueChange={(value) => {
                        const nextCode = value as LessonOutcomeCode;
                        if (nextCode !== selectedCode) setDelay("");
                        setSelectedCode(nextCode);
                        setPrimary(LESSON_OUTCOME_META[nextCode].primary);
                        setSelectedCategory(
                          normalizeCancelCategoryForCode(
                            nextCode,
                            selectedCategory || undefined,
                          ) ?? "",
                        );
                        setWaiverMode("none");
                        const nextMeta = LESSON_OUTCOME_META[nextCode];
                        setDecisionKind(
                          !nextMeta.defaultDeduct
                            ? "不扣"
                            : nextCode === "in_student_absent" ||
                                nextCode === "in_both_absent"
                              ? "缺席"
                              : "扣课",
                        );
                      }}
                    >
                      {(primary
                        ? LESSON_OUTCOME_CODES_BY_PRIMARY[primary]
                        : LESSON_FINALIZED_PRIMARIES.flatMap(
                            (p) => LESSON_OUTCOME_CODES_BY_PRIMARY[p],
                          )
                      ).map((code) => (
                        <option key={code} value={code}>
                          {primary
                            ? LESSON_OUTCOME_META[code].subLabel
                            : LESSON_OUTCOME_META[code].uiLabel}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                {availableCategories.length > 0 && (
                  <Field label="业务分类（三级）" required>
                    <Select
                      aria-label="业务分类"
                      value={effectiveCategory ?? ""}
                      onValueChange={(value) =>
                        setSelectedCategory(value as LessonCancelCategory)
                      }
                    >
                      {availableCategories.map((cat) => (
                        <option key={cat} value={cat}>
                          {LESSON_CANCEL_CATEGORY_META[cat].label}
                        </option>
                      ))}
                    </Select>
                  </Field>
                )}
              </>
            )}
            {needsCancelTime && (
              <Field
                label="实际取消时间（北京时间）"
                required
                hint="系统将按实际取消时间自动归类取消档位（老师 24h 内 / 1-5 天 / >5 天；学员 3h 内 / 3h 前）。"
              >
                <input
                  type="datetime-local"
                  value={cancelledAt}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setCancelledAt(nextVal);
                    if (nextVal && deciding && selectedCode) {
                      const nextIso = safeBeijingDatetimeIso(nextVal);
                      const lead = nextIso
                        ? computeLeadMinutes(deciding, nextIso)
                        : null;
                      if (lead !== null) {
                        if (isTeacherCancelOutcomeCode(selectedCode)) {
                          const derived = deriveTeacherCancelOutcomeCode(lead);
                          setSelectedCode(derived);
                          setDecisionKind("不扣");
                        } else if (isStudentCancelOutcomeCode(selectedCode)) {
                          const derived = deriveStudentCancelOutcomeCode(lead);
                          setSelectedCode(derived);
                          setDecisionKind(
                            derived === "pre_student_cancel_lt_3h" ? "扣课" : "不扣",
                          );
                          if (derived !== "pre_student_cancel_lt_3h") {
                            setWaiverMode("none");
                          }
                        }
                      }
                    }
                  }}
                />
              </Field>
            )}
            {timed && (
              <Field
                label="核实分钟数"
                required
                error={minuteError || undefined}
                hint={
                  effectiveCode === "completed_teacher_late"
                    ? "1~9 分钟归类完课-老师迟到（≥10 分钟应选课中-老师缺席）"
                    : effectiveCode === "completed_teacher_early"
                      ? "1~4 分钟归类完课-老师早退（≥5 分钟应选课中-老师早退）"
                      : "≥5 分钟归类课中-老师早退（返还学员课时，老师不计薪）"
                }
              >
                <input
                  type="number"
                  min="0"
                  value={delay}
                  onChange={(e) => setDelay(e.target.value)}
                />
              </Field>
            )}
            {meta && (
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone={meta.tone}>一级：{meta.primary}</Badge>
                <Badge tone={meta.tone}>二级：{meta.subLabel}</Badge>
                {effectiveCategory && (
                  <Badge tone="neutral">
                    业务分类：{LESSON_CANCEL_CATEGORY_META[effectiveCategory].label}
                  </Badge>
                )}
                {meta.autoCompensate && (
                  <Badge tone="success">
                    将自动补偿 +{plannedUnits} 课时
                  </Badge>
                )}
              </div>
            )}
            {showsWaiverCard && entitlement && (
              <StudentWaiverCard
                scenario={
                  effectiveCode === "pre_student_cancel_gt_3h"
                    ? "over_3h"
                    : effectiveCode === "in_student_absent"
                      ? "student_absent"
                      : effectiveCode === "in_both_absent"
                        ? "both_absent"
                        : "within_3h"
                }
                entitlement={entitlement}
                plannedUnits={plannedUnits}
                waiverMode={waiverMode}
                canExtraWaive={canExtraWaive}
                onChange={(next) => {
                  setWaiverMode(next);
                  if (
                    effectiveCode === "in_student_absent" ||
                    effectiveCode === "in_both_absent"
                  ) {
                    setDecisionKind(next !== "none" ? "不扣" : "缺席");
                  }
                }}
              />
            )}
            {allowsCreditChoice && (
              <Field label="课时处理">
                <Select
                  value={finalDecision === "不扣" ? "不扣" : "扣课"}
                  onValueChange={(v) =>
                    setDecisionKind(v === "不扣" ? "不扣" : "扣课")
                  }
                >
                  <option value="扣课">扣课</option>
                  <option value="不扣">不扣</option>
                </Select>
              </Field>
            )}
            {effectiveCode && finalDecision !== "不扣" && (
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
            {effectiveCode && (
              <p>
                {finalDecision === "不扣" ? "本节不扣课" : "本节扣课"} · 当前余额{" "}
                {balance ?? "—"} 课时
                {projectedBalance !== undefined &&
                  (finalDecision === "不扣" || Number(units) > 0) &&
                  `，处理后 ${projectedBalance} 课时${meta?.autoCompensate ? `（含自动补偿 +${plannedUnits} 课时）` : ""}`}
              </p>
            )}
            <Field
              label={creditOnly ? "课时处理说明" : "核实依据"}
              required={
                !creditOnly ||
                (finalDecision === "不扣" && effectiveWaiverMode === "none")
              }
            >
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  creditOnly
                    ? "免扣或特批请填写原因"
                    : "例如：老师未到场，已与学员确认"
                }
              />
            </Field>
          </div>
        )}
      </Drawer>

      <Modal
        open={isAccountLink && !!activeLesson && can("classin_account.link")}
        onClose={onClose}
        title="关联学员账号"
        footer={
          <>
            <Button disabled={saving} onClick={onClose}>取消</Button>
            <Button
              variant="primary"
              disabled={
                saving ||
                preview ||
                !linkStudent ||
                !can("classin_account.link")
              }
              onClick={async () => {
                if (!activeLesson || !linkStudent || saving) return;
                setSaving(true);
                try {
                  await run(
                    {
                      type: "lesson.link",
                      id: activeLesson.id,
                      studentId: linkStudent,
                    },
                    onClose,
                  );
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? "关联中…" : "确认关联"}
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
