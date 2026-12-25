import { z } from "zod";

export const accountPasswordHint =
  "8–16 位，须同时包含大小写英文字母、数字和英文符号。";

export const accountPasswordHintEn =
  "8–16 characters, including uppercase and lowercase letters, numbers, and ASCII symbols.";

export const accountPasswordSchema = z
  .string()
  .min(8, "密码长度须为 8–16 位")
  .max(16, "密码长度须为 8–16 位")
  .regex(/^[\x21-\x7e]+$/, "密码只允许英文字母、数字和英文符号")
  .regex(
    /^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])(?=.*[^A-Za-z0-9])/,
    accountPasswordHint,
  );

export function validateAccountPassword(
  password: string,
  language: "zh" | "en" = "zh",
): string | null {
  if (language === "zh") {
    const parsed = accountPasswordSchema.safeParse(password);
    return parsed.success
      ? null
      : parsed.error.issues[0]?.message || accountPasswordHint;
  }
  if (password.length < 8 || password.length > 16) {
    return "Password must be 8–16 characters.";
  }
  if (!/^[\x21-\x7e]+$/.test(password)) {
    return "Password may only contain English letters, numbers, and ASCII symbols.";
  }
  if (!/^(?=.*[A-Z])(?=.*[a-z])(?=.*[0-9])(?=.*[^A-Za-z0-9])/.test(password)) {
    return accountPasswordHintEn;
  }
  return null;
}

export const teacherLoginSchema = z
  .string()
  .trim()
  .min(3, "登录账号至少 3 个字符")
  .max(64, "登录账号最多 64 个字符")
  .regex(/^\S+$/, "登录账号不能包含空格或换行");

const UPPER = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const LOWER = "abcdefghijkmnopqrstuvwxyz";
const DIGITS = "23456789";
const SYMBOLS = "!@#$%^&*_-+=";
const ALL = UPPER + LOWER + DIGITS + SYMBOLS;

function randomIndex(max: number): number {
  const arr = new Uint32Array(1);
  globalThis.crypto.getRandomValues(arr);
  return arr[0] % max;
}

/** Generate a random password guaranteed to satisfy accountPasswordSchema. */
export function generateCompliantPassword(length = 12): string {
  const safeLength = Math.max(8, Math.min(16, Math.floor(length)));
  const chars = [
    UPPER[randomIndex(UPPER.length)],
    LOWER[randomIndex(LOWER.length)],
    DIGITS[randomIndex(DIGITS.length)],
    SYMBOLS[randomIndex(SYMBOLS.length)],
  ];
  while (chars.length < safeLength) {
    chars.push(ALL[randomIndex(ALL.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomIndex(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  const password = chars.join("");
  return accountPasswordSchema.parse(password);
}

/** Mask mobile phones, email addresses, and staff usernames appropriately for list display. */
export function maskLoginIdentifier(value?: string): string {
  const v = (value || "").trim();
  if (!v) return "—";
  if (/^\d{11}$/.test(v)) {
    return `${v.slice(0, 3)}****${v.slice(-4)}`;
  }
  const at = v.indexOf("@");
  if (at > 0 && at < v.length - 1) {
    const local = v.slice(0, at);
    const domain = v.slice(at + 1);
    const keep = local.length <= 2 ? 1 : local.length <= 4 ? 2 : 3;
    return `${local.slice(0, keep)}***@${domain}`;
  }
  if (v.length <= 2) return `${v[0]}*`;
  if (v.length <= 5) return `${v.slice(0, 2)}***`;
  return `${v.slice(0, 3)}***${v.slice(-2)}`;
}
