import { z } from "zod";

export const FEISHU_EVENT_TYPES = [
  "missed_checkin",
  "teacher_absence",
  "student_absence",
  "in_class_network",
  "leave_review",
  "teacher_leave",
  "teacher_leave_resolved",
  "offboard_notice",
  "offboard_rebooking",
  "student_frequent_cancel",
  "student_frequent_absence",
  "renewal_due",
  "sync_issue",
  "cancel_verify",
  "refund_stop",
  "near_term_booking",
] as const;

export type FeishuEventType = (typeof FEISHU_EVENT_TYPES)[number];

export const FEISHU_GROUP_SLOTS = ["ops", "tm", "tech", "all"] as const;
export type FeishuGroupSlot = (typeof FEISHU_GROUP_SLOTS)[number];

export const DEFAULT_EVENT_GROUP_SLOTS: Record<FeishuEventType, FeishuGroupSlot[]> = {
  missed_checkin: ["tm", "ops"],
  teacher_absence: ["tm", "ops"],
  student_absence: ["ops"],
  in_class_network: ["ops"],
  leave_review: ["tm"],
  teacher_leave: ["ops"],
  teacher_leave_resolved: [],
  offboard_notice: ["ops"],
  offboard_rebooking: ["ops"],
  student_frequent_cancel: ["ops"],
  student_frequent_absence: ["ops"],
  renewal_due: [],
  sync_issue: ["tech"],
  cancel_verify: ["ops"],
  refund_stop: ["ops"],
  near_term_booking: ["tm"],
};

const routeOverrideSchema = z.object({
  enabled: z.boolean().optional(),
  personal: z.boolean().optional(),
  slots: z.array(z.enum(FEISHU_GROUP_SLOTS)).optional(),
  chatIds: z.array(z.string()).optional(),
});

export type FeishuRouteOverride = z.infer<typeof routeOverrideSchema>;

export interface FeishuConfiguration {
  enabled: boolean;
  appId: string;
  appSecret: string;
  oauthRedirectUri: string;
  adminBaseUrl: string;
  apiBaseUrl: string;
  authBaseUrl: string;
  groups: Record<FeishuGroupSlot, string>;
  routes: Partial<Record<FeishuEventType, FeishuRouteOverride>>;
}

function isPlaceholderCredential(value: string): boolean {
  const trimmed = value.trim();
  return !trimmed || trimmed.startsWith("cli_replace_") || trimmed.startsWith("replace_with_");
}

function parseJsonRecord<T>(raw: string | undefined): T | undefined {
  if (!raw?.trim()) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return undefined;
  }
}

export async function loadFeishuConfiguration(): Promise<FeishuConfiguration | null> {
  const appId = (process.env.FEISHU_APP_ID ?? "").trim();
  const appSecret = (process.env.FEISHU_APP_SECRET ?? "").trim();
  if (isPlaceholderCredential(appId) || isPlaceholderCredential(appSecret)) {
    return null;
  }

  const envEnabledRaw = process.env.FEISHU_ENABLED?.trim().toLowerCase();
  const enabled =
    envEnabledRaw !== undefined
      ? envEnabledRaw !== "false" && envEnabledRaw !== "0"
      : true;

  const envGroups = parseJsonRecord<Partial<Record<FeishuGroupSlot, string>>>(
    process.env.FEISHU_GROUPS_JSON,
  );
  const envRoutes = parseJsonRecord<Partial<Record<FeishuEventType, FeishuRouteOverride>>>(
    process.env.FEISHU_EVENT_ROUTES_JSON,
  );

  const adminBaseUrl = (
    process.env.FEISHU_ADMIN_BASE_URL ?? "http://127.0.0.1:5175"
  )
    .trim()
    .replace(/\/+$/, "");

  const oauthRedirectUri = (
    process.env.FEISHU_OAUTH_REDIRECT_URI ??
    `${adminBaseUrl}/api/integrations/feishu/oauth/callback`
  ).trim();

  const apiBaseUrl = (
    process.env.FEISHU_API_BASE ?? "https://open.feishu.cn"
  )
    .trim()
    .replace(/\/+$/, "");

  const authBaseUrl = (
    process.env.FEISHU_AUTH_BASE ?? "https://accounts.feishu.cn"
  )
    .trim()
    .replace(/\/+$/, "");

  const routes: Partial<Record<FeishuEventType, FeishuRouteOverride>> = {};
  for (const eventType of FEISHU_EVENT_TYPES) {
    const merged = envRoutes?.[eventType];
    if (merged) routes[eventType] = merged;
  }

  return {
    enabled,
    appId,
    appSecret,
    oauthRedirectUri,
    adminBaseUrl,
    apiBaseUrl,
    authBaseUrl,
    groups: {
      ops: process.env.FEISHU_GROUP_OPS?.trim() || envGroups?.ops?.trim() || "",
      tm: process.env.FEISHU_GROUP_TM?.trim() || envGroups?.tm?.trim() || "",
      tech: process.env.FEISHU_GROUP_TECH?.trim() || envGroups?.tech?.trim() || "",
      all: process.env.FEISHU_GROUP_ALL?.trim() || envGroups?.all?.trim() || "",
    },
    routes,
  };
}

export function resolveEventRoute(
  config: FeishuConfiguration,
  eventType: FeishuEventType,
): { enabled: boolean; personal: boolean; chatIds: string[] } {
  const override = config.routes[eventType];
  if (override?.enabled === false) {
    return { enabled: false, personal: false, chatIds: [] };
  }
  const personal = override?.personal ?? true;
  const slots = override?.slots ?? DEFAULT_EVENT_GROUP_SLOTS[eventType];
  const rawChats: string[] = [
    ...(override?.chatIds ?? []),
    ...slots.map((slot) => config.groups[slot] || ""),
  ];

  let chatIds = [...new Set(rawChats.map((v) => v.trim()).filter(Boolean))];
  if (!chatIds.length && eventType === "sync_issue" && config.groups.ops) {
    chatIds = [config.groups.ops];
  }
  if (!chatIds.length && slots.length > 0 && config.groups.all) {
    chatIds = [config.groups.all];
  }
  return { enabled: true, personal, chatIds };
}
