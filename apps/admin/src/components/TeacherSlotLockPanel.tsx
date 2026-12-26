import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  addDays,
  bookingSlotStartMs,
  DEMO_TODAY,
  formatBeijingDateTime,
  formatWeekdayLabel,
  isRegularTime,
  listAssignableAccountsForTeacher,
  nextActiveSlotLockOccurrence,
  resolveEffectiveActorAccountId,
  resolveTeacherSlotLock,
  schedulingNow,
  summarizeTeacherSlotLocks,
  TEACHER_SLOT_LOCK_PERMISSION,
  weekdayOfDate,
  type Lesson,
  type Teacher,
  type TeacherSlotLock,
  type TeacherSlotLockLog,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import {
  Badge,
  Button,
  EmptyState,
  Field,
  Modal,
  Select,
  Tabs,
  useToast,
} from "@crazytalk/ui";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Lock,
  RefreshCw,
  Unlock,
  UserCheck,
} from "lucide-react";
import "./teacher-slot-lock.css";

const WEEK_LABELS = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

const toMinutes = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

const formatClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function mondayOf(date: string) {
  const day = weekdayOfDate(date);
  return addDays(date, -((day + 6) % 7));
}

type LockModalKind = "lock" | "unlock" | "reassign" | "relock" | "release";

type SelectedSlotInfo = {
  date: string;
  time: string;
  key: string;
  status: "open" | "locked" | "assigned";
  source?: "single" | "series";
  assignedToAccountId?: string;
  assignedToName?: string;
  hasLesson: boolean;
};

const LOG_ACTION_LABELS: Record<
  TeacherSlotLockLog["action"],
  { label: string; tone: "warning" | "info" | "success" | "neutral" | "danger" }
> = {
  lock: { label: "锁课", tone: "warning" },
  unlock_assign: { label: "解锁并分配", tone: "info" },
  reassign: { label: "改派 CS", tone: "info" },
  relock: { label: "取消分配重锁", tone: "warning" },
  release: { label: "取消锁课（公开）", tone: "success" },
  availability_cleanup: { label: "课表调整自动清理", tone: "neutral" },
};

export default function TeacherSlotLockPanel({ teacher }: { teacher: Teacher }) {
  const { data, act, can, preview, roleId, accountId } = useDemo();
  const toast = useToast();
  const canManage = can(TEACHER_SLOT_LOCK_PERMISSION) && !preview;
  const teacherDisabled =
    teacher.status !== "在职" || Boolean(teacher.offboarding);
  const actorAccountId = resolveEffectiveActorAccountId(data, roleId, accountId);

  const minWeek = mondayOf(DEMO_TODAY);
  const [week, setWeek] = useState(() => minWeek);
  const canGoPrevWeek = week > minWeek;
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [ledgerTab, setLedgerTab] = useState<"active" | "logs">("active");
  const [statusFilter, setStatusFilter] = useState<"all" | "locked" | "assigned">(
    "all",
  );
  const [modalKind, setModalKind] = useState<LockModalKind | null>(null);
  const [modalSlots, setModalSlots] = useState<{ date: string; time: string }[]>(
    [],
  );
  const [applyFollowing, setApplyFollowing] = useState(false);
  const [assigneeId, setAssigneeId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(schedulingNow);
  const gridWrapRef = useRef<HTMLDivElement>(null);
  const anchoredKeyRef = useRef("");

  useEffect(() => {
    setNowMs(schedulingNow());
    const timer = window.setInterval(() => setNowMs(schedulingNow()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSelectedKeys([]);
  }, [teacher.id]);

  const days = useMemo(
    () => Array.from({ length: 7 }, (_, i) => addDays(week, i)),
    [week],
  );

  const teacherLocks = useMemo(
    () => (data.teacherSlotLocks ?? []).filter((l) => l.teacherId === teacher.id),
    [data.teacherSlotLocks, teacher.id],
  );

  const teacherLogs = useMemo(
    () =>
      (data.teacherSlotLockLogs ?? []).filter(
        (l) => l.teacherId === teacher.id,
      ),
    [data.teacherSlotLockLogs, teacher.id],
  );

  const lockSummary = useMemo(
    () => summarizeTeacherSlotLocks(data.teacherSlotLocks, teacher.id, DEMO_TODAY, nowMs),
    [data.teacherSlotLocks, teacher.id, nowMs],
  );

  const assignableAccounts = useMemo(
    () => listAssignableAccountsForTeacher(data, teacher),
    [data.accounts, data.roles, teacher],
  );

  const roleNameMap = useMemo(
    () => new Map(data.roles.map((r) => [r.id, r.name])),
    [data.roles],
  );

  const studentNameMap = useMemo(
    () => new Map(data.students.map((s) => [s.id, s.name])),
    [data.students],
  );

  const weekLessonsBySlot = useMemo(() => {
    const map = new Map<string, Lesson>();
    const endDate = days[6];
    for (const lesson of data.lessons) {
      if (
        lesson.teacherId !== teacher.id ||
        lesson.status === "已取消" ||
        lesson.date < week ||
        lesson.date > endDate
      ) {
        continue;
      }
      const start = toMinutes(lesson.time);
      const end = Math.min(24 * 60, start + lesson.duration);
      for (let m = Math.floor(start / 30) * 30; m < end; m += 30) {
        map.set(`${lesson.date}|${formatClock(m)}`, lesson);
      }
    }
    return map;
  }, [data.lessons, teacher.id, week, days]);

  const { startHour, endHour } = useMemo(() => {
    const starts: number[] = [];
    const ends: number[] = [];
    for (const slot of teacher.availability) {
      starts.push(toMinutes(slot.start));
      ends.push(slot.end === "23:59" ? 24 * 60 : toMinutes(slot.end));
    }
    if (teacher.pendingSchedule) {
      for (const slot of teacher.pendingSchedule.slots) {
        starts.push(toMinutes(slot.start));
        ends.push(slot.end === "23:59" ? 24 * 60 : toMinutes(slot.end));
      }
    }
    for (const lock of teacherLocks) {
      const m = toMinutes(lock.time);
      starts.push(m);
      ends.push(m + 30);
    }
    for (const key of weekLessonsBySlot.keys()) {
      const time = key.split("|")[1];
      if (!time) continue;
      const m = toMinutes(time);
      starts.push(m);
      ends.push(m + 30);
    }
    const minH = starts.length
      ? Math.max(0, Math.min(9, Math.floor(Math.min(...starts) / 60)))
      : 9;
    const maxH = ends.length
      ? Math.min(24, Math.max(21, Math.ceil(Math.max(...ends) / 60)))
      : 22;
    return { startHour: minH, endHour: maxH };
  }, [teacher.availability, teacher.pendingSchedule, teacherLocks, weekLessonsBySlot]);

  const timeRows = useMemo(() => {
    const rows: string[] = [];
    for (let m = startHour * 60; m < endHour * 60; m += 30) {
      rows.push(formatClock(m));
    }
    return rows;
  }, [startHour, endHour]);

  const firstDataRowIndex = useMemo(() => {
    let firstActive = -1;
    let firstAny = -1;
    for (let rowIdx = 0; rowIdx < timeRows.length; rowIdx++) {
      const time = timeRows[rowIdx]!;
      for (const date of days) {
        const key = `${date}|${time}`;
        const open = isRegularTime(teacher, date, time, 30);
        const resolved = resolveTeacherSlotLock(
          data.teacherSlotLocks,
          teacher.id,
          date,
          time,
        );
        const hasLesson = weekLessonsBySlot.has(key);
        if (!open && resolved.status === "open" && !hasLesson) continue;
        if (firstAny === -1) firstAny = rowIdx;
        const past =
          date < DEMO_TODAY || bookingSlotStartMs(date, time) <= nowMs;
        if (!past) {
          firstActive = rowIdx;
          break;
        }
      }
      if (firstActive !== -1) break;
    }
    return firstActive !== -1 ? firstActive : firstAny;
  }, [
    timeRows,
    days,
    teacher,
    data.teacherSlotLocks,
    weekLessonsBySlot,
    nowMs,
  ]);

  const scrollAnchorKey = `${teacher.id}|${week}`;
  useLayoutEffect(() => {
    const body = gridWrapRef.current;
    if (!body || !timeRows.length || anchoredKeyRef.current === scrollAnchorKey) {
      return;
    }
    anchoredKeyRef.current = scrollAnchorKey;
    if (firstDataRowIndex < 0) {
      body.scrollTop = 0;
      return;
    }
    // 预留 1 行（30 分钟）上边距，使首个有数据的时段紧贴吸顶表头下方
    const targetRowIndex = Math.max(0, firstDataRowIndex - 1);
    const rows = body.querySelectorAll<HTMLTableRowElement>("tbody tr");
    const targetRow = rows[targetRowIndex];
    const header = body.querySelector<HTMLElement>("thead");
    if (targetRow && header) {
      const rowRect = targetRow.getBoundingClientRect();
      const bodyRect = body.getBoundingClientRect();
      const headerRect = header.getBoundingClientRect();
      if (rowRect.height > 0 || headerRect.height > 0) {
        body.scrollTop = Math.max(
          0,
          body.scrollTop + rowRect.top - bodyRect.top - headerRect.height,
        );
        return;
      }
    }
    body.scrollTop = targetRowIndex * 44;
  }, [scrollAnchorKey, firstDataRowIndex, timeRows.length]);

  const selectedSet = useMemo(() => new Set(selectedKeys), [selectedKeys]);

  const selectedInfos = useMemo<SelectedSlotInfo[]>(() => {
    return selectedKeys
      .map((key) => {
        const [date, time] = key.split("|");
        if (!date || !time) return null;
        const resolved = resolveTeacherSlotLock(
          data.teacherSlotLocks,
          teacher.id,
          date,
          time,
        );
        const hasLesson = data.lessons.some((l) => {
          if (l.teacherId !== teacher.id || l.status === "已取消" || l.date !== date) {
            return false;
          }
          const s = toMinutes(l.time);
          const bm = toMinutes(time);
          return bm < s + l.duration && s < bm + 30;
        });
        return {
          date,
          time,
          key,
          status: resolved.status,
          ...(resolved.status !== "open" ? { source: resolved.source } : {}),
          ...(resolved.status === "assigned"
            ? {
                assignedToAccountId: resolved.assignedToAccountId,
                assignedToName: resolved.assignedToName,
              }
            : {}),
          hasLesson,
        };
      })
      .filter((item): item is SelectedSlotInfo => Boolean(item))
      .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
  }, [selectedKeys, data.teacherSlotLocks, data.lessons, teacher.id]);

  const openSelected = selectedInfos.filter((item) => item.status === "open");
  const lockedSelected = selectedInfos.filter((item) => item.status === "locked");
  const assignedSelected = selectedInfos.filter(
    (item) => item.status === "assigned",
  );
  const allOpen =
    selectedInfos.length > 0 && openSelected.length === selectedInfos.length;
  const allLocked =
    selectedInfos.length > 0 && lockedSelected.length === selectedInfos.length;
  const allAssigned =
    selectedInfos.length > 0 && assignedSelected.length === selectedInfos.length;

  function toggleCell(date: string, time: string) {
    const key = `${date}|${time}`;
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  }

  function openModal(
    kind: LockModalKind,
    slots: { date: string; time: string }[],
    defaultAssignee = "",
    defaultApplyFollowing = false,
  ) {
    setModalKind(kind);
    setModalSlots(slots);
    setApplyFollowing(defaultApplyFollowing);
    setNote("");
    if (kind === "unlock" || kind === "reassign") {
      const initial =
        defaultAssignee &&
        assignableAccounts.some((acc) => acc.id === defaultAssignee)
          ? defaultAssignee
          : assignableAccounts[0]?.id || "";
      setAssigneeId(initial);
    } else {
      setAssigneeId("");
    }
  }

  async function submitModal() {
    if (!modalKind || !modalSlots.length || busy) return;
    setBusy(true);
    try {
      let result: { message: string };
      if (modalKind === "lock") {
        result = await act({
          type: "teacherSlotLock.lock",
          teacherId: teacher.id,
          slots: modalSlots,
          applyFollowing,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } else if (modalKind === "unlock" || modalKind === "reassign") {
        if (!assigneeId) {
          toast("请选择分配给哪位 CS 或管理员", { tone: "error" });
          setBusy(false);
          return;
        }
        result = await act({
          type: "teacherSlotLock.unlockAssign",
          teacherId: teacher.id,
          slots: modalSlots,
          applyFollowing,
          assignedToAccountId: assigneeId,
          mode: modalKind === "reassign" ? "reassign" : "unlock",
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } else if (modalKind === "relock") {
        result = await act({
          type: "teacherSlotLock.relock",
          teacherId: teacher.id,
          slots: modalSlots,
          applyFollowing,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } else {
        result = await act({
          type: "teacherSlotLock.release",
          teacherId: teacher.id,
          slots: modalSlots,
          applyFollowing,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      }
      toast(result.message);
      setModalKind(null);
      setModalSlots([]);
      setSelectedKeys([]);
    } catch (error) {
      toast(error instanceof Error ? error.message : "操作失败，请重试", {
        tone: "error",
      });
    } finally {
      setBusy(false);
    }
  }

  const activeRules = useMemo(() => {
    return teacherLocks
      .filter((lock) => {
        if (lock.status === "released") return false;
        if (!nextActiveSlotLockOccurrence(lock, DEMO_TODAY, nowMs)) return false;
        if (statusFilter !== "all" && lock.status !== statusFilter) return false;
        return true;
      })
      .sort((a, b) =>
        (a.date || a.effectiveFrom || "").localeCompare(
          b.date || b.effectiveFrom || "",
        ) || a.time.localeCompare(b.time),
      );
  }, [teacherLocks, statusFilter, nowMs]);

  function anchorSlotForRule(lock: TeacherSlotLock): { date: string; time: string } | null {
    const date = nextActiveSlotLockOccurrence(lock, DEMO_TODAY, nowMs);
    return date ? { date, time: lock.time } : null;
  }

  return (
    <div className="tsl-panel" aria-label="锁课与解锁分配管理">
      <div className="tsl-header">
        <div className="tsl-week-nav">
          <Button
            size="sm"
            variant="ghost"
            aria-label="上一周"
            disabled={!canGoPrevWeek}
            onClick={() => {
              if (canGoPrevWeek) setWeek(addDays(week, -7));
            }}
          >
            <ChevronLeft size={16} />
          </Button>
          <span className="tsl-week-label">
            {week} – {days[6]}
          </span>
          <Button
            size="sm"
            variant="ghost"
            aria-label="下一周"
            onClick={() => setWeek(addDays(week, 7))}
          >
            <ChevronRight size={16} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={!canGoPrevWeek}
            onClick={() => setWeek(minWeek)}
          >
            本周
          </Button>
        </div>
        <div className="tsl-stats">
          <Badge tone={lockSummary.lockedCount > 0 ? "warning" : "neutral"}>
            已锁定 {lockSummary.lockedCount} 项
          </Badge>
          <Badge tone={lockSummary.assignedCount > 0 ? "info" : "neutral"}>
            已解锁分配 {lockSummary.assignedCount} 项
          </Badge>
          {!canManage && (
            <Badge tone="neutral">只读查看（需「锁课与解锁管理」权限）</Badge>
          )}
        </div>
      </div>

      {teacherDisabled && (
        <div className="notice">
          <AlertTriangle size={16} />
          <span>
            该老师当前处于「{teacher.offboarding ? "待离职" : teacher.status}」状态，不可新增锁课或解锁分配，仅支持查看或清理既有锁课记录。
          </span>
        </div>
      )}

      <div className="tsl-toolbar">
        <div className="tsl-legend">
          <span className="tsl-legend-item">
            <i className="tsl-legend-dot is-open" />
            开放可锁
          </span>
          <span className="tsl-legend-item">
            <i className="tsl-legend-dot is-locked" />
            已锁课（普通 CS 不可约）
          </span>
          <span className="tsl-legend-item">
            <i className="tsl-legend-dot is-assigned" />
            已解锁分配（仅指定人员本人可约）
          </span>
          <span className="tsl-legend-item">
            <i className="tsl-legend-dot is-booked" />
            已排课
          </span>
          <span className="tsl-legend-item">
            <i className="tsl-legend-dot is-closed" />
            未开放 / 已过期
          </span>
        </div>
        {canManage && (
          <small className="muted">
            点击具体日期课节可多选；锁课/解锁时可按需勾选「后续同一时段」。
          </small>
        )}
      </div>

      {selectedInfos.length > 0 && canManage && (
        <div className="tsl-selection-bar" role="region" aria-label="锁课批量操作栏">
          <div className="tsl-selection-summary">
            <strong>已选 {selectedInfos.length} 节</strong>
            {openSelected.length > 0 && (
              <Badge tone="success">开放 {openSelected.length}</Badge>
            )}
            {lockedSelected.length > 0 && (
              <Badge tone="warning">已锁 {lockedSelected.length}</Badge>
            )}
            {assignedSelected.length > 0 && (
              <Badge tone="info">已分配 {assignedSelected.length}</Badge>
            )}
            {!allOpen && !allLocked && !allAssigned && (
              <span className="muted">
                （混合状态：可按状态快速筛选后再操作）
              </span>
            )}
          </div>
          <div className="row wrap">
            {!allOpen && !allLocked && !allAssigned && (
              <>
                {openSelected.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setSelectedKeys(openSelected.map((item) => item.key))
                    }
                  >
                    仅保留开放格
                  </Button>
                )}
                {lockedSelected.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setSelectedKeys(lockedSelected.map((item) => item.key))
                    }
                  >
                    仅保留已锁格
                  </Button>
                )}
                {assignedSelected.length > 0 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setSelectedKeys(assignedSelected.map((item) => item.key))
                    }
                  >
                    仅保留已分配格
                  </Button>
                )}
              </>
            )}
            {allOpen && !teacherDisabled && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  openModal(
                    "lock",
                    selectedInfos.map(({ date, time }) => ({ date, time })),
                  )
                }
              >
                <Lock size={14} />
                选择锁课
              </Button>
            )}
            {allLocked && !teacherDisabled && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  openModal(
                    "unlock",
                    selectedInfos.map(({ date, time }) => ({ date, time })),
                  )
                }
              >
                <Unlock size={14} />
                解锁并分配 CS
              </Button>
            )}
            {allAssigned && !teacherDisabled && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  openModal(
                    "reassign",
                    selectedInfos.map(({ date, time }) => ({ date, time })),
                    assignedSelected[0]?.assignedToAccountId,
                  )
                }
              >
                <RefreshCw size={14} />
                改派 CS
              </Button>
            )}
            {allAssigned && (
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  openModal(
                    "relock",
                    selectedInfos.map(({ date, time }) => ({ date, time })),
                  )
                }
              >
                <Lock size={14} />
                取消分配并重新锁课
              </Button>
            )}
            {(allLocked || allAssigned) && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  openModal(
                    "release",
                    selectedInfos.map(({ date, time }) => ({ date, time })),
                  )
                }
              >
                取消锁课（公开释放）
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setSelectedKeys([])}
            >
              清空选择
            </Button>
          </div>
        </div>
      )}

      {!teacher.availability.length && !teacher.pendingSchedule?.slots.length ? (
        <EmptyState
          title="尚未设置老师开放时间"
          description="请先在「常规可用时间」中维护老师的可上课时间，再勾选需要锁定的课节。"
        />
      ) : (
        <div className="tsl-grid-wrap" ref={gridWrapRef}>
          <table className="tsl-grid" aria-label="老师按周锁课日历">
            <thead>
              <tr>
                <th>时段</th>
                {days.map((date, idx) => (
                  <th
                    key={date}
                    className={date === DEMO_TODAY ? "is-today" : undefined}
                  >
                    {WEEK_LABELS[idx]}
                    {date === DEMO_TODAY ? " · 今天" : ""}
                    <small>{date.slice(5)}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {timeRows.map((time) => (
                <tr key={time}>
                  <th>{time}</th>
                  {days.map((date) => {
                    const key = `${date}|${time}`;
                    const open = isRegularTime(teacher, date, time, 30);
                    const past =
                      date < DEMO_TODAY ||
                      bookingSlotStartMs(date, time) <= nowMs;
                    const resolved = resolveTeacherSlotLock(
                      data.teacherSlotLocks,
                      teacher.id,
                      date,
                      time,
                    );
                    const lesson = weekLessonsBySlot.get(key);
                    const studentName = lesson
                      ? studentNameMap.get(lesson.studentId) || "已排学员"
                      : "";
                    const isSelected = selectedSet.has(key);
                    const selectable =
                      canManage &&
                      !past &&
                      !lesson &&
                      (resolved.status !== "open" ||
                        (open && !teacherDisabled));

                    let statusClass = "is-closed";
                    if (resolved.status === "locked") statusClass = "is-locked";
                    else if (resolved.status === "assigned")
                      statusClass = "is-assigned";
                    else if (lesson) statusClass = "is-booked";
                    else if (open)
                      statusClass = past ? "is-expired" : "is-open";

                    const statusText =
                      resolved.status === "locked"
                        ? past
                          ? "已锁课（已过期）"
                          : "已锁课"
                        : resolved.status === "assigned"
                          ? past
                            ? `已分配给 ${resolved.assignedToName}（已过期）`
                            : lesson
                              ? `已分配给 ${resolved.assignedToName}（已排课 ${studentName}）`
                              : `已分配给 ${resolved.assignedToName}`
                          : lesson
                            ? past
                              ? `已排课 ${studentName}（已过期）`
                              : `已排课 ${studentName}（不可锁课）`
                            : open
                              ? past
                                ? "已过期（不可锁课）"
                                : "开放可锁"
                              : "未开放";

                    const titleParts = [`${date} ${time}`, statusText];
                    if (resolved.status === "locked" && resolved.lock.lockNote) {
                      titleParts.push(`备注：${resolved.lock.lockNote}`);
                    }
                    if (resolved.status === "assigned") {
                      if (resolved.lock.assignedBy) {
                        titleParts.push(`分配人：${resolved.lock.assignedBy}`);
                      }
                      if (resolved.lock.assignNote) {
                        titleParts.push(`备注：${resolved.lock.assignNote}`);
                      }
                    }
                    if (lesson) {
                      titleParts.push(`已排学员：${studentName}`);
                    }

                    return (
                      <td key={key}>
                        <button
                          type="button"
                          disabled={!selectable}
                          aria-pressed={selectable ? isSelected : undefined}
                          aria-label={`${date} ${time} ${statusText}`}
                          title={titleParts.join(" · ")}
                          className={`tsl-cell ${statusClass} ${lesson ? "is-booked" : ""} ${past ? "is-past" : ""} ${selectable ? "is-selectable" : ""} ${isSelected ? "is-selected" : ""}`}
                          onClick={() => {
                            if (selectable) toggleCell(date, time);
                          }}
                        >
                          {resolved.status === "locked" ? (
                            <>
                              <span className="tsl-cell-head">
                                <Lock size={11} />
                                已锁
                                {resolved.source === "series" ? "·后续" : ""}
                              </span>
                              {lesson ? (
                                <span className="tsl-cell-sub">
                                  已排·{studentName}
                                </span>
                              ) : resolved.lock.lockNote ? (
                                <span className="tsl-cell-sub">
                                  {resolved.lock.lockNote}
                                </span>
                              ) : null}
                            </>
                          ) : resolved.status === "assigned" ? (
                            <>
                              <span className="tsl-cell-head">
                                <UserCheck size={11} />
                                {resolved.assignedToName}
                                {resolved.source === "series" ? "·后续" : ""}
                              </span>
                              <span className="tsl-cell-sub">
                                {lesson ? `已排·${studentName}` : "待排课"}
                              </span>
                            </>
                          ) : lesson ? (
                            <>
                              <span className="tsl-cell-head">已排课</span>
                              <span className="tsl-cell-sub">{studentName}</span>
                            </>
                          ) : open ? (
                            <span className="tsl-cell-head">
                              {isSelected ? "✓ 已选" : time}
                            </span>
                          ) : (
                            <span>—</span>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="tsl-ledger-section">
        <div className="tsl-ledger-head">
          <Tabs
            value={ledgerTab}
            onChange={(value) =>
              setLedgerTab(value === "logs" ? "logs" : "active")
            }
            items={[
              {
                value: "active",
                label: `当前生效规则（${activeRules.length}）`,
              },
              {
                value: "logs",
                label: `锁课与分配台账（${teacherLogs.length}）`,
              },
            ]}
          />
          {ledgerTab === "active" && (
            <Select
              aria-label="筛选锁课状态"
              value={statusFilter}
              onValueChange={(value) =>
                setStatusFilter(
                  value === "locked" || value === "assigned" ? value : "all",
                )
              }
            >
              <option value="all">全部状态</option>
              <option value="locked">仅看已锁定（未分配）</option>
              <option value="assigned">仅看已解锁分配</option>
            </Select>
          )}
        </div>

        {ledgerTab === "active" ? (
          activeRules.length ? (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>范围与时段</th>
                    <th>当前状态</th>
                    <th>分配给</th>
                    <th>锁课 / 分配备注</th>
                    <th>最近操作</th>
                    {canManage && <th>快捷操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {activeRules.map((lock) => {
                    const scopeLabel =
                      lock.kind === "single"
                        ? `${lock.date}（${formatWeekdayLabel(weekdayOfDate(lock.date!))}）${lock.time} · 单节`
                        : `${lock.effectiveFrom} 起${lock.effectiveUntil ? `至 ${lock.effectiveUntil}（不含）` : ""}每${formatWeekdayLabel(lock.day ?? 0)} ${lock.time} · 后续同一时段`;
                    const anchor = anchorSlotForRule(lock);
                    if (!anchor) return null;
                    return (
                      <tr key={lock.id}>
                        <td>{scopeLabel}</td>
                        <td>
                          {lock.status === "locked" ? (
                            <Badge tone="warning">已锁课</Badge>
                          ) : (
                            <Badge tone="info">已解锁分配</Badge>
                          )}
                        </td>
                        <td>
                          {lock.status === "assigned" ? (
                            <strong>{lock.assignedToName}</strong>
                          ) : (
                            <span className="muted">待分配</span>
                          )}
                        </td>
                        <td>
                          {lock.status === "assigned"
                            ? lock.assignNote || lock.lockNote || "—"
                            : lock.lockNote || "—"}
                        </td>
                        <td>
                          <small className="muted">
                            {lock.status === "assigned"
                              ? `${lock.assignedBy || lock.lockedBy} · ${formatBeijingDateTime(lock.assignedAt || lock.updatedAt).slice(0, 16)}`
                              : `${lock.lockedBy} · ${formatBeijingDateTime(lock.lockedAt).slice(0, 16)}`}
                          </small>
                        </td>
                        {canManage && (
                          <td>
                            <div className="tsl-action-cell">
                              {lock.status === "locked" && !teacherDisabled && (
                                <Button
                                  size="xs"
                                  variant="primary"
                                  onClick={() =>
                                    openModal(
                                      "unlock",
                                      [anchor],
                                      "",
                                      lock.kind === "series",
                                    )
                                  }
                                >
                                  解锁分配
                                </Button>
                              )}
                              {lock.status === "assigned" && !teacherDisabled && (
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  onClick={() =>
                                    openModal(
                                      "reassign",
                                      [anchor],
                                      lock.assignedToAccountId,
                                      lock.kind === "series",
                                    )
                                  }
                                >
                                  改派
                                </Button>
                              )}
                              {lock.status === "assigned" && (
                                <Button
                                  size="xs"
                                  variant="ghost"
                                  onClick={() =>
                                    openModal(
                                      "relock",
                                      [anchor],
                                      "",
                                      lock.kind === "series",
                                    )
                                  }
                                >
                                  收回重锁
                                </Button>
                              )}
                              <Button
                                size="xs"
                                variant="ghost"
                                onClick={() =>
                                  openModal(
                                    "release",
                                    [anchor],
                                    "",
                                    lock.kind === "series",
                                  )
                                }
                              >
                                释放公开
                              </Button>
                            </div>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              title="暂无生效中的锁课记录"
              description="选中上方老师已开放的课节后点击「选择锁课」，即可保护优质师资时段。"
            />
          )
        ) : teacherLogs.length ? (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>操作时间</th>
                  <th>动作</th>
                  <th>范围</th>
                  <th>课节</th>
                  <th>分配流向</th>
                  <th>操作人</th>
                  <th>备注</th>
                </tr>
              </thead>
              <tbody>
                {teacherLogs.slice(0, 50).map((log) => {
                  const meta = LOG_ACTION_LABELS[log.action];
                  const slotText =
                    log.slots
                      .slice(0, 3)
                      .map((s) => `${s.date} ${s.time}`)
                      .join("、") +
                    (log.slots.length > 3 ? ` 等 ${log.slots.length} 节` : "");
                  return (
                    <tr key={log.id}>
                      <td>{formatBeijingDateTime(log.at).slice(0, 16)}</td>
                      <td>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                      </td>
                      <td>{log.applyFollowing ? "含后续同一时段" : "单节"}</td>
                      <td>{slotText}</td>
                      <td>
                        {log.fromAccountName && log.toAccountName
                          ? `${log.fromAccountName} → ${log.toAccountName}`
                          : log.toAccountName
                            ? `分配给 ${log.toAccountName}`
                            : log.fromAccountName
                              ? `收回 ${log.fromAccountName}`
                              : "—"}
                      </td>
                      <td>{log.operator}</td>
                      <td>{log.note || "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="暂无锁课操作台账" />
        )}
      </div>

      <Modal
        open={modalKind !== null}
        width={520}
        title={
          modalKind === "lock"
            ? "锁定课节"
            : modalKind === "unlock"
              ? "解锁课节并分配 CS"
              : modalKind === "reassign"
                ? "改派锁课分配人员"
                : modalKind === "relock"
                  ? "取消分配并重新锁课"
                  : "取消锁课（恢复公开可约）"
        }
        onClose={() => {
          if (!busy) setModalKind(null);
        }}
        footer={
          <div className="row">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => setModalKind(null)}
            >
              取消
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={
                busy ||
                ((modalKind === "unlock" || modalKind === "reassign") &&
                  !assigneeId)
              }
              onClick={() => void submitModal()}
            >
              {modalKind === "lock"
                ? "确认锁课"
                : modalKind === "unlock"
                  ? "确认解锁并分配"
                  : modalKind === "reassign"
                    ? "确认改派"
                    : modalKind === "relock"
                      ? "确认重新锁课"
                      : "确认释放公开"}
            </Button>
          </div>
        }
      >
        <div className="stack">
          <div>
            <small className="muted">
              已选课节（共 {modalSlots.length} 节，每节为 30 分钟时段格）：
            </small>
            <div className="tsl-modal-slots">
              {modalSlots.map((slot) => (
                <Badge key={`${slot.date}|${slot.time}`} tone="neutral">
                  {slot.date} {formatWeekdayLabel(weekdayOfDate(slot.date))}{" "}
                  {slot.time}
                </Badge>
              ))}
            </div>
          </div>

          {modalKind === "release" && (
            <div className="notice notice-danger">
              <AlertTriangle size={16} />
              <span>
                释放后，对应课节将恢复为普通公共开放时段，所有同队 CS 均可直接预约。
              </span>
            </div>
          )}

          {(modalKind === "unlock" || modalKind === "reassign") && (
            <Field
              label="分配给（必选）"
              required
              hint={
                teacher.team
                  ? `仅展示可排课的同队（${teacher.team}）CS 及全局管理员账号；仅被指定人员本人可排课。`
                  : "仅被指定人员本人可预约该解锁课节（管理员本人排课也需先分配给自己）。"
              }
            >
              <Select
                aria-label="选择分配人员"
                searchable
                value={assigneeId}
                onValueChange={setAssigneeId}
                placeholder="请选择 CS 或管理员"
              >
                <option value="">请选择分配人员</option>
                {assignableAccounts.map((acc) => {
                  const roleLabel = roleNameMap.get(acc.roleId) || acc.roleId;
                  const teamLabel = acc.team ? ` · ${acc.team}` : "";
                  const selfLabel = acc.id === actorAccountId ? " · 当前本人" : "";
                  return (
                    <option key={acc.id} value={acc.id}>
                      {acc.name}（{roleLabel}
                      {teamLabel}
                      {selfLabel}）
                    </option>
                  );
                })}
              </Select>
            </Field>
          )}

          <label className="tsl-checkbox-card">
            <input
              type="checkbox"
              checked={applyFollowing}
              onChange={(event) => setApplyFollowing(event.target.checked)}
            />
            <span>
              <strong>
                {modalKind === "lock"
                  ? "锁定后续同一时段"
                  : modalKind === "unlock"
                    ? "解锁后续同一时段"
                    : modalKind === "reassign"
                      ? "同步改派后续同一时段"
                      : modalKind === "relock"
                        ? "同步收回后续同一时段并重新锁课"
                        : "同步释放后续同一时段"}
              </strong>
              <small>
                {modalKind === "lock"
                  ? "勾选后，自所选日期起后续每周同一星期和时段的未排课节都将锁定（已排课程与已分配课节会自动跳过）。"
                  : modalKind === "unlock"
                    ? "勾选后，自所选日期起后续所有处于锁定状态的同一时段都将一并解锁并分配给该人员（跳过已分配给其他人员的课节）。"
                    : modalKind === "reassign"
                      ? "勾选后，将原分配人名下自所选日期起的后续同一时段一并改派给新人员。"
                      : modalKind === "relock"
                        ? "勾选后，将原分配人名下自所选日期起的后续同一时段一并收回并重新锁定。"
                        : "勾选后，自所选日期起后续同一时段的锁课与分配均将取消，恢复公共可约。"}
              </small>
            </span>
          </label>

          <Field label="备注（选填）">
            <textarea
              rows={2}
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder={
                modalKind === "lock"
                  ? "如：A 类优质老师黄金时段，预留高敏学员"
                  : modalKind === "unlock" || modalKind === "reassign"
                    ? "如：预留给被动换老师学员 XXX"
                    : "可补充本次调整原因"
              }
            />
          </Field>
        </div>
      </Modal>
    </div>
  );
}
