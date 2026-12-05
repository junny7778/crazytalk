export const STUDENT_FEEDBACK_MIN_WORDS = 80;

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function countFeedbackWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter(Boolean).length;
}

export function feedbackPeriodForDate(date: string): string {
  const day = Number(date.slice(8, 10));
  return `${date.slice(0, 7)}-${day <= 15 ? 1 : 2}`;
}

export function formatCutoffOption(
  period: string,
  lang: "zh" | "en",
): string {
  const match = period.match(/^(\d{4})-(0[1-9]|1[0-2])-([12])$/);
  if (!match) return period;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const half = match[3];
  if (lang === "en") {
    const mon = SHORT_MONTHS[(month - 1) % 12];
    return `${mon} ${year} (${half === "1" ? "15th" : "End"})`;
  }
  return `${year}年${month}月（${half === "1" ? "15日截止" : "月末截止"}）`;
}

export function formatFeedbackCycleTitle(
  period: string,
  lang: "zh" | "en",
): string {
  const match = period.match(/^(\d{4})-(0[1-9]|1[0-2])-([12])$/);
  if (!match) return period;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const half = match[3];
  if (lang === "en") {
    const mon = SHORT_MONTHS[(month - 1) % 12];
    return `${mon} ${year} · ${half === "1" ? "1st Half" : "2nd Half"}`;
  }
  return `${year}年${month}月 · ${half === "1" ? "上半月" : "下半月"}`;
}

export function formatFeedbackDeadlineShort(
  period: string,
  lang: "zh" | "en",
): string {
  const match = period.match(/^(\d{4})-(0[1-9]|1[0-2])-([12])$/);
  if (!match) return period;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const half = match[3];
  const day = half === "1" ? 15 : new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (lang === "en") {
    return `Due ${SHORT_MONTHS[(month - 1) % 12]} ${day}`;
  }
  return `${String(month).padStart(2, "0")}/${String(day).padStart(2, "0")} 截止`;
}

export function formatFeedbackDateShort(
  isoOrDate: string,
  lang: "zh" | "en",
): string {
  const match = isoOrDate.match(/^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])/);
  if (!match) return isoOrDate.slice(0, 10);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (lang === "en") {
    return `${SHORT_MONTHS[(month - 1) % 12]} ${day}`;
  }
  return `${match[2]}/${match[3]}`;
}

function shiftMonthPeriod(year: number, month: number, deltaMonths: number) {
  const d = new Date(Date.UTC(year, month - 1 + deltaMonths, 1));
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
  };
}

export function buildCutoffOptions(
  anchorDate: string,
): { period: string; zhLabel: string; enLabel: string }[] {
  const anchorPeriod = feedbackPeriodForDate(anchorDate);
  const [y, m] = anchorPeriod.slice(0, 7).split("-").map(Number);
  const periods: string[] = [];
  for (let delta = -1; delta <= 2; delta++) {
    const { year, month } = shiftMonthPeriod(y, m, delta);
    const ym = `${year}-${String(month).padStart(2, "0")}`;
    periods.push(`${ym}-1`, `${ym}-2`);
  }
  return periods.map((period) => ({
    period,
    zhLabel: formatCutoffOption(period, "zh"),
    enLabel: formatCutoffOption(period, "en"),
  }));
}
