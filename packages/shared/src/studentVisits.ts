import { DEMO_TODAY, type DemoState, type Student, type StudentVisitSummaryEntry } from "./model";

export const VISIT_TAGS = ["首周", "首月", "每月", "换老师后首周", "续费跟进"] as const;
export type VisitTag = (typeof VISIT_TAGS)[number];

export const LEGACY_STAGE_TO_VISIT_TAG: Record<string, VisitTag> = {
  首三节: "首周",
  首周: "首周",
  首月: "首月",
  每月: "每月",
  换师后三节: "换老师后首周",
  换老师后首周: "换老师后首周",
  续费跟进: "续费跟进",
};

export const LEGACY_ROSTER_MONTH_TO_YM: Record<string, string> = {
  "6月": "2026-06",
  "7月": "2026-07",
  "8月": "2026-08",
  "9月": "2026-09",
  "10月": "2026-10",
  "11月": "2026-11",
};

export const YM_TO_LEGACY_ROSTER_MONTH: Record<string, string> = Object.fromEntries(
  Object.entries(LEGACY_ROSTER_MONTH_TO_YM).map(([label, ym]) => [ym, label]),
);

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidVisitMonth(month: string): boolean {
  return MONTH_RE.test(month);
}

export function monthCycleKey(month: string): string {
  if (!isValidVisitMonth(month)) {
    throw new Error(`无效的回访月份：${month}`);
  }
  return `month:${month}`;
}

export function parseMonthCycleKey(cycleKey: string): string | null {
  if (!cycleKey.startsWith("month:")) return null;
  const month = cycleKey.slice(6);
  return isValidVisitMonth(month) ? month : null;
}

export function currentVisitMonth(today = DEMO_TODAY): string {
  const ym = today.slice(0, 7);
  return isValidVisitMonth(ym) ? ym : "2026-10";
}

export function shiftMonth(ym: string, delta: number): string {
  if (!isValidVisitMonth(ym)) return currentVisitMonth();
  const [yearStr, monthStr] = ym.split("-");
  const date = new Date(Date.UTC(Number(yearStr), Number(monthStr) - 1 + delta, 1));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}-${m}`;
}

export function recentVisitMonths(baseMonth = currentVisitMonth(), count = 3): string[] {
  const months: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    months.push(shiftMonth(baseMonth, -i));
  }
  return months;
}

export function formatVisitCycleLabel(cycleKey: string, currentYear = currentVisitMonth().slice(0, 4)): string {
  const ym = parseMonthCycleKey(cycleKey);
  if (!ym) return cycleKey;
  const [y, m] = ym.split("-");
  const monthNum = Number(m);
  if (y === currentYear) return `${monthNum}月`;
  return `${y.slice(2)}年${monthNum}月`;
}

export function formatVisitExportHeader(cycleKey: string): string {
  const ym = parseMonthCycleKey(cycleKey);
  if (!ym) return cycleKey;
  const legacy = YM_TO_LEGACY_ROSTER_MONTH[ym];
  if (legacy) return legacy;
  const [y, m] = ym.split("-");
  return `${y}年${Number(m)}月回访`;
}

export function normalizeVisitTags(tags?: readonly string[]): VisitTag[] {
  if (!tags?.length) return [];
  const set = new Set<VisitTag>();
  for (const raw of tags) {
    const mapped = LEGACY_STAGE_TO_VISIT_TAG[raw.trim()];
    if (mapped) set.add(mapped);
  }
  return VISIT_TAGS.filter((tag) => set.has(tag));
}

export function formatVisitStarsText(stars: number, tags?: readonly string[]): string {
  const normalized = normalizeVisitTags(tags);
  if (!normalized.length) return `${stars}星`;
  return `${stars}星（${normalized.join("、")}）`;
}

export type VisitLikeEvent = {
  id: string;
  studentId?: string;
  type?: string;
  date: string;
  operator?: string;
  recordedAt?: string;
  visit?: {
    stage?: string;
    stars?: number;
    classStatusStars?: number;
    month?: string;
    tags?: string[];
  };
};

export function visitEventTags(event: {
  visit?: { stage?: string; tags?: string[] };
}): VisitTag[] {
  if (Array.isArray(event.visit?.tags)) {
    return normalizeVisitTags(event.visit.tags);
  }
  const stage = event.visit?.stage?.trim() || "";
  const mapped = LEGACY_STAGE_TO_VISIT_TAG[stage];
  return mapped ? [mapped] : [];
}

export function visitEventCycleKey(event: {
  date: string;
  visit?: { stage?: string; stars?: number; month?: string };
}): string | null {
  const stars = event.visit?.stars;
  if (stars === undefined || !Number.isInteger(stars) || stars < 1 || stars > 5) {
    return null;
  }
  const rawMonth = event.visit?.month?.trim() || event.date.slice(0, 7);
  return isValidVisitMonth(rawMonth) ? monthCycleKey(rawMonth) : null;
}

export function compareVisitRecency(
  a: { date: string; recordedAt?: string; eventId: string },
  b: { date: string; recordedAt?: string; eventId: string },
): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.recordedAt || "").localeCompare(b.recordedAt || "") ||
    a.eventId.localeCompare(b.eventId)
  );
}

export function applyVisitEventToSummary(
  summary: Record<string, StudentVisitSummaryEntry> | undefined,
  event: VisitLikeEvent,
): Record<string, StudentVisitSummaryEntry> | undefined {
  const key = visitEventCycleKey(event);
  if (!key || !event.visit?.stars) return summary;
  const next: Record<string, StudentVisitSummaryEntry> = summary ? { ...summary } : {};
  const existing = next[key];
  const tags = visitEventTags(event);
  const candidate: StudentVisitSummaryEntry = {
    stars: event.visit.stars,
    ...(event.visit.classStatusStars !== undefined
      ? { classStatusStars: event.visit.classStatusStars }
      : {}),
    ...(tags.length ? { tags } : {}),
    date: event.date,
    eventId: event.id,
    count: (existing?.count ?? 0) + 1,
    operator: event.operator || "",
    ...(event.recordedAt ? { recordedAt: event.recordedAt } : {}),
  };
  if (!existing) {
    next[key] = candidate;
    return next;
  }
  if (
    compareVisitRecency(
      { date: event.date, recordedAt: event.recordedAt, eventId: event.id },
      { date: existing.date, recordedAt: existing.recordedAt, eventId: existing.eventId },
    ) >= 0
  ) {
    next[key] = candidate;
  } else {
    next[key] = { ...existing, count: (existing.count ?? 1) + 1 };
  }
  return next;
}

export function buildVisitSummaryFromEvents(
  events: readonly VisitLikeEvent[],
): Record<string, StudentVisitSummaryEntry> | undefined {
  const visitEvents = events.filter(
    (ev) => ev.type === "回访" && visitEventCycleKey(ev) !== null,
  );
  if (!visitEvents.length) return undefined;
  const ordered = [...visitEvents].sort((a, b) =>
    compareVisitRecency(
      { date: a.date, recordedAt: a.recordedAt, eventId: a.id },
      { date: b.date, recordedAt: b.recordedAt, eventId: b.id },
    ),
  );
  let summary: Record<string, StudentVisitSummaryEntry> | undefined;
  for (const ev of ordered) {
    summary = applyVisitEventToSummary(summary, ev);
  }
  return summary;
}

function visitTagsEqual(a?: readonly string[], b?: readonly string[]): boolean {
  const na = normalizeVisitTags(a);
  const nb = normalizeVisitTags(b);
  return na.length === nb.length && na.every((tag, idx) => tag === nb[idx]);
}

function visitSummariesEqual(
  a: Record<string, StudentVisitSummaryEntry> | undefined,
  b: Record<string, StudentVisitSummaryEntry> | undefined,
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  const keysA = Object.keys(a).sort();
  const keysB = Object.keys(b).sort();
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i++) {
    const k = keysA[i];
    if (k !== keysB[i]) return false;
    const va = a[k];
    const vb = b[k];
    if (
      va.stars !== vb.stars ||
      va.classStatusStars !== vb.classStatusStars ||
      !visitTagsEqual(va.tags, vb.tags) ||
      va.date !== vb.date ||
      va.eventId !== vb.eventId ||
      (va.count ?? 1) !== (vb.count ?? 1) ||
      (va.operator ?? "") !== (vb.operator ?? "") ||
      (va.recordedAt ?? "") !== (vb.recordedAt ?? "")
    ) {
      return false;
    }
  }
  return true;
}

export function migrateStudentVisitSummaries(state: DemoState): boolean {
  const byStudent = new Map<string, VisitLikeEvent[]>();
  for (const ev of state.events) {
    if (!ev.studentId || ev.type !== "回访") continue;
    let list = byStudent.get(ev.studentId);
    if (!list) {
      list = [];
      byStudent.set(ev.studentId, list);
    }
    list.push(ev);
  }
  let changed = false;
  for (const student of state.students) {
    const events = byStudent.get(student.id) ?? [];
    if (!events.length) continue;
    const computed = buildVisitSummaryFromEvents(events);
    if (!computed) continue;
    if (!visitSummariesEqual(student.visitSummary, computed)) {
      student.visitSummary = computed;
      changed = true;
    }
  }
  return changed;
}

export type ResolvedStudentVisit =
  | {
      kind: "system";
      stars: number;
      classStatusStars?: number;
      tags: VisitTag[];
      date: string;
      eventId: string;
      count: number;
      operator: string;
    }
  | { kind: "legacy_star"; stars: number; tags: VisitTag[]; raw: string }
  | { kind: "legacy_text"; raw: string }
  | { kind: "empty" };

const EMPTY_LEGACY_VALUES = new Set(["", "/", "-", "—", "未回访"]);
const LEGACY_STAR_RE = /^([1-5])\s*星(?:\s*[（(]([^）)]+)[）)])?$/;

function readLegacyRosterVisitValue(
  fields: Record<string, string> | undefined,
  cycleKey: string,
): string {
  if (!fields) return "";
  const ym = parseMonthCycleKey(cycleKey);
  if (!ym) return "";
  const [y, m] = ym.split("-");
  const monthNum = Number(m);
  const candidates = [
    `${y}年${monthNum}月回访`,
    `${y}年${monthNum}月`,
    ...(YM_TO_LEGACY_ROSTER_MONTH[ym] ? [YM_TO_LEGACY_ROSTER_MONTH[ym]] : []),
  ];
  for (const key of candidates) {
    const val = (fields[key] ?? "").trim();
    if (val) return val;
  }
  return "";
}

export function resolveStudentCycleVisit(
  student: Pick<Student, "visitSummary" | "roster">,
  cycleKey: string,
): ResolvedStudentVisit {
  const sys = student.visitSummary?.[cycleKey];
  if (sys) {
    return {
      kind: "system",
      stars: sys.stars,
      ...(sys.classStatusStars !== undefined
        ? { classStatusStars: sys.classStatusStars }
        : {}),
      tags: normalizeVisitTags(sys.tags),
      date: sys.date,
      eventId: sys.eventId,
      count: sys.count ?? 1,
      operator: sys.operator ?? "",
    };
  }
  const raw = readLegacyRosterVisitValue(student.roster?.fields, cycleKey);
  if (EMPTY_LEGACY_VALUES.has(raw)) {
    return { kind: "empty" };
  }
  const starMatch = LEGACY_STAR_RE.exec(raw);
  if (starMatch) {
    const rawTags = starMatch[2]
      ? starMatch[2].split(/[、,，/]+/).map((item) => item.trim()).filter(Boolean)
      : [];
    return {
      kind: "legacy_star",
      stars: Number(starMatch[1]),
      tags: normalizeVisitTags(rawTags),
      raw,
    };
  }
  return { kind: "legacy_text", raw };
}

export function matchesVisitFilter(
  student: Pick<Student, "visitSummary" | "roster">,
  cycleKey: string,
  selectedValues: readonly string[],
  selectedTags: readonly string[] = [],
): boolean {
  if (!cycleKey) return true;
  if (selectedValues.length === 0 && selectedTags.length === 0) return true;
  const resolved = resolveStudentCycleVisit(student, cycleKey);
  if (selectedValues.length > 0) {
    const matchesUnvisited =
      selectedValues.includes("unvisited") &&
      (resolved.kind === "empty" || resolved.kind === "legacy_text");
    const matchesStar =
      (resolved.kind === "system" || resolved.kind === "legacy_star") &&
      selectedValues.includes(String(resolved.stars));
    if (!matchesUnvisited && !matchesStar) return false;
  }
  if (selectedTags.length > 0) {
    if (resolved.kind !== "system" && resolved.kind !== "legacy_star") {
      return false;
    }
    const normalizedFilterTags = normalizeVisitTags(selectedTags);
    if (!normalizedFilterTags.some((tag) => resolved.tags.includes(tag))) {
      return false;
    }
  }
  return true;
}

const ROSTER_MONTH_FIELD_RE = /^(\d{4})年(\d{1,2})月(?:回访)?$/;

export function collectExportExtraVisitMonths(
  students: readonly Pick<Student, "visitSummary" | "roster">[],
  baseMonth = currentVisitMonth(),
): string[] {
  const months = new Set<string>();
  for (const m of recentVisitMonths(baseMonth, 3)) {
    months.add(m);
  }
  for (const student of students) {
    for (const key of Object.keys(student.visitSummary ?? {})) {
      const ym = parseMonthCycleKey(key);
      if (ym) months.add(ym);
    }
    for (const fieldKey of Object.keys(student.roster?.fields ?? {})) {
      const match = ROSTER_MONTH_FIELD_RE.exec(fieldKey.trim());
      if (match) {
        const ym = `${match[1]}-${String(Number(match[2])).padStart(2, "0")}`;
        if (isValidVisitMonth(ym)) months.add(ym);
      }
    }
  }
  for (const legacyYm of Object.values(LEGACY_ROSTER_MONTH_TO_YM)) {
    months.delete(legacyYm);
  }
  return [...months].sort();
}
