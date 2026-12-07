export const DEMO_DATE = "2026-10-31";
export const DEMO_NOW = Date.parse(DEMO_DATE + "T18:00:00+08:00");

let demoClockEnabled = false;

export function configureDemoClock() {
  demoClockEnabled = true;
}

export function isDemoClockEnabled() {
  return demoClockEnabled;
}

export function operationsNow() {
  return demoClockEnabled ? DEMO_NOW : Date.now();
}

const BEIJING_OFFSET_MS = 8 * 3600_000;
const EXPLICIT_TZ_RE = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/** Format an ISO timestamp or local datetime string into Beijing (UTC+8) HH:mm clock time. */
export function formatBeijingClock(value?: string): string {
  const v = (value || "").trim();
  if (!v) return "";
  if (/^([01]\d|2[0-3]):[0-5]\d/.test(v)) return v.slice(0, 5);
  if (EXPLICIT_TZ_RE.test(v)) {
    const ms = Date.parse(v);
    if (Number.isFinite(ms)) {
      return new Date(ms + BEIJING_OFFSET_MS).toISOString().slice(11, 16);
    }
  }
  const normalized = v.replace("T", " ");
  return normalized.length >= 16 ? normalized.slice(11, 16) : "";
}

/** Format an ISO timestamp or local datetime string into Beijing (UTC+8) YYYY-MM-DD HH:mm:ss. */
export function formatBeijingDateTime(value?: string): string {
  const v = (value || "").trim();
  if (!v) return "";
  if (EXPLICIT_TZ_RE.test(v)) {
    const ms = Date.parse(v);
    if (Number.isFinite(ms)) {
      return new Date(ms + BEIJING_OFFSET_MS).toISOString().replace("T", " ").slice(0, 19);
    }
  }
  return v.replace("T", " ").slice(0, 19);
}
