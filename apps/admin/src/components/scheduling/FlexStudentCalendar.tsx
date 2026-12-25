import { ScheduleTeacherPicker } from "./ScheduleTeacherPicker";
import { BookingRuleConfirmModal } from "./BookingRuleConfirmModal";
import { schedulingBookingIssue, teacherSchedulingAccountIssue } from "@crazytalk/shared";
import { TeacherSchedulingAccountNotice } from "./SchedulingAccountNotice";
import {
  addDays,
  BOOKING_CUTOFF_MS,
  BOOKING_NEAR_TERM_MS,
  BOOKING_OVERRIDE_PERMISSION,
  bookingSlotStartMs,
  buildFirstActiveLessonTimeMap,
  compareTeacherFit,
  DEMO_TODAY,
  evaluateBookingTimeRule,
  evaluateBookingTimeRulesForSlots,
  evaluateTeacherSlotLock,
  evaluateTeacherSlotLocksForSlots,
  expandStudentCustomFixedRemainingSlots,
  getScheduleCredits,
  getStudentScheduleProgress,
  isAvailable,
  matchesScheduleWindow,
  materialMatchIssue,
  minutes,
  resolveEffectiveActorAccountId,
  scheduleUnits,
  schedulingNow,
  studentMaterials,
  studentOrganization,
  teacherFit,
  teacherTeamMatchIssue,
  type BookingBatchRuleSummary,
  type ScheduleIntent,
  type TeacherFixedExpansionResult,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import { Badge, Button, Tabs, useToast } from "@crazytalk/ui";
import { ChevronLeft,ChevronRight } from "lucide-react";
import { useEffect,useLayoutEffect,useMemo,useRef,useState } from "react";
import ClassInOperationFeedback from "../ClassInOperationFeedback";
import { StudentLessonDrawer } from "../StudentLessonDrawer";
import ClassInBookingPreview from "./ClassInBookingPreview";
import { useScheduleCredits } from "./useScheduleCredits";
type Slot = { date: string; time: string; teacherId: string; material: string };

const days = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const dayOf = (d: string) => new Date(`${d}T12:00:00+08:00`).getUTCDay();
const calendarWeekStart = (d: string) => addDays(d, -((dayOf(d) + 6) % 7));
const clock = (n: number) =>
  `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
export function FlexStudentCalendar({
  studentId,
  teacherId,
  initialTime,
  initialTimes = [],
  onConfirmTimes,
  onAdjustTeacherTimes,
  teacherFillRemaining,
  teacherUnits,
  lessonKind,
  repeatWeeks = 1,
  intent,
  onComplete,
  onDirtyChange,
  onBusyChange,
  onClose,
  onStageChange,
}: {
  teacherId?: string;
  onAdjustTeacherTimes?: () => void;
  teacherFillRemaining?: {
    available: boolean;
    active: boolean;
    canEnable: boolean;
    disabledHint: string;
    affordableLessons: number;
    expansion: TeacherFixedExpansionResult | null;
    onToggle: () => void;
    onRemoveSlot: (date: string, time: string) => void;
    onRemoveSlots?: (items: { date: string; time: string }[]) => void;
  };
  teacherUnits?: number;
  lessonKind?: "固定课" | "临时课";
  initialTime?: {date: string; time: string};
  initialTimes?: {date: string; time: string}[];
  onConfirmTimes?: (slots: {date: string; time: string}[]) => void;
  repeatWeeks?: number;
  onClose?: () => void;
  onStageChange?: (stage: "setup" | "preview") => void;
  onDirtyChange?: (dirty: boolean) => void;
  onBusyChange?: (busy: boolean) => void;
  onComplete?: (count: number, teacherNames: string) => void;
  studentId: string;
  intent: ScheduleIntent;
}) {
  const { data, act, can, preview, roleId, accountId } = useDemo();
  const toast = useToast();
  const canOverrideBooking = can(BOOKING_OVERRIDE_PERMISSION);
  const actorAccountId = resolveEffectiveActorAccountId(data, roleId, accountId);
  const [nowMs, setNowMs] = useState(schedulingNow);
  useEffect(() => {
    setNowMs(schedulingNow());
    const timer = window.setInterval(() => setNowMs(schedulingNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const firstActiveLessonTimeMap = useMemo(
    () =>
      buildFirstActiveLessonTimeMap(data.lessons, data.teacherFirstLessonTimes),
    [data.lessons, data.teacherFirstLessonTimes],
  );
  const slotRuleFor = (
    tid: string,
    date: string,
    time: string,
    refNow = nowMs,
  ) =>
    evaluateBookingTimeRule(data, {
      teacherId: tid,
      date,
      time,
      nowMs: refNow,
      canOverride: canOverrideBooking,
      firstLessonTimeOverride:
        firstActiveLessonTimeMap.get(`${tid}|${date}`) ?? null,
    });
  const slotLockFor = (tid: string, date: string, time: string) =>
    evaluateTeacherSlotLock(data, {
      teacherId: tid,
      date,
      time,
      duration: intent.duration,
      actorAccountId,
    });
  const [ruleConfirmSummary, setRuleConfirmSummary] =
    useState<BookingBatchRuleSummary | null>(null);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const student = data.students.find(s=>s.id===studentId);
  const progress = getStudentScheduleProgress(data, studentId, intent);
  const [week, setWeek] = useState(
    calendarWeekStart(initialTime?.date || (intent.startDate < DEMO_TODAY ? DEMO_TODAY : intent.startDate)),
  );
  const [editableSlots, setSlots] = useState<Slot[]>([]);
  const [viewedLesson, setViewedLesson] = useState<string | null>(null);
  const material = student ? studentMaterials(data, student).find(book => !intent.materialIds || book.id === intent.materialIds[0])?.name ?? "" : "";
  const teacherReview = !!onAdjustTeacherTimes;
  const effectiveLessonKind = lessonKind ?? (repeatWeeks > 1 ? "固定课" : "临时课");
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedTimes, setSelectedTimes] = useState<{date: string; time: string}[]>(!teacherReview && initialTimes.length > (studentId ? 1 : 0) ? initialTimes : !studentId && initialTime ? [initialTime] : []);
  const [reviewing, setReviewing] = useState(teacherReview);
  const [reviewView, setReviewView] = useState<"calendar" | "list">("calendar");
  const [showAllSkipped, setShowAllSkipped] = useState(false);
  const [manualUnits, setManualUnits] = useState("");
  const [studentFillRemaining, setStudentFillRemaining] = useState(false);
  const [removedExpandedKeys, setRemovedExpandedKeys] = useState<string[]>([]);
  useEffect(() => {
    setManualUnits("");
  }, [intent.duration, studentId]);
  useEffect(() => {
    if (!teacherReview) {
      setReviewView("calendar");
      setShowAllSkipped(false);
    }
  }, [teacherReview]);
  useEffect(() => {
    if (!reviewing || effectiveLessonKind !== "固定课") {
      setStudentFillRemaining(false);
      setRemovedExpandedKeys([]);
      setShowAllSkipped(false);
    }
  }, [reviewing, effectiveLessonKind]);
  useEffect(() => {
    setShowAllSkipped(false);
  }, [teacherFillRemaining?.active, studentFillRemaining]);
  const effectiveUnits = scheduleUnits(
    intent.duration,
    teacherUnits ?? (manualUnits.trim() ? Number(manualUnits) : undefined),
  );
  const studentFillAvailable =
    !teacherReview && !!student && effectiveLessonKind === "固定课";
  const studentFillActive =
    studentFillAvailable && reviewing && studentFillRemaining;
  const studentBaseCredits = useMemo(
    () =>
      studentFillAvailable && studentId
        ? getScheduleCredits(data, studentId, 0, effectiveUnits ?? NaN)
        : null,
    [studentFillAvailable, studentId, data, effectiveUnits],
  );
  const studentBaseBookingIssue = useMemo(
    () =>
      studentFillAvailable && studentId
        ? schedulingBookingIssue(
            data,
            studentId,
            editableSlots.map((slot) => slot.teacherId),
          )
        : "",
    [studentFillAvailable, studentId, data, editableSlots],
  );
  const studentExpansion = useMemo(() => {
    if (
      !studentFillActive ||
      !studentId ||
      !editableSlots.length ||
      !effectiveUnits ||
      effectiveUnits <= 0 ||
      studentBaseBookingIssue
    ) {
      return null;
    }
    return expandStudentCustomFixedRemainingSlots(data, {
      studentId,
      baseSlots: editableSlots,
      duration: intent.duration,
      unitsPerLesson: effectiveUnits,
      nowMs,
      canOverrideBaseSlots: canOverrideBooking,
      actorAccountId,
    });
  }, [
    studentFillActive,
    studentId,
    editableSlots,
    effectiveUnits,
    studentBaseBookingIssue,
    data,
    intent.duration,
    nowMs,
    canOverrideBooking,
    actorAccountId,
  ]);
  const studentFillControl = useMemo(() => {
    if (!studentFillAvailable) return null;
    const creditsError = studentBaseBookingIssue || studentBaseCredits?.error || "";
    const affordableLessons =
      studentBaseCredits && !creditsError ? studentBaseCredits.affordableLessons : 0;
    const canEnable = Boolean(
      editableSlots.length > 0 &&
        studentBaseCredits &&
        !creditsError &&
        affordableLessons > editableSlots.length,
    );
    let disabledHint = "";
    if (!studentFillActive && !canEnable && editableSlots.length > 0) {
      if (creditsError) {
        disabledHint = creditsError;
      } else if (studentBaseCredits && effectiveUnits && effectiveUnits > 0) {
        const usedNow = editableSlots.length * effectiveUnits;
        const leftover = Math.max(
          0,
          Number((studentBaseCredits.available - usedNow).toFixed(8)),
        );
        disabledHint =
          leftover > 0 && leftover < effectiveUnits
            ? `剩余 ${leftover} 课时不足以再约一节（需 ${effectiveUnits} 课时）`
            : "当前已选时段已用完剩余可用课时";
      }
    }
    return {
      active: studentFillActive,
      canEnable,
      disabledHint,
      onToggle: () => {
        setRemovedExpandedKeys([]);
        if (!reviewing) {
          setStudentFillRemaining(true);
          setReviewing(true);
        } else {
          setStudentFillRemaining((prev) => !prev);
        }
      },
    };
  }, [
    studentFillAvailable,
    studentBaseBookingIssue,
    studentBaseCredits,
    editableSlots.length,
    studentFillActive,
    effectiveUnits,
    reviewing,
  ]);
  const slots = useMemo(() => {
    if (teacherReview && teacherId) {
      return initialTimes.map((time) => ({ ...time, teacherId, material }));
    }
    if (studentFillActive && studentExpansion) {
      if (!removedExpandedKeys.length) return studentExpansion.slots;
      const removed = new Set(removedExpandedKeys);
      return studentExpansion.slots.filter(
        (s) => !removed.has(`${s.date}/${s.time}`),
      );
    }
    return editableSlots;
  }, [
    teacherReview,
    teacherId,
    initialTimes,
    material,
    studentFillActive,
    studentExpansion,
    removedExpandedKeys,
    editableSlots,
  ]);
  function removeStudentPreviewSlots(items: Slot[]) {
    const keys = new Set(items.map((item) => `${item.date}/${item.time}`));
    if (studentFillActive) {
      setRemovedExpandedKeys((prev) => [...new Set([...prev, ...keys])]);
    } else {
      setSlots((prev) =>
        prev.filter((item) => !keys.has(`${item.date}/${item.time}`)),
      );
    }
  }
  useEffect(() => { onStageChange?.(reviewing ? "preview" : "setup"); }, [reviewing, onStageChange]);
  useEffect(() => { onDirtyChange?.(slots.length > 0 || (selectedTimes.length > 0)); }, [slots.length, studentId, selectedTimes.length, onDirtyChange]);
  const [editor, setEditor] = useState<{
    date: string;
    time: string;
    index: number;
  } | null>(!teacherReview && initialTime && studentId ? {...initialTime, index: -1} : null);
  const [removeFollowing, setRemoveFollowing] = useState(false);
  useEffect(() => {
    setRemoveFollowing(false);
  }, [editor]);
  const [drag, setDrag] = useState<number | null>(null);
  const [hover, setHover] = useState("");
  const [error, setError] = useState("");
  const scroll = useRef<HTMLDivElement>(null);
  const [entrySlot] = useState(initialTime);
  const dates = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const lessons = data.lessons.filter(
    (l) => (teacherId ? l.teacherId === teacherId : l.studentId === studentId) && l.status !== "已取消",
  );
  const overlap = (
    date: string,
    time: string,
    other: { date: string; time: string; duration?: number },
    duration = intent.duration,
  ) =>
    date === other.date &&
    minutes(time) < minutes(other.time) + (other.duration ?? intent.duration) &&
    minutes(other.time) < minutes(time) + duration;
  const inIntent = (date: string, time: string) =>
    matchesScheduleWindow({ date, time }, intent.duration, intent);
  function structuralCandidates(date: string, time: string, ignore = -1, textbook = material) {
    if (
      (studentId && !!schedulingBookingIssue(data, studentId)) ||
      date < DEMO_TODAY ||
      bookingSlotStartMs(date, time) <= nowMs ||
      slots.some((s, i) => i !== ignore && overlap(date, time, s))
    )
      return [];
    const previous = new Set(
      lessons.filter((l) => l.status === "已完成").map((l) => l.teacherId),
    );
    const selected = new Set(slots.map((s) => s.teacherId));
    const studentOrg = student
      ? studentOrganization(data.accounts, student.owner, student.roster, student.ownerAccountId)
      : null;
    const isRecommended = (t: (typeof data.teachers)[number]) => {
      if (!student || !studentOrg) return false;
      const sameOrg =
        studentOrg.team !== "待分配" &&
        t.team === studentOrg.team;
      return sameOrg && !teacherFit(data, student, t).blocked.length;
    };
    return data.teachers
      .filter(
        (t) =>
          !teacherSchedulingAccountIssue(t) &&
          (!teacherId || t.id === teacherId) &&
          (!student || !teacherTeamMatchIssue(data, student, t)) &&
          (!student || !materialMatchIssue(data, student, t, textbook)) &&
          !isAvailable(
            data,
            t.id,
            date,
            time,
            intent.duration,
            studentId,
            undefined,
            false,
            true,
          ).length,
      )
      .sort(
        (a, b) =>
          Number(isRecommended(b)) - Number(isRecommended(a)) ||
          (student ? compareTeacherFit(data,student,a,b) : 0) ||
          Number(previous.has(b.id)) - Number(previous.has(a.id)) ||
          Number(selected.has(b.id)) - Number(selected.has(a.id)) ||
          a.name.localeCompare(b.name),
      );
  }
  function candidates(date: string, time: string, ignore = -1, textbook = material) {
    return structuralCandidates(date, time, ignore, textbook).filter(
      (t) =>
        !slotRuleFor(t.id, date, time).blocked &&
        !slotLockFor(t.id, date, time).blocked,
    );
  }
  const cellTimes = useMemo(() => {
    const result = new Map<string, string>();
    if (teacherReview) return result;
    for (const date of dates) {
      if (date < DEMO_TODAY) continue;
      for (let m = 0; m < 1440; m += 30) {
        const rowStart = clock(m);
        if (studentId && !teacherId && (
          lessons.some(lesson => overlap(date, rowStart, lesson, 30)) ||
          slots.some((slot, index) => index !== drag && overlap(date, rowStart, slot, 30))
        )) continue;
        if (m + intent.duration <= 1440 && candidates(date, rowStart, drag ?? -1).length) {
          result.set(`${date}/${rowStart}`, rowStart);
        }
      }
    }
    return result;
  }, [data, slots, week, drag, intent.duration, studentId, material, teacherId, teacherReview, nowMs, canOverrideBooking, firstActiveLessonTimeMap, actorAccountId]);
  const firstAvailable = cellTimes.size ? Math.min(...Array.from(cellTimes.values(), minutes)) : 0;
  const weekTimes = teacherReview ? slots.filter(s => calendarWeekStart(s.date) === week).map(s => minutes(s.time)) : [];
  const anchorTime = weekTimes.length ? Math.min(...weekTimes)
    : entrySlot && calendarWeekStart(entrySlot.date) === week ? minutes(entrySlot.time) : firstAvailable;
  function scrollToAvailable() {
    if (scroll.current) scroll.current.scrollTop = Math.max(0, (Math.floor(anchorTime / 30) - 1) * 48);
  }
  useLayoutEffect(scrollToAvailable, [week, anchorTime]);
  const selectingStudentTimes = !!teacherId && !studentId;
  const studentBatchSelected = !!student && !teacherId && multiSelect && selectedTimes.length > 0;
  const boxStart = useRef<{x: number; y: number} | null>(null);
  const suppressClick = useRef(false);
  const [box, setBox] = useState<{left:number; top:number; width:number; height:number} | null>(null);
  function pickTimes(times: typeof selectedTimes, toggle: boolean) {
    const teacher = data.teachers.find(t => t.id === teacherId);
    if (!data.catalog.some(c => c.type === "教材" && c.enabled && teacher?.materialIds?.includes(c.id))) {
      toast("请先设置老师的可授教材", {tone: "hint"});
      return;
    }
    const next = [...selectedTimes];
    for (const t of times) {
      const index = next.findIndex(s => s.date === t.date && s.time === t.time);
      if (index >= 0) {
        if (toggle) next.splice(index, 1);
      } else if (!next.some(s => overlap(t.date, t.time, s))) next.push(t);
      else if (toggle) toast("与已选时段重叠", {tone: "hint"});
    }
    if (!selectedTimes.length && next.length) toast("拖动鼠标可批量框选时段", {tone: "hint"});
    setSelectedTimes(next);
  }
  function pointerBox(event: React.PointerEvent<HTMLDivElement>) {
    const start = boxStart.current;
    if (!start) return null;
    const bounds = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - bounds.left, y = event.clientY - bounds.top;
    return {left: Math.min(start.x, x), top: Math.min(start.y, y), width: Math.abs(x-start.x), height: Math.abs(y-start.y)};
  }
  // A half-hour cell can contain both a course and the next selectable start time.
  function sharesCell(date: string, time: string, duration: number) {
    const start = minutes(time);
    const firstRow = clock(start - start % 30);
    const lastMinute = start + duration - 1;
    const lastRow = clock(lastMinute - lastMinute % 30);
    return [firstRow, lastRow].some(row => cellTimes.has(`${date}/${row}`));
  }
  function expandTimes(times: typeof selectedTimes, weeks: number) {
    return times.flatMap(t => Array.from({length: weeks}, (_, i) => ({
      date: addDays(t.date, i * 7), time: t.time,
    })));
  }
  const requestedTimes = !editor ? [] : editor.index >= 0 ? [editor]
    : expandTimes(selectedTimes.length ? selectedTimes : [editor], repeatWeeks);
  const [firstTime, ...otherTimes] = requestedTimes;
  const matchingIds = otherTimes.map(t => new Set(candidates(t.date, t.time, editor?.index).map(teacher => teacher.id)));
  const editingTeachers = editor && firstTime
    ? candidates(firstTime.date, firstTime.time, editor.index).filter(t => matchingIds.every(ids => ids.has(t.id)))
    : [];
  const editingTeacherIds = new Set(editingTeachers.map((t) => t.id));
  const structuralOtherIds = otherTimes.map(
    (t) =>
      new Set(
        structuralCandidates(t.date, t.time, editor?.index).map(
          (teacher) => teacher.id,
        ),
      ),
  );
  const blockedTeachersForEditor =
    editor && firstTime
      ? structuralCandidates(firstTime.date, firstTime.time, editor.index)
          .filter(
            (t) =>
              !editingTeacherIds.has(t.id) &&
              structuralOtherIds.every((ids) => ids.has(t.id)),
          )
          .map((t) => {
            const blockedLock = requestedTimes
              .map((rt) => slotLockFor(t.id, rt.date, rt.time))
              .find((ev) => ev.blocked);
            if (blockedLock) {
              return { teacher: t, reason: blockedLock.blockReason };
            }
            const blockedSlot = requestedTimes
              .map((rt) => slotRuleFor(t.id, rt.date, rt.time))
              .find((ev) => ev.blocked);
            return blockedSlot
              ? { teacher: t, reason: blockedSlot.blockReason }
              : null;
          })
          .filter(
            (item): item is { teacher: (typeof data.teachers)[number]; reason: string } =>
              Boolean(item),
          )
      : [];
  const teacherRuleBadgesForEditor = new Map<
    string,
    { label: string; tone: "warning" | "danger" | "info" }[]
  >();
  if (editor && requestedTimes.length) {
    for (const t of editingTeachers) {
      const evals = requestedTimes.map((rt) => slotRuleFor(t.id, rt.date, rt.time));
      const lockEvals = requestedTimes.map((rt) => slotLockFor(t.id, rt.date, rt.time));
      const badges: { label: string; tone: "warning" | "danger" | "info" }[] = [];
      if (lockEvals.some((ev) => ev.isAssignedToSelf)) {
        badges.push({ label: "专属已分配", tone: "info" });
      }
      if (evals.some((ev) => ev.within30m)) {
        badges.push({ label: "特批 · 课前30分钟内", tone: "danger" });
      }
      const preFirst = evals.find((ev) => ev.preFirstLesson);
      if (preFirst) {
        badges.push({
          label: `特批 · 早于首节 ${preFirst.firstLessonTime}`,
          tone: "danger",
        });
      }
      if (evals.some((ev) => ev.noLessonAfterCutoff)) {
        badges.push({ label: "特批 · 当日无课禁约", tone: "danger" });
      }
      if (evals.some((ev) => ev.nearTerm)) {
        badges.push({ label: "临近 · 2小时内", tone: "warning" });
      }
      if (badges.length) teacherRuleBadgesForEditor.set(t.id, badges);
    }
  }
  const editedSlot = editor && editor.index >= 0 ? slots[editor.index] : null;
  const followingSlotIndices = editedSlot
    ? slots.flatMap((s, i) =>
        i !== editor!.index &&
        s.date > editedSlot.date &&
        dayOf(s.date) === dayOf(editedSlot.date) &&
        s.time === editedSlot.time
          ? [i]
          : [],
      )
    : [];
  function choose(id: string) {
    if (!editor || !editingTeachers.some((t) => t.id === id)) return;
    const next = requestedTimes.map(({date, time}) => ({date, time, teacherId: id, material}));
    setSlots(editor.index < 0 ? [...slots, ...next] : slots.map((s, i) => i === editor.index ? next[0] : s));
    setSelectedTimes([]);
    setEditor(null);
    setError("");
  }
  function drop(date: string, time: string) {
    if (drag === null) return;
    const available = candidates(date, time, drag, slots[drag].material),
      old = slots[drag];
    if (!available.length) {
      setError("该时间不可排课，课程未移动。");
    } else if (available.some((t) => t.id === old.teacherId)) {
      setSlots(slots.map((s, i) => (i === drag ? { ...s, date, time } : s)));
      setError("已调整本节课程。");
    } else {
      setEditor({ date, time, index: drag });
      setError("原老师在目标时间不可用，请重新选择老师；选择前保留原安排。");
    }
    setDrag(null);
    setHover("");
  }
  const [scheduleRevision] = useState(() => data.students.find(s => s.id === studentId)?.scheduleRevision ?? 0);
  const credits = useScheduleCredits(
    studentId,
    intent.duration,
    slots.length,
    slots.map((s) => s.teacherId),
    teacherUnits,
    [manualUnits, setManualUnits],
  );
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => { onBusyChange?.(submitting); }, [submitting, onBusyChange]);
  const submitLock = useRef(false);
  async function executeSubmit(flags?: {
    nearTermAcknowledged?: boolean;
    overrideBookingRules?: boolean;
  }) {
    if (submitLock.current) return;
    submitLock.current = true; setSubmitting(true);
    try {
      if (!slots.length) return;
      const result = await act({
        type: "lesson.schedule",
        scheduleRevision,
        plannedUnits: credits.units,
        schedulingMode: "flex",
        kind: effectiveLessonKind,
        studentId,
        teacherId: slots[0].teacherId,
        slots,
        duration: intent.duration,
        material: slots[0].material,
        ...(flags?.nearTermAcknowledged ? { nearTermAcknowledged: true } : {}),
        ...(flags?.overrideBookingRules ? { overrideBookingRules: true } : {}),
      });
      if (!mounted.current) return;
      toast(result.message);
      setSlots([]);
      setStudentFillRemaining(false);
      setRemovedExpandedKeys([]);
      setEditor(null);
      setError("");
      onComplete?.(
        slots.length,
        [
          ...new Set(
            slots.map(
              (slot) =>
                data.teachers.find((teacher) => teacher.id === slot.teacherId)
                  ?.name || "未填写",
            ),
          ),
        ].join("、"),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "提交失败，请重试");
    } finally { submitLock.current = false; setSubmitting(false); }
  }
  function requestSubmit() {
    if (submitLock.current || !slots.length) return;
    const liveNow = schedulingNow();
    setNowMs(liveNow);
    const lockSummary = evaluateTeacherSlotLocksForSlots(data, slots, {
      duration: intent.duration,
      actorAccountId,
    });
    if (lockSummary.blockedItems.length > 0) {
      const first = lockSummary.blockedItems[0]!;
      const msg = `${first.date} ${first.time}：${first.evaluation.blockReason}`;
      setError(msg);
      toast(msg, { tone: "error" });
      return;
    }
    const summary = evaluateBookingTimeRulesForSlots(data, slots, {
      nowMs: liveNow,
      canOverride: canOverrideBooking,
    });
    if (summary.blockedItems.length > 0) {
      const first = summary.blockedItems[0]!;
      const msg = `${first.date} ${first.time}：${first.evaluation.blockReason}`;
      setError(msg);
      toast(msg, { tone: "error" });
      return;
    }
    if (summary.requiresConfirmation) {
      setRuleConfirmSummary(summary);
      return;
    }
    void executeSubmit();
  }
  const invalidSlots = useMemo(() => {
    const bookingBlocked = studentId ? !!schedulingBookingIssue(data, studentId) : false;
    const teacherById = new Map(data.teachers.map((t) => [t.id, t]));
    return slots.filter((s, i) => {
      if (
        bookingBlocked ||
        s.date < DEMO_TODAY ||
        slots.some((other, j) => j !== i && overlap(s.date, s.time, other))
      ) {
        return true;
      }
      const t = teacherById.get(s.teacherId);
      if (!t) return true;
      if (
        teacherSchedulingAccountIssue(t) ||
        (teacherId && t.id !== teacherId) ||
        (student && teacherTeamMatchIssue(data, student, t)) ||
        (student && materialMatchIssue(data, student, t, s.material))
      ) {
        return true;
      }
      if (
        slotRuleFor(t.id, s.date, s.time).blocked ||
        slotLockFor(t.id, s.date, s.time).blocked
      ) {
        return true;
      }
      return (
        isAvailable(
          data,
          t.id,
          s.date,
          s.time,
          intent.duration,
          studentId,
          undefined,
          false,
          true,
        ).length > 0
      );
    });
  }, [slots, studentId, data, teacherId, student, intent.duration, nowMs, canOverrideBooking, firstActiveLessonTimeMap, actorAccountId]);
  const hasInvalid = invalidSlots.length > 0;
  return (
    <section className="flex-student-calendar stack" aria-label={teacherReview ? "自定义排课预览" : "自定义排课日历"}>
      <ClassInOperationFeedback studentId={studentId}/>
      <StudentLessonDrawer lessonId={viewedLesson} onClose={() => setViewedLesson(null)}/>
      <div >
      <fieldset disabled={submitting} className="stack" style={{border:0,padding:0,margin:0,minWidth:0}}>
      <div hidden={reviewing && !teacherReview} className="stack">
      {student && !teacherId && <h4 className="custom-student-time-heading">排课</h4>}
      {student && !teacherReview && (
        <button type="button" role="switch" aria-checked={multiSelect} className="schedule-multiselect-switch"
          onClick={() => { setMultiSelect(!multiSelect); setSelectedTimes([]); }}>
          <span aria-hidden="true" />开启多选
        </button>
      )}
      <div className={`fixed-plan-week-nav schedule-week-navigation${teacherReview ? " schedule-review-navigation" : ""}`}>
        {(!teacherReview || reviewView === "calendar") && (
          <>
            <Button size="sm" aria-label="上一周" onClick={() => setWeek(addDays(week, -7))}><ChevronLeft size={18}/></Button>
            <strong>{week.replaceAll("-", "/")} - {addDays(week, 6).replaceAll("-", "/")}</strong>
            <Button size="sm" aria-label="下一周" onClick={() => setWeek(addDays(week, 7))}><ChevronRight size={18}/></Button>
            <Button size="sm" onClick={() => {
              const currentWeek = calendarWeekStart(DEMO_TODAY);
              if (week === currentWeek) scrollToAvailable();
              else setWeek(currentWeek);
            }}>本周</Button>
          </>
        )}
        {teacherReview && (
          <>
            <div className="schedule-review-view-toggle">
              <Tabs
                variant="segment"
                value={reviewView}
                onChange={(next) =>
                  setReviewView(next === "list" ? "list" : "calendar")
                }
                items={[
                  { value: "calendar", label: "周历" },
                  { value: "list", label: "课次清单", count: slots.length },
                ]}
              />
            </div>
            <strong className="schedule-review-summary">
              本次安排 {new Set(slots.map(slot => calendarWeekStart(slot.date))).size} 周，共 {slots.length} 节课待确认
            </strong>
          </>
        )}
      </div>
      {teacherReview && reviewView === "list" ? (
        <div className="schedule-lessons-scroll">
          <table>
            <thead>
              <tr>
                <th>序号</th>
                <th>日期</th>
                <th>星期</th>
                <th>时间段</th>
                <th>学员</th>
                <th>教材</th>
                <th>课程类型</th>
                <th>时长</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {slots.map((slot, i) => {
                const sameSlotFollowing = slots.filter(
                  (other) =>
                    other.date > slot.date &&
                    dayOf(other.date) === dayOf(slot.date) &&
                    other.time === slot.time,
                );
                return (
                <tr key={`${slot.date}-${slot.time}`}>
                  <td>{i + 1}</td>
                  <td>{slot.date}</td>
                  <td>{days[dayOf(slot.date)]}</td>
                  <td>
                    <div className="row wrap">
                      <span>{slot.time}–{clock(minutes(slot.time) + intent.duration)}</span>
                      {(() => {
                        const evalItem = slotRuleFor(slot.teacherId, slot.date, slot.time);
                        return (
                          <>
                            {evalItem.within30m && <Badge tone="danger">特批 · ≤30分钟</Badge>}
                            {evalItem.preFirstLesson && <Badge tone="danger">特批 · 首节前</Badge>}
                            {evalItem.noLessonAfterCutoff && <Badge tone="danger">特批 · 无课日</Badge>}
                            {evalItem.nearTerm && <Badge tone="warning">临近 · 2小时内</Badge>}
                          </>
                        );
                      })()}
                    </div>
                  </td>
                  <td>{student?.name}</td>
                  <td>{slot.material}</td>
                  <td>{lessonKind ?? "固定课"}</td>
                  <td>{intent.duration} 分钟</td>
                  <td>
                    <div className="row">
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={submitting || preview}
                        onClick={() => teacherFillRemaining?.onRemoveSlot(slot.date, slot.time)}
                      >
                        移除
                      </Button>
                      {sameSlotFollowing.length > 0 && teacherFillRemaining?.onRemoveSlots && (
                        <Button
                          size="xs"
                          variant="ghost"
                          disabled={submitting || preview}
                          onClick={() =>
                            teacherFillRemaining.onRemoveSlots?.([slot, ...sameSlotFollowing])
                          }
                        >
                          移除本节及后续
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
              {!slots.length && (
                <tr>
                  <td colSpan={9} className="muted">
                    已移除所有待确认课次，请点击「返回调整」或「恢复仅约已选时段」。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
      <>
      <div className="fixed-calendar-scroll" ref={scroll}>
        <div
          className="fixed-calendar"
          onPointerDown={event => {
            suppressClick.current = false;
            if (!selectingStudentTimes || preview || !can("schedule.create") || event.button !== 0 || event.pointerType !== "mouse") return;
            const cell = (event.target as HTMLElement).closest<HTMLButtonElement>(".flex-time-cell");
            if (!cell) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            boxStart.current = {x: event.clientX - bounds.left, y: event.clientY - bounds.top};
            cell.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            const rect = pointerBox(event);
            if (rect && (suppressClick.current || Math.max(rect.width, rect.height) > 4)) {
              suppressClick.current = true;
              setBox(rect);
            }
          }}
          onPointerUp={event => {
            const rect = pointerBox(event);
            if (rect && (suppressClick.current || Math.max(rect.width, rect.height) > 4)) {
              suppressClick.current = true;
              const grid = event.currentTarget;
              const bounds = grid.getBoundingClientRect();
              const times = Array.from(grid.querySelectorAll<HTMLElement>(".flex-time-cell.available")).filter(cell => {
                const r = cell.getBoundingClientRect();
                return r.right > bounds.left + rect.left && r.left < bounds.left + rect.left + rect.width &&
                  r.bottom > bounds.top + rect.top && r.top < bounds.top + rect.top + rect.height;
              }).map(cell => ({date: cell.dataset.date!, time: cell.dataset.time!}));
              if (times.length) pickTimes(times, false);
            }
            boxStart.current = null;
            setBox(null);
          }}
          onPointerCancel={() => {boxStart.current = null; setBox(null);}}
          onClickCapture={event => {
            if (suppressClick.current) {event.stopPropagation(); suppressClick.current = false;}
          }}
          style={{ gridTemplateRows: "44px repeat(48,48px)", gridTemplateColumns: `56px repeat(${dates.length},minmax(88px,1fr))` }}
        >
          {box && <div className="schedule-selection-box" style={box}/>}
          <div className="fixed-calendar-head">时间</div>
          {dates.map((date) => (
            <div className={`fixed-calendar-head ${date === DEMO_TODAY ? "today" : ""}`} key={date}>
              {days[dayOf(date)]}
              <small>{date.slice(5)}</small>
            </div>
          ))}
          {Array.from({ length: 48 }, (_, i) => clock(i * 30)).map(
            (time, i) => (
              <div
                className="fixed-time"
                key={time}
                style={{ gridColumn: 1, gridRow: i + 2 }}
              >
                {time}
              </div>
            ),
          )}
          {dates.flatMap((date, d) =>
            Array.from({ length: 48 }, (_, i) => {
              const baseTime = clock(i * 30);
              if (teacherReview) return <div key={`${date}/${baseTime}`} className="flex-time-cell" style={{gridColumn:d + 2, gridRow:i + 2}}/>;
              const time = cellTimes.get(`${date}/${baseTime}`) || baseTime;
              const datePast = date < DEMO_TODAY;
              const timePast = !datePast && bookingSlotStartMs(date, time) <= nowMs;
              const past = datePast || timePast;
              const booked = lessons.some((l) => overlap(date, time, l));
              const pending = slots.some(
                (s, n) => n !== drag && overlap(date, time, s),
              );
              const available = cellTimes.has(`${date}/${baseTime}`);
              const besideCourse = available && (
                lessons.some(l => overlap(date, baseTime, l, 30)) ||
                slots.some(s => overlap(date, baseTime, s, 30))
              );
              let isOverrideCell = false;
              let isNearTermCell = false;
              let isAssignedSelfCell = false;
              let teacherLockedEval: ReturnType<typeof slotLockFor> | null = null;
              if (available) {
                if (teacherId) {
                  const cellRule = slotRuleFor(teacherId, date, time);
                  const cellLock = slotLockFor(teacherId, date, time);
                  isOverrideCell = cellRule.requiresOverride;
                  isNearTermCell = !isOverrideCell && cellRule.requiresNearTermAck;
                  isAssignedSelfCell = cellLock.isAssignedToSelf;
                } else {
                  const cellLeadMs = bookingSlotStartMs(date, time) - nowMs;
                  const availTeachers = candidates(date, time, drag ?? -1);
                  isOverrideCell =
                    availTeachers.length > 0 &&
                    availTeachers.every((t) => slotRuleFor(t.id, date, time).requiresOverride);
                  isNearTermCell =
                    !isOverrideCell &&
                    cellLeadMs > BOOKING_CUTOFF_MS &&
                    cellLeadMs <= BOOKING_NEAR_TERM_MS;
                  isAssignedSelfCell =
                    availTeachers.length > 0 &&
                    availTeachers.some((t) => slotLockFor(t.id, date, time).isAssignedToSelf);
                }
              } else if (teacherId && !past && !booked && !pending) {
                const lockEval = slotLockFor(teacherId, date, time);
                if (
                  lockEval.blocked &&
                  isAvailable(
                    data,
                    teacherId,
                    date,
                    time,
                    intent.duration,
                    studentId,
                    undefined,
                    false,
                    true,
                  ).length === 0
                ) {
                  teacherLockedEval = lockEval;
                }
              }
              const state = past
                ? "已过期"
                : booked
                  ? "已排课"
                  : pending
                    ? "待保存"
                    : available
                      ? isAssignedSelfCell
                        ? "专属已分配可排课"
                        : "可排课"
                      : teacherLockedEval?.blockedStatus === "assigned_other"
                        ? `已分配给 ${teacherLockedEval.assignedToName || "指定人员"}`
                        : teacherLockedEval
                          ? "已锁课"
                          : "不可安排";
              const preferred = inIntent(date, time),
                key = `${date}/${time}`,
                isSelected = selectedTimes.some(
                  (s) => s.date === date && s.time === time,
                );
              return (
                <button
                  type="button"
                  key={key}
                  data-date={date} data-time={time}
                  aria-pressed={selectingStudentTimes ? isSelected : undefined}
                  aria-label={`${date} ${time} ${state}${preferred ? " 意向时间" : ""}`}
                  aria-disabled={
                    !available || preview || !can("schedule.create")
                  }
                  className={`flex-time-cell ${besideCourse ? "beside-course" : ""} ${available ? "available" : "unavailable"} ${past ? "expired" : ""} ${preferred ? "intent" : ""} ${teacherLockedEval ? "slot-locked" : ""} ${isAssignedSelfCell ? "slot-assigned-self" : ""} ${isOverrideCell ? "booking-override" : isNearTermCell ? "booking-near-term" : ""} ${hover === key || isSelected ? "drop-target" : ""} ${isSelected ? "selected" : ""}`}
                  style={{ gridColumn: d + 2, gridRow: i + 2 }}
                  onClick={() => {
                    if (preview || !can("schedule.create")) return;
                    if (!available) {
                      let reason = "";
                      if (datePast) reason = "该日期已过期";
                      else if (timePast) reason = "已到或已过上课时间，不可约课";
                      else if (booked) reason = "该时段已有课程";
                      else if (pending) reason = "该时段已有待保存课程";
                      else if (teacherId) {
                        const structural = isAvailable(
                          data,
                          teacherId,
                          date,
                          time,
                          intent.duration,
                          studentId,
                          undefined,
                          false,
                          true,
                        )[0];
                        const lockEv = slotLockFor(teacherId, date, time);
                        reason =
                          structural ||
                          (lockEv.blocked ? lockEv.blockReason : "") ||
                          slotRuleFor(teacherId, date, time).blockReason;
                      } else {
                        const structuralList = structuralCandidates(
                          date,
                          time,
                          drag ?? -1,
                        );
                        const blockedByLockTeacher = structuralList.find(
                          (t) => slotLockFor(t.id, date, time).blocked,
                        );
                        const blockedByRuleTeacher = structuralList.find(
                          (t) => slotRuleFor(t.id, date, time).blocked,
                        );
                        if (blockedByLockTeacher) {
                          reason = slotLockFor(
                            blockedByLockTeacher.id,
                            date,
                            time,
                          ).blockReason;
                        } else if (blockedByRuleTeacher) {
                          reason = slotRuleFor(
                            blockedByRuleTeacher.id,
                            date,
                            time,
                          ).blockReason;
                        }
                      }
                      toast(reason || "该时段没有符合当前排课条件的老师", { tone: "hint" });
                      return;
                    }
                    if (!studentId) {
                      pickTimes([{date, time}], true);
                      return;
                    }
                      if (multiSelect) { setError(""); setSelectedTimes(current => current.some(s => s.date === date && s.time === time) ? current.filter(s => s.date !== date || s.time !== time) : [...current,{date,time}]); return; }
                      setEditor({ date, time, index: -1 });
                      setError("");
                  }}
                  onDragOver={(e) => {
                    if (available && drag !== null) {
                      e.preventDefault();
                      setHover(key);
                    }
                  }}
                  onDragLeave={() => setHover("")}
                  onDrop={(e) => {
                    e.preventDefault();
                    if (available && !preview && can("schedule.create")) drop(date, time);
                  }}
                >
                  {isSelected ? (
                    <span className="flex-time-selected-label">
                      <strong>{days[dayOf(date)]}</strong>
                      <span>
                        {time}–{clock(minutes(time) + intent.duration)}
                      </span>
                    </span>
                  ) : teacherLockedEval ? (
                    <small className="flex-slot-lock-label">
                      {teacherLockedEval.blockedStatus === "assigned_other"
                        ? `已分配·${teacherLockedEval.assignedToName || "他人"}`
                        : "已锁课"}
                    </small>
                  ) : (
                    <>
                      {available && <span>＋{besideCourse || time !== baseTime ? ` ${time}` : ""}</span>}
                      {available && isOverrideCell && <small>特批</small>}
                      {available && !isOverrideCell && isNearTermCell && <small>临近</small>}
                      {available && !isOverrideCell && !isNearTermCell && isAssignedSelfCell && (
                        <small>专属已分配</small>
                      )}
                      {preferred && !isOverrideCell && !isNearTermCell && !isAssignedSelfCell && (
                        <small>{available ? "意向时间" : "意向 · 不可安排"}</small>
                      )}
                    </>
                  )}
                </button>
              );
            }),
          )}
          {slots.map(
            (s, index) =>
              s.date >= week &&
              s.date < addDays(week, dates.length) && (
                <button
                  key={`${index}-${s.date}-${s.time}`}
                  className={`fixed-course flex-pending ${sharesCell(s.date, s.time, intent.duration) ? "beside-slot" : ""}`}
                  disabled={teacherReview}
                  draggable={!teacherReview && !preview && can("schedule.create")}
                  aria-label={`${s.date} ${s.time} ${teacherReview ? "待确认 " + student?.name : "待保存 " + data.teachers.find(t => t.id === s.teacherId)?.name}`}
                  title={`${s.date} ${s.time} · ${teacherReview ? student?.name || "" : data.teachers.find(t => t.id === s.teacherId)?.name || "请选择老师"} · ${s.material} · ${teacherReview ? "待确认" : "待保存"}`}
                  style={{
                    gridColumn: dates.indexOf(s.date) + 2,
                    gridRow: "2 / -1",
                    alignSelf: "start",
                    marginTop: minutes(s.time) * 1.6,
                    height: intent.duration * 1.6,
                  }}
                  onClick={() => {
                    setEditor({ ...s, index });
                    setError("");
                  }}
                  onDragStart={(e) => {
                    setDrag(index);
                    setError("");
                    e.dataTransfer.setData("text/plain", String(index));
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDrag(null);
                    setHover("");
                  }}
                >
                  <strong>
                    {s.time}{teacherReview && "–" + clock(minutes(s.time) + intent.duration)} ·{" "}
                    {teacherReview ? student?.name : data.teachers.find((t) => t.id === s.teacherId)?.name ||
                      "请选择老师"}
                  </strong>
                  <small>
                    {s.material} · {teacherReview ? "待确认" : "待保存"}{inIntent(s.date, s.time) ? " · 意向时间" : ""}
                  </small>
                </button>
              ),
          )}
          {lessons
            .filter(
              (l) =>
                l.date >= week &&
                l.date < addDays(week, dates.length) &&
                minutes(l.time) >= 0,
            )
            .map((l) => (
              <button
                type="button"
                onClick={() => setViewedLesson(l.id)}
                key={l.id}
                className={`fixed-course flex-booked ${sharesCell(l.date, l.time, l.duration) ? "beside-slot" : ""}`}
                title={`${l.date} ${l.time} · ${!teacherId ? data.teachers.find((t) => t.id === l.teacherId)?.name : data.students.find(s => s.id === l.studentId)?.name} · 已排课`}

                style={{
                  gridColumn: dates.indexOf(l.date) + 2,
                  gridRow: "2 / -1",
                  alignSelf: "start",
                  marginTop: minutes(l.time) * 1.6,
                  height: l.duration * 1.6,
                }}
              >
                <strong>
                  {l.time} ·{" "}
                  {!teacherId ? data.teachers.find((t) => t.id === l.teacherId)?.name : data.students.find(s => s.id === l.studentId)?.name}
                </strong>
                <small>
                  已排课{inIntent(l.date, l.time) ? " · 意向时间" : ""}
                </small>
              </button>
            ))}
        </div>
      </div>
      <div className="flex-calendar-legend">
        {[
          ...(!teacherReview ? [...(student && intent.windows.length ? [["intent", "学员意向"]] : []),
          ["available", "可排课"],
          ["unavailable", "不可安排"],
          ["expired", "已过期"],
          ["selected", "当前选中"]] : []),
          ["pending", "待确认"],
          ["booked", "已排课"],
        ].map(([style, label]) => (
          <span key={label}>
            <i className={style} />
            {label}
          </span>
        ))}
      </div>
      </>
      )}
      {((selectingStudentTimes && selectedTimes.length > 0) || studentBatchSelected) && <div className="batch-bar students-batch-bar" role="group" aria-label="已选排课时段">
        <span>已选 {selectedTimes.length} 个时段</span>
        <div className="row">
          <Button variant="ghost" onClick={() => setSelectedTimes([])}>取消选择</Button>
          <Button variant="primary" disabled={preview || !can("schedule.create") || (selectingStudentTimes && !(teacherUnits && teacherUnits > 0))}
            onClick={() => {
              if (studentBatchSelected) {
                const times = expandTimes(selectedTimes, repeatWeeks);
                const conflict = times.find((t, i) => times.slice(0, i).some(other => overlap(t.date, t.time, other)));
                if (conflict) {
                  toast(`${conflict.date} ${conflict.time} 与本次其他课次重叠，请调整时段或重复周期。`, {tone: "hint"});
                  return;
                }
                setError("");
                setEditor({...selectedTimes[0], index: -1});
              } else onConfirmTimes?.([...selectedTimes]);
            }}>确认时段</Button>
        </div>
      </div>}
      {editor && (
        <ScheduleTeacherPicker
          key={`${editor.date}/${editor.time}/${editor.index}`}
          student={student} date={editor.date} time={editor.time} duration={intent.duration} material={material}
          editingTeachers={editingTeachers} error={error}
          title={teacherId ? "确认本节教材与老师" : "选择授课老师"}
          pastTeachers={lessons.filter(l => l.status === "已完成").map(l => l.teacherId)}
          plannedTeachers={slots.map(s => s.teacherId)}
          unboundTeachers={data.teachers.filter(t => t.status === "在职" && !t.offboarding && (!teacherId || t.id === teacherId) &&
            teacherSchedulingAccountIssue(t) && (!student || !teacherTeamMatchIssue(data, student, t)) && (!student || !materialMatchIssue(data, student, t, material)))}
          blockedTeachers={blockedTeachersForEditor}
          teacherRuleBadges={teacherRuleBadgesForEditor}
          initialTeacher={slots[editor.index]?.teacherId}
          removeLabel={
            removeFollowing && followingSlotIndices.length > 0
              ? `移除本节及后续 ${followingSlotIndices.length} 节`
              : "移除本节"
          }
          onRemove={editor.index < 0 ? undefined : () => {
            const toRemove = new Set(
              removeFollowing && followingSlotIndices.length > 0
                ? [editor.index, ...followingSlotIndices]
                : [editor.index],
            );
            setSlots(slots.filter((_, i) => !toRemove.has(i)));
            setEditor(null);
            setRemoveFollowing(false);
          }}
          onClose={() => { setEditor(null); setRemoveFollowing(false); }} onChoose={choose}
        >
          {followingSlotIndices.length > 0 && (
            <label className="fixed-lesson-following">
              <input
                type="checkbox"
                checked={removeFollowing}
                onChange={(e) => setRemoveFollowing(e.target.checked)}
              />
              同时移除后续同一时段的 {followingSlotIndices.length} 节课
            </label>
          )}
        </ScheduleTeacherPicker>
      )}
      </div>
      {reviewing && !teacherReview && (
        <section aria-label="自定义排课预览" className="stack">
          <div className="row between wrap">
            <p>
              本次安排 {slots.length} 节课程
              {slots.length > 0
                ? `（共 ${new Set(slots.map((slot) => calendarWeekStart(slot.date))).size} 周）`
                : ""}{" "}
              · 类型：{effectiveLessonKind}
            </p>
            <small className="muted">请核对课程明细后再确认排课</small>
          </div>
          <div className="schedule-lessons-scroll">
            <table>
              <thead>
                <tr>
                  <th>序号</th>
                  <th>日期</th>
                  <th>星期</th>
                  <th>时间段</th>
                  <th>老师</th>
                  <th>教材</th>
                  <th>课程类型</th>
                  <th>时长</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {slots.map((slot, i) => {
                  const sameSlotFollowing = slots.filter(
                    (other) =>
                      other.date > slot.date &&
                      dayOf(other.date) === dayOf(slot.date) &&
                      other.time === slot.time,
                  );
                  return (
                    <tr key={`${slot.date}-${slot.time}-${slot.teacherId}`}>
                      <td>{i + 1}</td>
                      <td>{slot.date}</td>
                      <td>{days[dayOf(slot.date)]}</td>
                      <td>
                        <div className="row wrap">
                          <span>{slot.time}–{clock(minutes(slot.time) + intent.duration)}</span>
                          {(() => {
                            const evalItem = slotRuleFor(slot.teacherId, slot.date, slot.time);
                            return (
                              <>
                                {evalItem.within30m && <Badge tone="danger">特批 · ≤30分钟</Badge>}
                                {evalItem.preFirstLesson && <Badge tone="danger">特批 · 首节前</Badge>}
                                {evalItem.noLessonAfterCutoff && <Badge tone="danger">特批 · 无课日</Badge>}
                                {evalItem.nearTerm && <Badge tone="warning">临近 · 2小时内</Badge>}
                              </>
                            );
                          })()}
                        </div>
                      </td>
                      <td>{data.teachers.find((t) => t.id === slot.teacherId)?.name}</td>
                      <td>{slot.material}</td>
                      <td>{effectiveLessonKind}</td>
                      <td>{intent.duration} 分钟</td>
                      <td>
                        <div className="row">
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={submitting || preview}
                            onClick={() => removeStudentPreviewSlots([slot])}
                          >
                            移除
                          </Button>
                          {sameSlotFollowing.length > 0 && (
                            <Button
                              size="xs"
                              variant="ghost"
                              disabled={submitting || preview}
                              onClick={() =>
                                removeStudentPreviewSlots([slot, ...sameSlotFollowing])
                              }
                            >
                              移除本节及后续
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {!slots.length && (
                  <tr>
                    <td colSpan={9} className="muted">
                      {studentFillActive
                        ? "已移除所有待确认课次，请点击「返回调整」或「恢复仅约已选时段」。"
                        : "已移除所有待确认课次，请点击「返回调整」重新选择时段。"}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {studentFillActive &&
            studentExpansion &&
            (studentExpansion.skipped.length > 0 ||
              studentExpansion.unfilledLessons > 0) && (
              <div className="schedule-expansion-notice stack" role="status">
                <div className="row between wrap">
                  <strong>
                    {studentExpansion.skipped.length > 0
                      ? `已自动跳过 ${studentExpansion.skipped.length} 个冲突时段并向后顺延`
                      : "部分剩余课时暂无法排满"}
                    {studentExpansion.unfilledLessons > 0
                      ? `（受后续冲突或扫描范围限制，本次排入 ${studentExpansion.slots.length}/${studentExpansion.affordableLessons} 节）`
                      : ""}
                  </strong>
                  {studentExpansion.skipped.length > 5 && (
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => setShowAllSkipped((prev) => !prev)}
                    >
                      {showAllSkipped
                        ? "收起明细"
                        : `查看全部 ${studentExpansion.skipped.length} 条`}
                    </Button>
                  )}
                </div>
                {studentExpansion.skipped.length > 0 && (
                  <ul className="schedule-expansion-skipped-list">
                    {(showAllSkipped
                      ? studentExpansion.skipped
                      : studentExpansion.skipped.slice(0, 5)
                    ).map((item) => {
                      const teacherName = data.teachers.find(
                        (t) => t.id === item.teacherId,
                      )?.name;
                      return (
                        <li key={`${item.date}/${item.time}/${item.teacherId}`}>
                          {item.date}（{days[dayOf(item.date)]}）{item.time}
                          {teacherName ? ` · ${teacherName}` : ""} ·{" "}
                          {item.reasons.join("；")}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
        </section>
      )}
      {error && !editor && <p role="alert">{error}</p>}
      {hasInvalid && (() => {
        const firstInvalid = invalidSlots[0];
        const firstInvalidRule = firstInvalid
          ? slotRuleFor(firstInvalid.teacherId, firstInvalid.date, firstInvalid.time)
          : null;
        const ruleHint = firstInvalidRule?.blocked
          ? `（${firstInvalidRule.blockReason}）`
          : "";
        return (
          <p role="alert">
            {teacherReview
              ? `${invalidSlots.map((s) => s.date + " " + s.time).join("、")} 已不可安排${ruleHint}，请返回调整时段。`
              : `部分已选课程已不可安排${ruleHint}，请点击课程重新选择老师或移除。`}
          </p>
        );
      })()}
      {data.teachers.filter(t=>slots.some(s=>s.teacherId===t.id) && teacherSchedulingAccountIssue(t)).map(t=><TeacherSchedulingAccountNotice key={t.id} teacher={t}/>)}
      {student && !teacherReview && <ClassInBookingPreview studentId={studentId} teacherIds={slots.map(row => row.teacherId)}/>}
      {student && !teacherReview && credits.node}
      {teacherReview && teacherFillRemaining?.active && teacherFillRemaining.expansion && (teacherFillRemaining.expansion.skipped.length > 0 || teacherFillRemaining.expansion.unfilledLessons > 0) && (
        <div className="schedule-expansion-notice stack" role="status">
          <div className="row between wrap">
            <strong>
              {teacherFillRemaining.expansion.skipped.length > 0
                ? `已自动跳过 ${teacherFillRemaining.expansion.skipped.length} 个冲突时段并向后顺延`
                : "部分剩余课时暂无法排满"}
              {teacherFillRemaining.expansion.unfilledLessons > 0
                ? `（受后续冲突或扫描范围限制，本次排入 ${teacherFillRemaining.expansion.slots.length}/${teacherFillRemaining.expansion.affordableLessons} 节）`
                : ""}
            </strong>
            {teacherFillRemaining.expansion.skipped.length > 5 && (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => setShowAllSkipped((prev) => !prev)}
              >
                {showAllSkipped ? "收起明细" : `查看全部 ${teacherFillRemaining.expansion.skipped.length} 条`}
              </Button>
            )}
          </div>
          {teacherFillRemaining.expansion.skipped.length > 0 && (
            <ul className="schedule-expansion-skipped-list">
              {(showAllSkipped
                ? teacherFillRemaining.expansion.skipped
                : teacherFillRemaining.expansion.skipped.slice(0, 5)
              ).map((item) => (
                <li key={`${item.date}/${item.time}`}>
                  {item.date}（{days[dayOf(item.date)]}）{item.time} · {item.reasons.join("；")}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {teacherReview && student && !credits.error && (
        <div className="schedule-teacher-credits-summary muted">
          可用 {credits.summary.available} 课时（总剩余 {credits.summary.balance}，已排占用 {credits.summary.reserved}） · 本次 {slots.length} 节占用{" "}
          {Number.isFinite(credits.summary.required) ? credits.summary.required : 0} 课时 · 排后剩余{" "}
          {Math.max(0, Number((credits.summary.available - (Number.isFinite(credits.summary.required) ? credits.summary.required : 0)).toFixed(8)))} 课时
        </div>
      )}
      {teacherReview && student && <ClassInBookingPreview studentId={studentId} teacherIds={slots.map(row => row.teacherId)} />}
      {teacherReview && credits.error && <p role="alert">{credits.error}</p>}
      </fieldset>
      <div className="fixed-plan-footer schedule-flow-actions" style={{display: !student || studentBatchSelected ? "none" : undefined}}>
        {!teacherReview && <><span>
          <strong>
            已安排 {progress.scheduledCount}/{progress.requiredCount} 节
          </strong>
        </span>
        <Button
          disabled={(!slots.length && !editableSlots.length) || submitting}
          onClick={() => {
            setSlots([]);
            setSelectedTimes([]);
            setReviewing(false);
            setStudentFillRemaining(false);
            setRemovedExpandedKeys([]);
            setEditor(null);
            setError("");
          }}
        >
          清空选择
        </Button></>}
        {!reviewing && onClose && <Button disabled={submitting} onClick={onClose}>返回概况</Button>}
        {reviewing && (
          <Button
            disabled={submitting}
            onClick={
              onAdjustTeacherTimes ??
              (() => {
                setReviewing(false);
                setStudentFillRemaining(false);
                setRemovedExpandedKeys([]);
              })
            }
          >
            返回调整
          </Button>
        )}
        {studentFillControl && (
          <>
            <Button
              variant="secondary"
              title={
                !studentFillControl.active && !editableSlots.length
                  ? "请先在日历中选择至少一个上课时段"
                  : undefined
              }
              disabled={
                submitting ||
                preview ||
                !can("schedule.create") ||
                (!studentFillControl.active &&
                  (!studentFillControl.canEnable || hasInvalid))
              }
              onClick={studentFillControl.onToggle}
            >
              {studentFillControl.active ? "恢复仅约已选时段" : "按剩余课时约完"}
            </Button>
            {!studentFillControl.active &&
              !studentFillControl.canEnable &&
              studentFillControl.disabledHint && (
                <small className="muted">{studentFillControl.disabledHint}</small>
              )}
          </>
        )}
        {teacherReview && teacherFillRemaining?.available && (
          <>
            <Button
              variant="secondary"
              disabled={
                submitting ||
                preview ||
                !can("schedule.create") ||
                (!teacherFillRemaining.active && !teacherFillRemaining.canEnable)
              }
              onClick={teacherFillRemaining.onToggle}
            >
              {teacherFillRemaining.active ? "恢复仅约已选时段" : "按剩余课时约完"}
            </Button>
            {!teacherFillRemaining.active &&
              !teacherFillRemaining.canEnable &&
              teacherFillRemaining.disabledHint && (
                <small className="muted">{teacherFillRemaining.disabledHint}</small>
              )}
          </>
        )}
        <Button
          variant="primary"
          disabled={
            Boolean(credits.error) ||
            !slots.length ||
            hasInvalid ||
            preview ||
            !can("schedule.create")
          }
          loading={submitting}
            onClick={()=>reviewing ? requestSubmit() : setReviewing(true)}
        >
          {submitting ? "正在排课" : teacherReview ? "确定排课" : reviewing ? "确认排课" : "预览排课"}
        </Button>
      </div>
      <BookingRuleConfirmModal
        open={Boolean(ruleConfirmSummary)}
        summary={ruleConfirmSummary}
        studentName={student?.name || ""}
        duration={intent.duration}
        data={data}
        submitting={submitting}
        onClose={() => setRuleConfirmSummary(null)}
        onConfirm={(flags) => {
          setRuleConfirmSummary(null);
          void executeSubmit(flags);
        }}
      />
      </div>
    </section>
  );
}
