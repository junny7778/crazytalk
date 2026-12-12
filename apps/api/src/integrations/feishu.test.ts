import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  clearFeishuTokenCache,
  FeishuApiError,
  FeishuClient,
  buildFeishuInteractiveCard,
} from "./feishu-client";
import type { FeishuConfiguration } from "./feishu-config";

interface RecordedRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  headers: IncomingMessage["headers"];
  body: unknown;
}

describe("FeishuClient OpenAPI 请求、缓存、分页与重试分类", () => {
  let server: ReturnType<typeof createServer>;
  let baseUrl = "";
  let tokenCount = 0;
  let forceExpiredTokenOnce = false;
  let nextMessageError: { httpStatus?: number; code: number; msg: string } | null = null;
  const requests: RecordedRequest[] = [];

  beforeAll(async () => {
    server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      const raw = Buffer.concat(chunks).toString("utf8");
      const parsedBody = raw ? JSON.parse(raw) : undefined;
      requests.push({
        method: req.method || "GET",
        path: url.pathname,
        query: Object.fromEntries(url.searchParams.entries()),
        headers: req.headers,
        body: parsedBody,
      });

      res.setHeader("Content-Type", "application/json; charset=utf-8");

      if (url.pathname === "/open-apis/auth/v3/tenant_access_token/internal") {
        tokenCount++;
        res.end(
          JSON.stringify({
            code: 0,
            msg: "ok",
            tenant_access_token: `t-mock-${tokenCount}`,
            expire: 7200,
          }),
        );
        return;
      }

      if (url.pathname === "/open-apis/authen/v2/oauth/token") {
        res.end(
          JSON.stringify({
            code: 0,
            access_token: "u-mock-access-token",
            token_type: "Bearer",
            expires_in: 7200,
          }),
        );
        return;
      }

      if (url.pathname === "/open-apis/authen/v1/user_info") {
        res.end(
          JSON.stringify({
            code: 0,
            data: {
              open_id: "ou_test_user_001",
              union_id: "on_test_union_001",
              name: "王教务",
              avatar_url: "https://example.com/avatar.png",
            },
          }),
        );
        return;
      }

      if (url.pathname === "/open-apis/im/v1/messages") {
        if (forceExpiredTokenOnce) {
          forceExpiredTokenOnce = false;
          res.statusCode = 401;
          res.end(JSON.stringify({ code: 99991663, msg: "token expired" }));
          return;
        }
        if (nextMessageError) {
          const err = nextMessageError;
          nextMessageError = null;
          res.statusCode = err.httpStatus ?? 400;
          res.end(JSON.stringify({ code: err.code, msg: err.msg }));
          return;
        }
        res.end(
          JSON.stringify({
            code: 0,
            msg: "success",
            data: { message_id: `om_msg_${requests.length}` },
          }),
        );
        return;
      }

      if (url.pathname === "/open-apis/im/v1/chats") {
        if (!url.searchParams.get("page_token")) {
          res.end(
            JSON.stringify({
              code: 0,
              data: {
                has_more: true,
                page_token: "page-2",
                items: [{ chat_id: "oc_1", name: "教务沟通群", description: "ops" }],
              },
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              code: 0,
              data: {
                has_more: false,
                page_token: "",
                items: [{ chat_id: "oc_2", name: "TM 审批群", description: "tm" }],
              },
            }),
          );
        }
        return;
      }

      res.statusCode = 404;
      res.end(JSON.stringify({ code: 404, msg: "not found" }));
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  beforeEach(() => {
    clearFeishuTokenCache();
    requests.length = 0;
    tokenCount = 0;
    forceExpiredTokenOnce = false;
    nextMessageError = null;
  });

  function makeClient() {
    const config: FeishuConfiguration = {
      enabled: true,
      appId: "cli_mock_app",
      appSecret: "mock_secret",
      oauthRedirectUri: "http://127.0.0.1:5175/api/integrations/feishu/oauth/callback",
      adminBaseUrl: "http://127.0.0.1:5175",
      apiBaseUrl: baseUrl,
      authBaseUrl: baseUrl,
      groups: { ops: "oc_1", tm: "oc_2", tech: "", all: "" },
      routes: {},
    };
    return new FeishuClient(config);
  }

  it("缓存 tenant_access_token 并在收到 99991663 过期码时自动刷新重试", async () => {
    const client = makeClient();
    const card = buildFeishuInteractiveCard({
      title: "测试通知",
      categoryLabel: "老师请假",
      severity: "info",
      summary: "测试内容",
    });

    await client.sendInteractiveCard("open_id", "ou_1", card, "uuid-1");
    await client.sendInteractiveCard("chat_id", "oc_1", card, "uuid-2");
    expect(tokenCount).toBe(1);

    forceExpiredTokenOnce = true;
    const retried = await client.sendInteractiveCard("chat_id", "oc_1", card, "uuid-3");
    expect(retried.messageId).toMatch(/^om_msg_/);
    expect(tokenCount).toBe(2);
  });

  it("完成 OAuth code 换取令牌、读取用户信息与两页群列表拉取", async () => {
    const client = makeClient();
    const authUrl = new URL(client.buildAuthorizeUrl("state-xyz"));
    expect(authUrl.searchParams.get("client_id")).toBe("cli_mock_app");
    expect(authUrl.searchParams.get("state")).toBe("state-xyz");

    const { accessToken } = await client.exchangeOAuthCode("code-123");
    expect(accessToken).toBe("u-mock-access-token");

    const info = await client.getUserInfo(accessToken);
    expect(info).toEqual({
      openId: "ou_test_user_001",
      unionId: "on_test_union_001",
      name: "王教务",
      avatarUrl: "https://example.com/avatar.png",
    });

    const chats = await client.listBotChats();
    expect(chats).toEqual([
      { chatId: "oc_1", name: "教务沟通群", description: "ops" },
      { chatId: "oc_2", name: "TM 审批群", description: "tm" },
    ]);
  });

  it("正确区分可重试的 5xx/限流与不可重试的业务错误", async () => {
    const client = makeClient();
    const card = buildFeishuInteractiveCard({
      title: "错误分类测试",
      categoryLabel: "测试",
      severity: "danger",
      summary: "内容",
    });

    nextMessageError = { httpStatus: 500, code: 1000, msg: "internal error" };
    await expect(client.sendInteractiveCard("open_id", "ou_1", card)).rejects.toMatchObject({
      retryable: true,
    });

    nextMessageError = { httpStatus: 400, code: 230001, msg: "bot not in chat" };
    let captured: unknown;
    try {
      await client.sendInteractiveCard("chat_id", "oc_bad", card);
    } catch (error) {
      captured = error;
    }
    expect(captured).toBeInstanceOf(FeishuApiError);
    expect((captured as FeishuApiError).retryable).toBe(false);
  });
});
