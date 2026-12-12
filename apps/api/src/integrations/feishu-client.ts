import { formatBeijingDateTime } from "../../../../packages/shared/src/clock";
import type { FeishuConfiguration } from "./feishu-config";

const RETRYABLE_FEISHU_CODES = new Set([99991400, 99991663, 99991664, 99991672]);
const TOKEN_EXPIRED_CODES = new Set([99991663, 99991664]);

interface CachedTenantToken {
  token: string;
  expiresAtMs: number;
}

const tenantTokenCache = new Map<string, CachedTenantToken>();

export function clearFeishuTokenCache(): void {
  tenantTokenCache.clear();
}

export class FeishuApiError extends Error {
  constructor(
    message: string,
    readonly options: {
      code?: number;
      httpStatus?: number;
      retryable: boolean;
    },
  ) {
    super(message);
    this.name = "FeishuApiError";
  }

  get code() {
    return this.options.code;
  }

  get httpStatus() {
    return this.options.httpStatus;
  }

  get retryable() {
    return this.options.retryable;
  }
}

export interface FeishuOAuthUserInfo {
  openId: string;
  unionId?: string;
  name: string;
  avatarUrl?: string;
}

export interface FeishuBotChatItem {
  chatId: string;
  name: string;
  description: string;
}

export function buildFeishuInteractiveCard(params: {
  title: string;
  categoryLabel: string;
  severity: "danger" | "warning" | "info" | "success";
  summary: string;
  studentName?: string;
  teacherName?: string;
  ownerLabel?: string;
  actionUrl?: string;
  occurredAt?: string;
}): Record<string, unknown> {
  const template =
    params.severity === "danger"
      ? "red"
      : params.severity === "warning"
        ? "orange"
        : params.severity === "success"
          ? "green"
          : "blue";

  const lines: string[] = [`**类型**：${params.categoryLabel}`];
  if (params.studentName) lines.push(`**学员**：${params.studentName}`);
  if (params.teacherName) lines.push(`**老师**：${params.teacherName}`);
  if (params.ownerLabel) lines.push(`**负责人**：${params.ownerLabel}`);
  if (params.summary) lines.push(`**详情**：${params.summary}`);
  if (params.occurredAt) {
    const ts = formatBeijingDateTime(params.occurredAt).slice(0, 16);
    if (ts) lines.push(`**时间**：${ts}`);
  }
  if (params.actionUrl) {
    lines.push(`[前往管理端处理 ›](${params.actionUrl})`);
  }

  return {
    schema: "2.0",
    config: { wide_screen_mode: true },
    header: {
      title: { tag: "plain_text", content: params.title },
      template,
    },
    body: {
      elements: [
        {
          tag: "markdown",
          content: lines.join("\n"),
        },
      ],
    },
  };
}

export class FeishuClient {
  constructor(private readonly config: FeishuConfiguration) {}

  private cacheKey() {
    return `${this.config.apiBaseUrl}:${this.config.appId}`;
  }

  private async requestJson<T>(
    url: string,
    init: RequestInit,
  ): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, init);
    } catch (error) {
      throw new FeishuApiError(
        error instanceof Error ? error.message : "飞书接口网络请求失败",
        { retryable: true },
      );
    }

    let body: (T & { code?: number; msg?: string }) | null = null;
    try {
      body = (await response.json()) as T & { code?: number; msg?: string };
    } catch {
      body = null;
    }

    const feishuCode = typeof body?.code === "number" ? body.code : undefined;
    if (!response.ok || (feishuCode !== undefined && feishuCode !== 0)) {
      const retryable =
        response.status === 429 ||
        response.status >= 500 ||
        (feishuCode !== undefined && RETRYABLE_FEISHU_CODES.has(feishuCode));
      throw new FeishuApiError(
        body?.msg
          ? `飞书接口错误 (${feishuCode ?? response.status}): ${body.msg}`
          : `飞书接口 HTTP ${response.status}`,
        {
          code: feishuCode,
          httpStatus: response.status,
          retryable,
        },
      );
    }

    if (!body) {
      throw new FeishuApiError("飞书接口返回空响应", {
        httpStatus: response.status,
        retryable: true,
      });
    }
    return body;
  }

  async getTenantAccessToken(forceRefresh = false): Promise<string> {
    const key = this.cacheKey();
    const cached = tenantTokenCache.get(key);
    if (!forceRefresh && cached && cached.expiresAtMs > Date.now()) {
      return cached.token;
    }

    const res = await this.requestJson<{
      code: number;
      msg: string;
      tenant_access_token: string;
      expire: number;
    }>(`${this.config.apiBaseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        app_id: this.config.appId,
        app_secret: this.config.appSecret,
      }),
    });

    if (!res.tenant_access_token) {
      throw new FeishuApiError("未获取到 tenant_access_token", {
        retryable: false,
      });
    }
    const ttlMs = Math.max(60_000, ((res.expire || 7200) - 120) * 1000);
    tenantTokenCache.set(key, {
      token: res.tenant_access_token,
      expiresAtMs: Date.now() + ttlMs,
    });
    return res.tenant_access_token;
  }

  buildAuthorizeUrl(state: string): string {
    const url = new URL(`${this.config.authBaseUrl}/open-apis/authen/v1/authorize`);
    url.searchParams.set("client_id", this.config.appId);
    url.searchParams.set("redirect_uri", this.config.oauthRedirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("state", state);
    return url.toString();
  }

  async exchangeOAuthCode(code: string): Promise<{ accessToken: string }> {
    const res = await this.requestJson<{
      code?: number;
      access_token?: string;
      data?: { access_token?: string };
    }>(`${this.config.apiBaseUrl}/open-apis/authen/v2/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        client_id: this.config.appId,
        client_secret: this.config.appSecret,
        code,
        redirect_uri: this.config.oauthRedirectUri,
      }),
    });

    const accessToken = res.access_token || res.data?.access_token || "";
    if (!accessToken) {
      throw new FeishuApiError("换取飞书用户授权令牌失败", { retryable: false });
    }
    return { accessToken };
  }

  async getUserInfo(userAccessToken: string): Promise<FeishuOAuthUserInfo> {
    const res = await this.requestJson<{
      code: number;
      data?: {
        open_id?: string;
        union_id?: string;
        name?: string;
        en_name?: string;
        avatar_url?: string;
        avatar_thumb?: string;
      };
    }>(`${this.config.apiBaseUrl}/open-apis/authen/v1/user_info`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${userAccessToken}`,
        "Content-Type": "application/json; charset=utf-8",
      },
    });

    const openId = res.data?.open_id?.trim() || "";
    if (!openId) {
      throw new FeishuApiError("未获取到飞书用户 open_id", { retryable: false });
    }
    return {
      openId,
      unionId: res.data?.union_id?.trim() || undefined,
      name: res.data?.name?.trim() || res.data?.en_name?.trim() || "飞书用户",
      avatarUrl: res.data?.avatar_url?.trim() || res.data?.avatar_thumb?.trim() || undefined,
    };
  }

  private async callWithTenantToken<T>(
    fn: (token: string) => Promise<T>,
  ): Promise<T> {
    let token = await this.getTenantAccessToken(false);
    try {
      return await fn(token);
    } catch (error) {
      if (
        error instanceof FeishuApiError &&
        error.code !== undefined &&
        TOKEN_EXPIRED_CODES.has(error.code)
      ) {
        token = await this.getTenantAccessToken(true);
        return await fn(token);
      }
      throw error;
    }
  }

  async sendInteractiveCard(
    receiveIdType: "open_id" | "chat_id",
    receiveId: string,
    card: Record<string, unknown>,
    uuid?: string,
  ): Promise<{ messageId: string }> {
    return this.callWithTenantToken(async (token) => {
      const url = new URL(`${this.config.apiBaseUrl}/open-apis/im/v1/messages`);
      url.searchParams.set("receive_id_type", receiveIdType);
      const res = await this.requestJson<{
        code: number;
        data?: { message_id?: string };
      }>(url.toString(), {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify({
          receive_id: receiveId,
          msg_type: "interactive",
          content: JSON.stringify(card),
          ...(uuid ? { uuid } : {}),
        }),
      });
      return { messageId: res.data?.message_id || "" };
    });
  }

  async listBotChats(): Promise<FeishuBotChatItem[]> {
    const items: FeishuBotChatItem[] = [];
    let pageToken = "";
    for (let page = 0; page < 20; page++) {
      const result = await this.callWithTenantToken(async (token) => {
        const url = new URL(`${this.config.apiBaseUrl}/open-apis/im/v1/chats`);
        url.searchParams.set("page_size", "100");
        if (pageToken) url.searchParams.set("page_token", pageToken);
        return this.requestJson<{
          code: number;
          data?: {
            has_more?: boolean;
            page_token?: string;
            items?: { chat_id?: string; name?: string; description?: string }[];
          };
        }>(url.toString(), {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json; charset=utf-8",
          },
        });
      });

      for (const chat of result.data?.items ?? []) {
        if (!chat.chat_id) continue;
        items.push({
          chatId: chat.chat_id,
          name: chat.name || "(未命名群聊)",
          description: chat.description || "",
        });
      }
      if (!result.data?.has_more || !result.data.page_token) break;
      pageToken = result.data.page_token;
    }
    return items;
  }
}
