import { RemainingCreditsField } from "./RemainingCreditsField";
import { schedulingBookingIssue, teacherSchedulingAccountIssue, teacherTeamMatchIssue } from "@crazytalk/shared";
import { SchedulingAccountNotice, TeacherSchedulingAccountNotice } from "./SchedulingAccountNotice";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDemo } from "@crazytalk/shared/react";
import {
  BOOKING_OVERRIDE_PERMISSION,
  DEMO_TODAY,
  evaluateBookingTimeRule,
  evaluateTeacherSlotLock,
  expandTeacherFixedRemainingSlots,
  isAvailable,
  getScheduleCredits,
  resolveEffectiveActorAccountId,
  scheduleUnits,
  schedulingNow,
  matchesScheduleWindow,
  studentMaterials,
  type ScheduleIntent,
} from "@crazytalk/shared";
import { Avatar, Button, Field, Modal, SearchInput, Select, useToast } from "@crazytalk/ui";
import { FlexStudentCalendar } from "./FlexStudentCalendar";

type Time = { date: string; time: string };
export function CustomSchedulingPanel({
  studentId: initialStudent,
  teacherId,
  defaultKind = "固定课",
  initialTime,
  initialTimes = [],
  startDate = DEMO_TODAY,
  onDirtyChange,
  onBusyChange,
  onStageChange,
  onClose,
  onComplete,
}: {
  studentId: string;
  teacherId?: string;
  defaultKind?: "固定课" | "临时课";
  initialTime?: Time;
  initialTimes?: Time[];
  startDate?: string;
  onDirtyChange: (dirty: boolean) => void;
  onBusyChange: (busy: boolean) => void;
  onStageChange: (stage: "setup" | "preview") => void;
  onClose: () => void;
  onComplete: (studentId: string, count: number, teachers: string) => void;
}) {
  const { data, can, preview, act, roleId, accountId } = useDemo();
  const canOverrideBooking = can(BOOKING_OVERRIDE_PERMISSION);
  const actorAccountId = resolveEffectiveActorAccountId(data, roleId, accountId);
  const [studentId, setStudent] = useState(initialStudent);
  const student = data.students.find((s) => s.id === studentId);
  const teacher = data.teachers.find((t) => t.id === teacherId);
  const toast = useToast();
  const [savingMaterials, setSavingMaterials] = useState(false);
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(30);
  const [time, setTime] = useState(initialTime);
  const [pickedTimes, setPickedTimes] = useState(initialTimes);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [duration, setDuration] = useState(25);
  const [adjusting, setAdjusting] = useState(false);
  const [manualUnits, setManualUnits] = useState("");
  const teacherReview = !!teacher && !!student && !adjusting;
  const [repeatWeeks, setRepeatWeeks] = useState(1);
  const [lessonKind, setLessonKind] = useState<"固定课" | "临时课">(defaultKind);
  const [fillRemaining, setFillRemaining] = useState(false);
  const [removedSlotKeys, setRemovedSlotKeys] = useState<string[]>([]);
  const books = student ? studentMaterials(data, student) : [];
  const [materialId, setMaterialId] = useState(() => books[0]?.id ?? "");
  const [bindingBookId, setBindingBookId] = useState("");
  const [bindingBookBusy, setBindingBookBusy] = useState(false);
  const enabledBooks = useMemo(
    () => data.catalog.filter((c) => c.type === "教材" && c.enabled),
    [data.catalog],
  );
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<(() => void) | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const setBusyState = useCallback(
    (value: boolean) => {
      setBusy(value);
      onBusyChange(value);
    },
    [onBusyChange],
  );
  const [nowMs, setNowMs] = useState(() => schedulingNow());
  useEffect(() => {
    setNowMs(schedulingNow());
    const timer = window.setInterval(() => setNowMs(schedulingNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  const setDirtyState = useCallback(
    (value: boolean) => {
      setDirty(value);
      onDirtyChange(value);
    },
    [onDirtyChange],
  );
  function change(action: () => void) {
    if (busy) return;
    const apply = () => {
      setTime(undefined);
      setPickedTimes([]);
      setFillRemaining(false);
      setRemovedSlotKeys([]);
      action();
    };
    const commit = () => {
      apply();
      setRevision(v => v + 1);
      setDirtyState(false);
    };
    if (dirty) setPending(() => commit);
    else commit();
  }
  function selectStudent(id: string) {
    setPickerOpen(false);
    setAdjusting(false);
    setFillRemaining(false);
    setRemovedSlotKeys([]);
    setStudent(id);
    const next = data.students.find((s) => s.id === id)!;
    const common = studentMaterials(data, next)
        .filter((c) => !teacher || teacher.materialIds?.includes(c.id));
    if (id !== studentId || !common.some(c => materialId === c.id))
      setMaterialId(common[0]?.id ?? "");
  }
  const intent = useMemo<ScheduleIntent>(
    () => ({
      mode: "flex",
      startDate: time?.date || startDate,
      weeks: repeatWeeks,
      duration,
      frequency: student?.scheduleIntent?.frequency || 1,
      windows: student?.scheduleIntent?.windows || [],
      materialIds: materialId ? [materialId] : [],
    }),
    [
      time,
      startDate,
      repeatWeeks,
      duration,
      student?.scheduleIntent,
      materialId,
    ],
  );
  const choosingStudent = !!teacher && pickerOpen;
  const units = scheduleUnits(duration, Number(manualUnits) || undefined);
  const teacherCredits = useMemo(
    () =>
      teacherReview && student
        ? getScheduleCredits(data, student.id, 0, units ?? NaN)
        : null,
    [teacherReview, student, data, units],
  );
  const expansion = useMemo(() => {
    if (
      !teacherReview ||
      !fillRemaining ||
      lessonKind !== "固定课" ||
      !teacher ||
      !student ||
      !units ||
      units <= 0
    ) {
      return null;
    }
    return expandTeacherFixedRemainingSlots(data, {
      teacherId: teacher.id,
      studentId: student.id,
      baseSlots: pickedTimes,
      duration,
      unitsPerLesson: units,
      nowMs,
      canOverrideBaseSlots: canOverrideBooking,
      actorAccountId,
    });
  }, [
    teacherReview,
    fillRemaining,
    lessonKind,
    teacher,
    student,
    units,
    data,
    pickedTimes,
    duration,
    nowMs,
    canOverrideBooking,
    actorAccountId,
  ]);
  const reviewTimes = useMemo(() => {
    const source = expansion ? expansion.slots : pickedTimes;
    if (!removedSlotKeys.length) return source;
    const removed = new Set(removedSlotKeys);
    return source.filter((s) => !removed.has(`${s.date}/${s.time}`));
  }, [expansion, pickedTimes, removedSlotKeys]);
  const teacherFillRemaining = useMemo(() => {
    if (!teacherReview || !teacher || !student || lessonKind !== "固定课") {
      return undefined;
    }
    const affordableLessons =
      teacherCredits && !teacherCredits.error
        ? teacherCredits.affordableLessons
        : 0;
    const canEnable = Boolean(
      teacherCredits &&
        !teacherCredits.error &&
        affordableLessons > pickedTimes.length,
    );
    let disabledHint = "";
    if (!fillRemaining && !canEnable && teacherCredits) {
      if (teacherCredits.error) {
        disabledHint = teacherCredits.error;
      } else if (units && units > 0) {
        const usedNow = pickedTimes.length * units;
        const leftover = Math.max(
          0,
          Number((teacherCredits.available - usedNow).toFixed(8)),
        );
        disabledHint =
          leftover > 0 && leftover < units
            ? `剩余 ${leftover} 课时不足以再约一节（需 ${units} 课时）`
            : "当前已选时段已用完剩余可用课时";
      }
    }
    return {
      available: true,
      active: fillRemaining,
      canEnable,
      disabledHint,
      affordableLessons,
      expansion,
      onToggle: () => {
        setFillRemaining((prev) => !prev);
        setRemovedSlotKeys([]);
      },
      onRemoveSlot: (slotDate: string, slotTime: string) => {
        const key = `${slotDate}/${slotTime}`;
        setRemovedSlotKeys((prev) => (prev.includes(key) ? prev : [...prev, key]));
      },
      onRemoveSlots: (items: { date: string; time: string }[]) => {
        const nextKeys = items.map((item) => `${item.date}/${item.time}`);
        setRemovedSlotKeys((prev) => [...new Set([...prev, ...nextKeys])]);
      },
    };
  }, [
    teacherReview,
    teacher,
    student,
    lessonKind,
    teacherCredits,
    pickedTimes.length,
    fillRemaining,
    units,
    expansion,
  ]);
  const candidates = useMemo(() => {
    if (!choosingStudent || !teacher) return [];
    return data.students
      .filter(s => !["停课", "结课", "退费"].includes(s.status) &&
        `${s.name} ${s.id}`.toLowerCase().includes(query.toLowerCase()))
      .flatMap(s => {
        if (schedulingBookingIssue(data, s.id, [teacher.id])) return [];
        if (teacherTeamMatchIssue(data, s, teacher)) return [];
        const common = studentMaterials(data, s).filter(c => teacher.materialIds?.includes(c.id));
        if (!common.length) return [];
        const credits = getScheduleCredits(data, s.id, pickedTimes.length, units ?? NaN);
        if (credits.available <= 0 || credits.error) return [];
        if (
          pickedTimes.some(
            (slot) =>
              evaluateBookingTimeRule(data, {
                teacherId: teacher.id,
                date: slot.date,
                time: slot.time,
                nowMs,
                canOverride: canOverrideBooking,
              }).blocked ||
              evaluateTeacherSlotLock(data, {
                teacherId: teacher.id,
                date: slot.date,
                time: slot.time,
                duration,
                actorAccountId,
              }).blocked ||
              isAvailable(
                data,
                teacher.id,
                slot.date,
                slot.time,
                duration,
                s.id,
                undefined,
                false,
                true,
              ).length,
          )
        )
          return [];

        const intent = s.scheduleIntent;
        const matches = intent?.windows.length
          ? pickedTimes.filter(slot => matchesScheduleWindow(slot, duration, intent)).length : 0;
        return [{ student: s, common, available: credits.available, matches, hasIntent: !!intent?.windows.length }];
      })
      .sort((a, b) => b.matches - a.matches || Number(b.hasIntent) - Number(a.hasIntent));
  }, [choosingStudent, teacher, pickedTimes, data, query, duration, units, nowMs, canOverrideBooking, actorAccountId]);
  return (
    <div className="stack">
      {teacher && <TeacherSchedulingAccountNotice key={teacher.id} teacher={teacher}/>}
      {student && (
        <SchedulingAccountNotice key={student.id} student={student} />
      )}
      {student && !teacher && data.teachers.filter(t=>t.status==="在职" && !t.offboarding && !teacherTeamMatchIssue(data, student, t) && teacherSchedulingAccountIssue(t) && t.materialIds?.includes(materialId)).map(t=><div key={t.id} className="stack"><button className="flex-teacher-choice" disabled>{t.name} · 未绑定 ClassIn</button><TeacherSchedulingAccountNotice teacher={t}/></div>)}
      {!teacherReview && <fieldset
        disabled={busy || preview || !can("schedule.create")}
        className="schedule-custom-settings"
      >
        {!teacher && <h4>基础信息</h4>}
        <div className={teacher ? "row wrap schedule-teacher-fields" : "form-grid intent-settings-grid"}>
          {student && !teacher && <RemainingCreditsField studentId={student.id} />}
          {student && !teacher && (
            <Field
              label="上课教材"
              hint={books.length ? undefined : "尚未绑定教材，可在此直接绑定"}
            >
              {books.length ? (
                <input
                  aria-label="上课教材"
                  disabled
                  value={books.find((b) => b.id === materialId)?.name || books[0].name}
                />
              ) : (
                <div className="row">
                  <Select
                    aria-label="绑定学习教材"
                    searchable
                    value={bindingBookId}
                    onValueChange={setBindingBookId}
                  >
                    <option value="">请选择要绑定的教材</option>
                    {enabledBooks.map((book) => (
                      <option key={book.id} value={book.id}>
                        {book.name}
                      </option>
                    ))}
                  </Select>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!bindingBookId || bindingBookBusy || busy}
                    loading={bindingBookBusy}
                    onClick={async () => {
                      if (!bindingBookId || !student) return;
                      setBindingBookBusy(true);
                      try {
                        await act({
                          type: "student.details.update",
                          id: student.id,
                          patch: { materialIds: [bindingBookId] },
                          expected: { materialIds: student.materialIds },
                        });
                        change(() => setMaterialId(bindingBookId));
                        toast("已为学员绑定教材");
                      } catch (cause) {
                        toast(cause instanceof Error ? cause.message : "绑定教材失败", { tone: "error" });
                      } finally {
                        setBindingBookBusy(false);
                      }
                    }}
                  >
                    绑定教材
                  </Button>
                </div>
              )}
            </Field>
          )}
          <Field label="课程类型">
            <Select
              aria-label="课程类型"
              value={lessonKind}
              onValueChange={(value) => {
                const nextKind = value === "临时课" ? "临时课" : "固定课";
                setLessonKind(nextKind);
                if (nextKind === "临时课") {
                  setFillRemaining(false);
                  setRemovedSlotKeys([]);
                }
              }}
            >
              <option value="固定课">固定课</option>
              <option value="临时课">临时课</option>
            </Select>
          </Field>
          <Field label="每节时长">
            <Select
              value={duration}
              onValueChange={(value) =>
                change(() => { setDuration(Number(value)); setManualUnits(""); })
              }
            >
              {[25, 50, 55, 120].map((n) => (
                <option key={n} value={n}>
                  {n} 分钟
                </option>
              ))}
            </Select>
          </Field>
          {teacher && scheduleUnits(duration) === undefined && <Field label="每节预计扣课数" required><input type="number" min="0.01" step="any" value={manualUnits} onChange={e => setManualUnits(e.target.value)} /></Field>}
          {!teacher && <Field label="重复安排">
            <Select
              value={repeatWeeks}
              onValueChange={(value) =>
                change(() => setRepeatWeeks(Number(value)))
              }
            >
              {[1, 2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n === 1 ? "仅选中日期" : `每周重复，共 ${n} 周`}
                </option>
              ))}
            </Select>
          </Field>}
          {teacher && <Field label="可授教材">
            <Select multiple checkboxOptions size="form" searchable value={teacher.materialIds || []}
              placeholder="请选择可授教材"
              disabled={busy || savingMaterials || preview || !can("teacher.edit")}
              onValueChange={ids => {
                const removesSelected = !!student && !!materialId && !ids.includes(materialId);
                const save = async () => {
                  setSavingMaterials(true);
                  try {
                    await act({type: "teacher.save", teacher: {...teacher, materialIds: ids}});
                    if (removesSelected) {
                      setMaterialId("");
                      setTime(undefined);
                      setPickedTimes([]);
                      setRevision(v => v + 1);
                      setDirtyState(false);
                    }
                  } catch (error) {
                    toast(error instanceof Error ? error.message : "可授教材保存失败", {tone: "error"});
                  } finally {
                    setSavingMaterials(false);
                  }
                };
                if (dirty && removesSelected) setPending(() => save);
                else void save();
              }}>
              {data.catalog.filter(c => c.type === "教材" && (c.enabled || teacher.materialIds?.includes(c.id))).map(c =>
                <option key={c.id} value={c.id}>{c.name}{c.enabled ? "" : "（已停用）"}</option>
              )}
            </Select>
          </Field>}
        </div>
        {student && !materialId && (
          <p role="alert">
            请选择上课教材；未登记教材时请通过学员的编辑资料补充。
          </p>
        )}
      </fieldset>}
      {teacherReview && student && teacher && <>
        <div className="row wrap schedule-review-fields">
          <Field label="教材">
            <Select size="form" searchable={false} value={materialId} onValueChange={setMaterialId}
              disabled={busy || preview || !can("schedule.create")}>
              {studentMaterials(data, student).filter(c => teacher.materialIds?.includes(c.id)).map(c =>
                <option key={c.id} value={c.id}>{c.name}</option>
              )}
            </Select>
          </Field>
          <Field label="课程类型">
            <Select
              aria-label="课程类型"
              value={lessonKind}
              disabled={busy || preview || !can("schedule.create")}
              onValueChange={(value) => {
                const nextKind = value === "临时课" ? "临时课" : "固定课";
                setLessonKind(nextKind);
                if (nextKind === "临时课") {
                  setFillRemaining(false);
                  setRemovedSlotKeys([]);
                }
              }}
            >
              <option value="固定课">固定课</option>
              <option value="临时课">临时课</option>
            </Select>
          </Field>
          <Field label="学员">
            <div className="row">
              <input disabled value={student.name}/>
              <Button size="sm" variant="ghost" disabled={busy || preview} onClick={() => {
                setPickerOpen(true);
                setQuery("");
                setVisibleCount(30);
              }}>更换学员</Button>
            </div>
          </Field>
        </div>
      </>}
      <div className={teacher ? "schedule-custom-layout" : ""}>
        <div>
          {(!student || !!materialId) && (
            <FlexStudentCalendar
              key={`${studentId}-${adjusting}-${revision}`}
              studentId={adjusting ? "" : studentId}
              teacherUnits={teacher ? units : undefined}
              onAdjustTeacherTimes={
                teacherReview
                  ? () => {
                      setFillRemaining(false);
                      setRemovedSlotKeys([]);
                      setAdjusting(true);
                    }
                  : undefined
              }
              teacherId={teacherId}
              initialTime={time}
              initialTimes={teacherReview ? reviewTimes : pickedTimes}
              teacherFillRemaining={teacherFillRemaining}
              onConfirmTimes={(slots) => {
                setTime(slots[0]);
                setPickedTimes(slots);
                setPickerOpen(true);
                setQuery("");
                setVisibleCount(30);
              }}
              intent={intent}
              lessonKind={lessonKind}
              repeatWeeks={repeatWeeks}
              onDirtyChange={setDirtyState}
              onBusyChange={setBusyState}
              onStageChange={onStageChange}
              onClose={onClose}
              onComplete={(count, names) => onComplete(studentId, count, names)}
            />
          )}
        </div>
        {teacher && time && choosingStudent && (
          <Modal open width={720} title="选择学员" description={`已选 ${pickedTimes.length} 个时段${units ? ` · 共需 ${units * pickedTimes.length} 课时` : ""}`} onClose={() => setPickerOpen(false)}>
            <div className="schedule-student-options stack">
            <SearchInput
              label="搜索待排学员"
              placeholder="搜索学员姓名或 ID"
              value={query}
              onChange={value => { setQuery(value); setVisibleCount(30); }}
            />
            <div className="schedule-student-cards" role="radiogroup" aria-label="可排课学员">
              {candidates.slice(0, visibleCount).map(({ student: s, common, available, matches, hasIntent }) => (
                <label key={s.id} className="schedule-student-card">
                  <Avatar name={s.name} size={40}/>
                  <span className="schedule-student-info">
                    <span className="schedule-student-line">
                      <strong>{s.name}</strong>
                      <small>ID {s.id}</small>
                      <span className="schedule-student-match" data-match={matches === pickedTimes.length ? "full" : matches ? "partial" : "none"}>
                        {matches ? (pickedTimes.length === 1 ? "符合意向时间" : `${matches}/${pickedTimes.length} 时段符合意向`) : hasIntent ? "与意向时间不符" : "未登记意向"}
                      </span>
                    </span>
                    <span className="schedule-student-details">
                      <span><small>待排课时</small> {available} 课时</span>
                      <span><small>共同教材</small> {common.map(c => c.name).join("、")}</span>
                    </span>
                  </span>
                  <input type="radio" name="schedule-student" value={s.id}
                    disabled={busy || preview || !can("schedule.create")}
                    onChange={() => selectStudent(s.id)} />
                </label>
              ))}
            </div>
            {candidates.length > visibleCount && (
              <Button onClick={() => setVisibleCount((n) => n + 30)}>
                显示更多学员
              </Button>
            )}
            {!candidates.length && (() => {
              const blockedSlot =
                teacher
                  ? pickedTimes
                      .map((slot) => {
                        const timeRule = evaluateBookingTimeRule(data, {
                          teacherId: teacher.id,
                          date: slot.date,
                          time: slot.time,
                          nowMs,
                          canOverride: canOverrideBooking,
                        });
                        if (timeRule.blocked) return timeRule.blockReason;
                        const lockEval = evaluateTeacherSlotLock(data, {
                          teacherId: teacher.id,
                          date: slot.date,
                          time: slot.time,
                          duration,
                          actorAccountId,
                        });
                        return lockEval.blocked ? lockEval.blockReason : "";
                      })
                      .find(Boolean)
                  : undefined;
              return (
                <p className="muted">
                  {blockedSlot
                    ? blockedSlot
                    : query
                      ? "没有找到匹配的待排学员"
                      : "当前时段暂无可排课的学员"}
                </p>
              );
            })()}
            </div>
          </Modal>
        )}
      </div>
      {(!student || !materialId) && (
        <Button onClick={onClose}>返回概况</Button>
      )}
      {pending && (
        <Modal open title="放弃当前排课草稿？" onClose={() => setPending(null)}>
          <p>修改学员、教材、时长或重复周期会清空当前未提交课次。</p>
          <div className="row">
            <Button onClick={() => setPending(null)}>继续编辑</Button>
            <Button
              variant="primary"
              onClick={() => {
                pending();
                setPending(null);
              }}
            >
              放弃草稿并修改
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
