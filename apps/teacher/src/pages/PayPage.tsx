import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight,
  ImagePlus,
  Wallet,
} from "lucide-react";
import {
  canEditReportInPayPeriod,
  DEMO_TODAY,
  formatBeijingDateTime,
  hasPostClassPhoto,
  lessonPayPeriod,
  requiresPostClassPhoto,
  roundPay,
  translateSystemReasonToEn,
  type Lesson,
  type PayEntry,
  type Student,
} from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { MonthSwitcher } from "../components/MonthSwitcher";
import { formatCountUnit } from "../utils";

type CategoryFilter = "all" | "底薪" | "奖金" | "扣款" | "人工调整";

function formatPayNumber(v: number) {
  return roundPay(v).toLocaleString("en-US", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });
}

function formatEntryDateKey(rawDate: string): string {
  const trimmed = rawDate.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  return formatBeijingDateTime(trimmed).slice(0, 10) || trimmed;
}

function formatEntryShortDate(rawDate: string): string {
  const ymd = formatEntryDateKey(rawDate);
  if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
    return ymd.slice(5).replace("-", "/");
  }
  return rawDate.trim().slice(5).replace("-", "/");
}

function formatHeroAmount(v: number) {
  const rounded = roundPay(v);
  return `${rounded < 0 ? "−" : ""}${formatPayNumber(Math.abs(rounded))}`;
}

function formatSignedAmount(v: number) {
  const rounded = roundPay(v);
  if (rounded === 0) return "0";
  return `${rounded > 0 ? "+" : "−"}${formatPayNumber(Math.abs(rounded))}`;
}

function toMinute(clock: string) {
  const [h, m] = clock.split(":").map(Number);
  return h * 60 + m;
}

function studentDisplayName(student: Student | undefined, language: "zh" | "en") {
  if (!student) return "";
  return language === "en"
    ? student.englishName || student.name
    : student.chineseName || student.name;
}

function formatPeriodShortLabel(period: string, language: "zh" | "en") {
  const month = period.slice(0, 7).replace("-", "/");
  const isFirst = period.endsWith("-1");
  return language === "zh"
    ? `${month} ${isFirst ? "上半月" : "下半月"}`
    : `${month} ${isFirst ? "1st half" : "2nd half"}`;
}

function categoryTagInfo(
  category: PayEntry["category"],
  t: ReturnType<typeof useTeacherPortal>["t"],
) {
  switch (category) {
    case "底薪":
      return { label: t("payTagBase"), cls: "info" };
    case "奖金":
      return { label: t("payTagBonus"), cls: "good" };
    case "扣款":
      return { label: t("payTagDeduction"), cls: "bad" };
    default:
      return { label: t("payTagAdjustment"), cls: "warn" };
  }
}

function localizePayTitle(
  entry: PayEntry,
  t: ReturnType<typeof useTeacherPortal>["t"],
) {
  if (entry.key.startsWith("op:")) return t("payEntryOpFixedSlot");
  if (entry.key.startsWith("reversal:leave:")) return t("payEntryOpLeaveReversal");
  if (entry.key.startsWith("reversal:")) return t("payEntryOpReversal");
  switch (entry.title) {
    case "NP 正常完课":
      return t("payEntryCompletedLesson");
    case "NP 学员缺席":
      return t("payEntryStudentAbsent");
    case "NP 操作失误（学员已通知）":
    case "NP CS失误（学员已通知）":
      return t("payEntryCsErrorPay");
    case "OP 固定时段":
      return t("payEntryOpFixedSlot");
    case "OP 请假底薪扣减":
      return t("payEntryOpLeaveReversal");
    case "OP 底薪冲减":
      return t("payEntryOpReversal");
    case "网络取消核定课酬":
      return t("payEntryNetworkPay");
    case "好评奖":
      return t("payEntryPraiseBonus");
    case "复购奖":
      return t("payEntryRenewalBonus");
    case "全勤奖":
      return t("payEntryFullAttendance");
    case "迟到或早退":
      return t("payEntryLateDeduction");
    case "老师迟到":
      return t("payEntryLateArrivalDeduction");
    case "老师早退":
      return t("payEntryEarlyLeaveDeduction");
    case "老师缺席":
    case "老师学员缺席":
      return t("payEntryAbsentDeduction");
    case "老师取消":
    case "老师取消24h内":
    case "老师取消1-5天":
      return t("payEntryCancelDeduction");
    case "老师网络设备问题":
      return t("payEntryTeacherNetworkDeduction");
    case "差评扣款":
      return t("payEntryComplaintDeduction");
    case "已确认扣款":
      return t("payEntryConfirmedDeduction");
    case "人工加款":
      return t("payEntryManualAdd");
    case "人工扣款":
      return t("payEntryManualDeduct");
    default:
      return entry.title;
  }
}

function localizeLegacyPayDetail(raw: string, language: "zh" | "en"): string {
  const cleaned = raw
    .replace(/\s*\/\s*SO\s*[^×]*/gi, "")
    .replaceAll("₱", "")
    .trim();
  if (language === "zh" || !cleaned) return cleaned;
  const lateMatch = cleaned.match(/^迟到\s*(\d+(?:\.\d+)?)\s*分钟$/);
  if (lateMatch) return `Late ${lateMatch[1]} min`;
  const earlyMatch = cleaned.match(/^早退\s*(\d+(?:\.\d+)?)\s*分钟$/);
  if (earlyMatch) return `Early leave ${earlyMatch[1]} min`;
  const combinedMatch = cleaned.match(/^迟到或早退\s*(\d+(?:\.\d+)?)\s*分钟$/);
  if (combinedMatch) return `Late / early leave ${combinedMatch[1]} min`;
  return translateSystemReasonToEn(cleaned);
}

function formatTeacherPayBasis(
  entry: PayEntry,
  language: "zh" | "en",
  rules: { lateCap?: number } | undefined,
  adjustmentNotes: Map<string, string>,
) {
  const isZh = language === "zh";
  const unitLabel =
    entry.quantityUnit === "分钟"
      ? isZh
        ? "分钟"
        : "min"
      : entry.quantityUnit === "次"
        ? isZh
          ? "次"
          : "item"
        : isZh
          ? "课时"
          : entry.quantity === 1
            ? "unit"
            : "units";

  if (entry.category === "底薪") {
    if (entry.quantity !== undefined && entry.teacherUnitPrice !== undefined) {
      const qty = formatPayNumber(entry.quantity);
      const rate = formatPayNumber(entry.teacherUnitPrice);
      if (entry.key.startsWith("reversal:leave:")) {
        return isZh
          ? `已批请假时段扣回 · ${qty} ${unitLabel} × ${rate}`
          : `Approved leave reversal · ${qty} ${unitLabel} × ${rate}`;
      }
      if (entry.payRatio === -1) {
        return isZh
          ? `按原课酬扣回 · ${qty} ${unitLabel} × ${rate}`
          : `Schedule reversal · ${qty} ${unitLabel} × ${rate}`;
      }
      if (entry.payRatio !== undefined && entry.payRatio !== 1) {
        return `${qty} ${unitLabel} × ${rate} × ${Math.round(entry.payRatio * 100)}%`;
      }
      return `${qty} ${unitLabel} × ${rate}`;
    }
    return entry.detail
      .replace(/\s*\/\s*SO\s*[^×]*/gi, "")
      .replace(/老师\s*/g, "")
      .replaceAll("₱", "")
      .trim();
  }

  if (entry.category === "奖金") {
    if (entry.key.startsWith("praise:")) {
      return isZh
        ? "本期该学员首条确认好评"
        : "First verified praise for this student in period";
    }
    if (entry.key.startsWith("renewal:")) {
      return isZh
        ? "学员续费前最后一节完课"
        : "Final completed lesson before student renewal";
    }
    if (entry.key === "attendance-award") {
      const unitsMatch = entry.detail.match(/(\d+(?:\.\d+)?)/);
      const units = unitsMatch ? unitsMatch[1] : "";
      return isZh
        ? `当期满勤达标奖励${units ? `（${units} 课时）` : ""}`
        : `Full attendance bonus${units ? ` (${units} units)` : ""}`;
    }
  }

  if (entry.category === "扣款") {
    if (entry.quantityUnit === "分钟" && entry.quantity !== undefined && entry.teacherUnitPrice !== undefined) {
      const mins = formatPayNumber(entry.quantity);
      const perMin = formatPayNumber(entry.teacherUnitPrice);
      const uncapped = roundPay(entry.quantity * entry.teacherUnitPrice);
      const capped = rules?.lateCap !== undefined && Math.abs(entry.teacher) < uncapped;
      return isZh
        ? `${mins} 分钟 × ${perMin}/分钟${capped ? "（已达单节上限）" : ""}`
        : `${mins} min × ${perMin}/min${capped ? " (capped)" : ""}`;
    }
    if (entry.key.startsWith("complaint:") && entry.teacherUnitPrice !== undefined) {
      const fee = formatPayNumber(entry.teacherUnitPrice);
      const pct = Math.round((entry.payRatio ?? 1) * 100);
      return isZh ? `涉事课酬 ${fee} × ${pct}%` : `Lesson fee ${fee} × ${pct}%`;
    }
    if (
      entry.quantity !== undefined &&
      entry.teacherUnitPrice !== undefined &&
      entry.payRatio !== undefined
    ) {
      if (entry.payRatio === 1) {
        const qty = formatPayNumber(entry.quantity);
        const unitFine = formatPayNumber(entry.teacherUnitPrice);
        return isZh
          ? `${qty} ${unitLabel} × ${unitFine}/${unitLabel}`
          : `${qty} ${unitLabel} × ${unitFine}/${unitLabel}`;
      }
      const fee = formatPayNumber(entry.quantity * entry.teacherUnitPrice);
      const mult = formatPayNumber(entry.payRatio);
      return isZh ? `课时费 ${fee} × ${mult} 倍` : `Lesson fee ${fee} × ${mult}x`;
    }
    return localizeLegacyPayDetail(entry.detail, language);
  }

  if (entry.category === "人工调整") {
    const matched = adjustmentNotes.get(entry.key);
    if (matched) return matched;
    return entry.detail
      .replace(/\s*·\s*[^·]+$/, "")
      .replaceAll("₱", "")
      .trim();
  }

  return localizeLegacyPayDetail(entry.detail, language);
}

export function PayPage() {
  const {
    data,
    teacher,
    lessons,
    students,
    feedback,
    reports,
    studentCancelMinutes,
    language,
    lessonEndClock,
    go,
    t,
  } = useTeacherPortal();

  const currentPeriod = lessonPayPeriod(DEMO_TODAY);
  const confirmedRecords = useMemo(
    () =>
      (data.halfMonthPayroll ?? [])
        .filter(
          (item) =>
            item.teacherId === teacher?.id && item.status !== "待确认",
        )
        .slice()
        .sort((a, b) => b.period.localeCompare(a.period)),
    [data.halfMonthPayroll, teacher?.id],
  );
  const latestConfirmed = confirmedRecords[0];

  const [month, setMonth] = useState(() => {
    const hasCurrent = confirmedRecords.some(
      (item) => item.period === currentPeriod,
    );
    const initialPeriod = hasCurrent
      ? currentPeriod
      : latestConfirmed?.period || currentPeriod;
    return initialPeriod.slice(0, 7);
  });
  const [half, setHalf] = useState<"1" | "2">(() => {
    const hasCurrent = confirmedRecords.some(
      (item) => item.period === currentPeriod,
    );
    const initialPeriod = hasCurrent
      ? currentPeriod
      : latestConfirmed?.period || currentPeriod;
    return initialPeriod.endsWith("-2") ? "2" : "1";
  });
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>("all");
  const userPickedPeriod = useRef(false);

  useEffect(() => {
    if (userPickedPeriod.current || !latestConfirmed) return;
    const hasCurrent = confirmedRecords.some(
      (item) => item.period === currentPeriod,
    );
    if (hasCurrent) return;
    setMonth(latestConfirmed.period.slice(0, 7));
    setHalf(latestConfirmed.period.endsWith("-2") ? "2" : "1");
  }, [confirmedRecords, currentPeriod, latestConfirmed]);

  const period = `${month}-${half}`;
  const record = confirmedRecords.find((item) => item.period === period);

  const missingPhotoLessons = !record
    ? lessons.filter(
        (l) =>
          lessonPayPeriod(l.date) === period &&
          l.status !== "未开始" &&
          l.status !== "已取消" &&
          canEditReportInPayPeriod(data, l) &&
          requiresPostClassPhoto(l, studentCancelMinutes) &&
          !hasPostClassPhoto(reports, l.id),
      )
    : [];

  const rows = useMemo(
    () =>
      (record?.snapshot?.rows ?? []).filter(
        (r) =>
          !(r.category === "人工调整" && r.teacher === 0) &&
          r.category !== "等待" &&
          r.category !== "待核",
      ),
    [record],
  );

  const baseRows = rows.filter((r) => r.category === "底薪");
  const bonusRows = rows.filter((r) => r.category === "奖金");
  const deductionRows = rows.filter((r) => r.category === "扣款");
  const adjustRows = rows.filter((r) => r.category === "人工调整");

  const sumRows = (list: typeof rows) =>
    roundPay(list.reduce((acc, r) => acc + r.teacher, 0));

  const basePay = sumRows(baseRows);
  const bonusPay = sumRows(bonusRows);
  const deductionPay = sumRows(deductionRows);
  const adjustmentPay = sumRows(adjustRows);
  const totalPay = sumRows(rows);

  const isOpMode =
    record?.snapshot?.mode === "OP" ||
    baseRows.some((r) => r.key.startsWith("op:"));

  const baseCountLabel = useMemo(() => {
    if (isOpMode) {
      const slotCount = baseRows.filter((r) => r.key.startsWith("op:")).length;
      const netUnits = roundPay(
        baseRows.reduce(
          (acc, r) =>
            acc + (r.payRatio === -1 ? -(r.quantity ?? 0) : (r.quantity ?? 0)),
          0,
        ),
      );
      if (slotCount > 0 && netUnits > 0) {
        return `${formatCountUnit(slotCount, language, t("paySlotsShort"), "slot", "slots")} · ${formatCountUnit(netUnits, language, t("payUnitsShort"), "unit", "units", formatPayNumber(netUnits))}`;
      }
      if (slotCount > 0) {
        return formatCountUnit(slotCount, language, t("paySlotsShort"), "slot", "slots");
      }
      return formatCountUnit(netUnits, language, t("payUnitsShort"), "unit", "units", formatPayNumber(netUnits));
    }
    const totalUnits = roundPay(
      baseRows.reduce((acc, r) => acc + (r.quantity ?? 0), 0),
    );
    if (totalUnits > 0) {
      return `${formatCountUnit(baseRows.length, language, t("lessonsShortUnit"), "lesson", "lessons")} · ${formatCountUnit(totalUnits, language, t("payUnitsShort"), "unit", "units", formatPayNumber(totalUnits))}`;
    }
    return formatCountUnit(baseRows.length, language, t("lessonsShortUnit"), "lesson", "lessons");
  }, [baseRows, isOpMode, language, t]);

  const adjustmentNotes = useMemo(
    () =>
      new Map(
        (record?.adjustments ?? [])
          .filter((adj) => adj.side === "teacher")
          .map((adj) => [adj.key, adj.note]),
      ),
    [record?.adjustments],
  );

  const lessonById = useMemo(
    () => new Map(lessons.map((l) => [l.id, l])),
    [lessons],
  );
  const studentById = useMemo(
    () => new Map(students.map((s) => [s.id, s])),
    [students],
  );
  const feedbackById = useMemo(
    () => new Map(feedback.map((f) => [f.id, f])),
    [feedback],
  );

  const findEntryLesson = (entry: PayEntry): Lesson | undefined => {
    if (entry.lessonId && lessonById.has(entry.lessonId)) {
      return lessonById.get(entry.lessonId);
    }
    if (entry.source && lessonById.has(entry.source)) {
      return lessonById.get(entry.source);
    }
    return undefined;
  };

  const opSlotBookedNames = (entry: PayEntry) => {
    if (!entry.source.includes("–")) return "";
    const [from, to] = entry.source.split("–");
    const slotStart = toMinute(from);
    const slotEnd = to === "23:59" ? 24 * 60 : toMinute(to);
    const seen = new Set<string>();
    const names: string[] = [];
    for (const lesson of lessons) {
      if (lesson.date !== entry.date || lesson.status === "已取消") continue;
      const start = toMinute(lesson.time);
      const end = start + lesson.duration;
      if (start >= slotEnd || end <= slotStart) continue;
      const name = studentDisplayName(studentById.get(lesson.studentId), language);
      if (name && !seen.has(name)) {
        seen.add(name);
        names.push(name);
      }
    }
    return names.join(language === "zh" ? "、" : ", ");
  };

  const findEntryContext = (entry: PayEntry) => {
    const dateShort = formatEntryShortDate(entry.date);
    const lesson = findEntryLesson(entry);
    let timeText = "";
    let studentName = "";

    if (lesson) {
      timeText = `${lesson.time}–${lessonEndClock(lesson.time, lesson.duration)}`;
      studentName = studentDisplayName(studentById.get(lesson.studentId), language);
    } else if (
      entry.key.startsWith("op:") ||
      entry.key.startsWith("reversal:leave:")
    ) {
      timeText = entry.source;
      studentName = entry.key.startsWith("op:") ? opSlotBookedNames(entry) : "";
    } else if (
      entry.key.startsWith("praise:") ||
      entry.key.startsWith("complaint:")
    ) {
      const fb = feedbackById.get(entry.source);
      const targetStudentId = fb?.studentId || entry.studentId;
      if (targetStudentId) {
        studentName = studentDisplayName(studentById.get(targetStudentId), language);
      }
    } else if (entry.key.startsWith("renewal:")) {
      const credit = data.credits.find(
        (c) => (c.purchaseId || c.id) === entry.source,
      );
      if (credit) {
        studentName = studentDisplayName(studentById.get(credit.studentId), language);
      }
    }

    return {
      lesson,
      timeSort: lesson?.time || (timeText ? timeText.slice(0, 5) : ""),
      contextLine: [dateShort, timeText, studentName].filter(Boolean).join(" · "),
    };
  };

  const sortedRows = useMemo(() => {
    return rows
      .slice()
      .sort((a, b) => {
        const byDate = formatEntryDateKey(a.date).localeCompare(
          formatEntryDateKey(b.date),
        );
        if (byDate !== 0) return byDate;
        const ctxA = findEntryContext(a).timeSort;
        const ctxB = findEntryContext(b).timeSort;
        return ctxA.localeCompare(ctxB);
      });
  }, [rows, lessons, students, feedback, language]);

  const filteredRows =
    categoryFilter === "all"
      ? sortedRows
      : sortedRows.filter((r) => r.category === categoryFilter);

  const filterTabs: { id: CategoryFilter; label: string; count: number }[] = [
    { id: "all", label: t("payFilterAll"), count: sortedRows.length },
    ...(baseRows.length
      ? [{ id: "底薪" as const, label: t("payBase"), count: baseRows.length }]
      : []),
    ...(bonusRows.length
      ? [{ id: "奖金" as const, label: t("payBonus"), count: bonusRows.length }]
      : []),
    ...(deductionRows.length
      ? [
          {
            id: "扣款" as const,
            label: t("payDeduction"),
            count: deductionRows.length,
          },
        ]
      : []),
    ...(adjustRows.length
      ? [
          {
            id: "人工调整" as const,
            label: t("payAdjustment"),
            count: adjustRows.length,
          },
        ]
      : []),
  ];

  const toggleSummaryCategory = (cat: Exclude<CategoryFilter, "all">, count: number) => {
    if (!count) return;
    setCategoryFilter((prev) => (prev === cat ? "all" : cat));
  };

  const switchToPeriod = (targetPeriod: string) => {
    userPickedPeriod.current = true;
    setMonth(targetPeriod.slice(0, 7));
    setHalf(targetPeriod.endsWith("-2") ? "2" : "1");
    setCategoryFilter("all");
  };

  const rangeText =
    half === "1"
      ? `${month.replace("-", "/")}/01 – ${month.slice(5, 7)}/15`
      : `${month.replace("-", "/")}/16 – ${month.slice(5, 7)}/${new Date(
          Number(month.slice(0, 4)),
          Number(month.slice(5, 7)),
          0,
        ).getDate()}`;

  const summaryItems: {
    category: Exclude<CategoryFilter, "all">;
    label: string;
    countText: string;
    amount: number;
    count: number;
  }[] = [
    {
      category: "底薪",
      label: t("payBase"),
      countText: baseCountLabel,
      amount: basePay,
      count: baseRows.length,
    },
    {
      category: "奖金",
      label: t("payBonus"),
      countText: formatCountUnit(bonusRows.length, language, t("itemsShortUnit"), "item", "items"),
      amount: bonusPay,
      count: bonusRows.length,
    },
    {
      category: "扣款",
      label: t("payDeduction"),
      countText: formatCountUnit(deductionRows.length, language, t("itemsShortUnit"), "item", "items"),
      amount: deductionPay,
      count: deductionRows.length,
    },
    {
      category: "人工调整",
      label: t("payAdjustment"),
      countText: formatCountUnit(adjustRows.length, language, t("itemsShortUnit"), "item", "items"),
      amount: adjustmentPay,
      count: adjustRows.length,
    },
  ];

  return (
    <SubpageShell title={t("payTitle")} fallback="/me">
      <MonthSwitcher
        month={month}
        onChange={(nextMonth) => {
          userPickedPeriod.current = true;
          setMonth(nextMonth);
          setCategoryFilter("all");
        }}
      />

      <div className="th5-seg" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={half === "1"}
          className={half === "1" ? "on" : ""}
          onClick={() => {
            userPickedPeriod.current = true;
            setHalf("1");
            setCategoryFilter("all");
          }}
        >
          {t("firstHalfMonth")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={half === "2"}
          className={half === "2" ? "on" : ""}
          onClick={() => {
            userPickedPeriod.current = true;
            setHalf("2");
            setCategoryFilter("all");
          }}
        >
          {t("secondHalfMonth")}
        </button>
      </div>

      {missingPhotoLessons.length > 0 ? (
        <button
          type="button"
          className="th5-notice th5-banner"
          onClick={() => go(`/lessons/${missingPhotoLessons[0].id}`)}
        >
          <ImagePlus size={20} />
          <div className="th5-grow">
            <b>
              {missingPhotoLessons.length}
              {missingPhotoLessons.length === 1
                ? t("missingPhotoPayBannerTitleSingular")
                : t("missingPhotoPayBannerTitle")}
            </b>
            <p>{t("missingPhotoPayBannerDesc")}</p>
          </div>
          <ChevronRight size={16} />
        </button>
      ) : null}

      {record ? (
        <>
          <div className="th5-hero th5-arc th5-payhero">
            <div className="th5-herohead">
              <span className="th5-withicon">
                <Wallet size={18} />
                <span>{t("payTotalLabel")}</span>
              </span>
              <span className="th5-tag good">
                {record.status === "已发放"
                  ? t("payStatusPaid")
                  : t("payStatusConfirmed")}
              </span>
            </div>
            <h2>
              <span>{formatHeroAmount(totalPay)}</span>
              <span className="th5-pay-currency">{t("payCurrencyUnit")}</span>
            </h2>
            <div className="th5-infoText">{rangeText}</div>
          </div>

          <div className="th5-sectionhead">
            <h2>{t("paySummaryHeading")}</h2>
          </div>

          <div className="th5-card th5-totals">
            {summaryItems.map((item) => {
              const active = categoryFilter === item.category;
              const amtCls =
                item.amount > 0 ? "pos" : item.amount < 0 ? "neg" : "zero";
              if (item.count > 0) {
                return (
                  <button
                    key={item.category}
                    type="button"
                    aria-pressed={active}
                    className={`th5-pay-sumrow ${active ? "on" : ""}`}
                    onClick={() => toggleSummaryCategory(item.category, item.count)}
                  >
                    <b>{item.label}</b>
                    <span className="th5-grow">{item.countText}</span>
                    <b className={`th5-pay-amt ${amtCls}`}>
                      {formatSignedAmount(item.amount)}
                    </b>
                  </button>
                );
              }
              return (
                <div key={item.category}>
                  <b>{item.label}</b>
                  <span className="th5-grow">{item.countText}</span>
                  <b className={`th5-pay-amt ${amtCls}`}>
                    {formatSignedAmount(item.amount)}
                  </b>
                </div>
              );
            })}
          </div>

          <div className="th5-sectionhead">
            <h2>{t("payDetailsTitle")}</h2>
            <small>
              {formatCountUnit(sortedRows.length, language, t("itemsShortUnit"), "item", "items")}
            </small>
          </div>

          {sortedRows.length > 0 ? (
            <>
              <div className="th5-chips th5-pay-filters" role="tablist">
                {filterTabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={categoryFilter === tab.id}
                    className={`th5-chip ${categoryFilter === tab.id ? "on" : ""}`}
                    onClick={() => setCategoryFilter(tab.id)}
                  >
                    <span>{tab.label}</span>
                    <span>({tab.count})</span>
                  </button>
                ))}
              </div>

              <div className="th5-card th5-pay-list th5-spaced">
                {filteredRows.length > 0 ? (
                  filteredRows.map((entry) => {
                    const tag = categoryTagInfo(entry.category, t);
                    const { lesson, contextLine } = findEntryContext(entry);
                    const basis = formatTeacherPayBasis(
                      entry,
                      language,
                      record.snapshot?.rules,
                      adjustmentNotes,
                    );
                    const amtCls =
                      entry.teacher > 0
                        ? "pos"
                        : entry.teacher < 0
                          ? "neg"
                          : "zero";

                    const inner = (
                      <>
                        <div className="th5-pay-item-main">
                          <div className="th5-pay-item-head">
                            <span className={`th5-tag ${tag.cls}`}>{tag.label}</span>
                            <span className="th5-pay-item-title">
                              {localizePayTitle(entry, t)}
                            </span>
                          </div>
                          {contextLine ? (
                            <div className="th5-pay-item-ctx">{contextLine}</div>
                          ) : null}
                          {basis ? (
                            <div className="th5-pay-item-basis">{basis}</div>
                          ) : null}
                        </div>
                        <div className="th5-pay-item-side">
                          <b className={`th5-pay-amt ${amtCls}`}>
                            {formatSignedAmount(entry.teacher)}
                          </b>
                          {lesson ? (
                            <ChevronRight size={15} className="th5-pay-chevron" />
                          ) : null}
                        </div>
                      </>
                    );

                    return lesson ? (
                      <button
                        key={entry.key}
                        type="button"
                        className="th5-pay-item th5-pay-jumpbtn"
                        onClick={() => go(`/lessons/${lesson.id}`)}
                      >
                        {inner}
                      </button>
                    ) : (
                      <div key={entry.key} className="th5-pay-item">
                        {inner}
                      </div>
                    );
                  })
                ) : (
                  <div className="th5-pay-empty">{t("payDetailsEmptyFilter")}</div>
                )}
              </div>
            </>
          ) : (
            <div className="th5-card th5-pay-list">
              <div className="th5-pay-empty">{t("noPayDetails")}</div>
            </div>
          )}
        </>
      ) : (
        <div className={`th5-empty ${missingPhotoLessons.length ? "th5-spaced" : ""}`}>
          <Wallet size={28} />
          <h3>{t("payPendingTitle")}</h3>
          <p className="th5-sub">{t("payPendingDesc")}</p>
          {latestConfirmed ? (
            <button
              type="button"
              className="th5-plainlink th5-spaced"
              onClick={() => switchToPeriod(latestConfirmed.period)}
            >
              {t("payViewLatestConfirmed")} ({formatPeriodShortLabel(latestConfirmed.period, language)}) ›
            </button>
          ) : null}
        </div>
      )}
    </SubpageShell>
  );
}
