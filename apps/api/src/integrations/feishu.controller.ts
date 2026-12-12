import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Header,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
} from "@nestjs/common";
import { z } from "zod";
import { formatBeijingDateTime } from "../../../../packages/shared/src/clock";
import {
  optionalIdentities,
  requireIdentity,
  type AuthenticatedIdentity,
} from "../auth";
import { database } from "../store";
import {
  buildFeishuInteractiveCard,
  FeishuApiError,
  FeishuClient,
} from "./feishu-client";
import { loadFeishuConfiguration } from "./feishu-config";

function maskOpenId(openId: string): string {
  if (openId.length <= 12) return "••••••••";
  return `${openId.slice(0, 7)}••••${openId.slice(-4)}`;
}

function sanitizeReturnPath(raw?: string): string {
  const trimmed = raw?.trim() || "/";
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return "/";
  try {
    const url = new URL(trimmed, "http://127.0.0.1");
    url.searchParams.delete("feishu_bind");
    url.searchParams.delete("feishu_msg");
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/";
  }
}

function buildRedirectLocation(
  returnPath: string,
  status: "success" | "cancelled" | "conflict" | "error",
  message?: string,
): string {
  const url = new URL(sanitizeReturnPath(returnPath), "http://127.0.0.1");
  url.searchParams.set("feishu_bind", status);
  if (message) url.searchParams.set("feishu_msg", message);
  return `${url.pathname}${url.search}${url.hash}`;
}

async function requireStaffIdentity(
  req: IncomingMessage,
  write = false,
): Promise<AuthenticatedIdentity> {
  const identity = await requireIdentity(req, write);
  if (identity.teacherId || identity.roleId === "teacher") {
    throw new ForbiddenException("老师端账号不支持管理端飞书关联");
  }
  return identity;
}

@Controller("integrations/feishu")
export class FeishuController {
  @Get("me")
  @Header("Cache-Control", "no-store")
  async getMyBinding(@Req() req: IncomingMessage) {
    const identity = await requireStaffIdentity(req, false);
    const [config, binding] = await Promise.all([
      loadFeishuConfiguration().catch(() => null),
      database.feishuBinding.findUnique({
        where: { accountId: identity.accountId },
      }),
    ]);

    return {
      configured: Boolean(config),
      enabled: Boolean(config?.enabled),
      oauthRedirectUri: config?.oauthRedirectUri ?? null,
      bound: Boolean(binding),
      binding: binding
        ? {
            feishuName: binding.feishuName,
            avatarUrl: binding.avatarUrl,
            openIdMasked: maskOpenId(binding.openId),
            boundAt: binding.boundAt.toISOString(),
          }
        : null,
    };
  }

  @Post("oauth/start")
  async startOAuth(@Req() req: IncomingMessage, @Body() body: unknown) {
    const identity = await requireStaffIdentity(req, true);
    const config = await loadFeishuConfiguration().catch(() => null);
    if (!config) {
      throw new ServiceUnavailableException("服务器尚未配置飞书应用凭证");
    }

    const parsed = z
      .object({ returnPath: z.string().max(500).optional() })
      .safeParse(body ?? {});
    const returnPath = sanitizeReturnPath(
      parsed.success ? parsed.data.returnPath : "/",
    );

    const now = Date.now();
    await database.feishuOAuthState
      .deleteMany({ where: { expiresAt: { lt: new Date(now) } } })
      .catch(() => {});

    const state = randomBytes(24).toString("hex");
    await database.feishuOAuthState.create({
      data: {
        state,
        accountId: identity.accountId,
        returnPath,
        expiresAt: new Date(now + 10 * 60_000),
      },
    });

    const client = new FeishuClient(config);
    return { authorizeUrl: client.buildAuthorizeUrl(state) };
  }

  @Get("oauth/callback")
  async handleOAuthCallback(
    @Req() req: IncomingMessage,
    @Res() res: ServerResponse,
    @Query("code") code?: string,
    @Query("state") state?: string,
    @Query("error") oauthError?: string,
  ) {
    const redirect = (
      returnPath: string,
      status: "success" | "cancelled" | "conflict" | "error",
      message?: string,
    ) => {
      res.statusCode = 302;
      res.setHeader(
        "Location",
        buildRedirectLocation(returnPath, status, message),
      );
      res.end();
    };

    const trimmedState = state?.trim() || "";
    if (!trimmedState) {
      redirect("/", "error", "缺少授权状态参数，请重新发起关联");
      return;
    }

    const saved = await database.feishuOAuthState.findUnique({
      where: { state: trimmedState },
    });
    if (saved) {
      await database.feishuOAuthState
        .delete({ where: { state: trimmedState } })
        .catch(() => {});
    }

    if (!saved || saved.expiresAt.getTime() <= Date.now()) {
      redirect(saved?.returnPath || "/", "error", "授权已过期或已使用，请重新发起关联");
      return;
    }

    const identities = await optionalIdentities(req);
    const matchingStaff = identities.find(
      (item) =>
        !item.teacherId &&
        item.roleId !== "teacher" &&
        item.accountId === saved.accountId,
    );
    if (!matchingStaff) {
      redirect(
        saved.returnPath,
        "error",
        "当前管理后台登录账号与发起授权时不一致，请重新登录后再试",
      );
      return;
    }

    if (oauthError) {
      redirect(saved.returnPath, "cancelled");
      return;
    }

    const trimmedCode = code?.trim() || "";
    if (!trimmedCode) {
      redirect(saved.returnPath, "error", "飞书未返回授权码，请重新授权");
      return;
    }

    const config = await loadFeishuConfiguration().catch(() => null);
    if (!config) {
      redirect(saved.returnPath, "error", "服务器尚未配置飞书应用凭证");
      return;
    }

    try {
      const client = new FeishuClient(config);
      const { accessToken } = await client.exchangeOAuthCode(trimmedCode);
      const userInfo = await client.getUserInfo(accessToken);

      const existingOwner = await database.feishuBinding.findUnique({
        where: { openId: userInfo.openId },
        include: { account: { select: { name: true } } },
      });
      if (existingOwner && existingOwner.accountId !== saved.accountId) {
        redirect(
          saved.returnPath,
          "conflict",
          `该飞书账号已关联其他员工（${existingOwner.account?.name || existingOwner.accountId}），请先在原账号解绑`,
        );
        return;
      }

      await database.feishuBinding.upsert({
        where: { accountId: saved.accountId },
        create: {
          accountId: saved.accountId,
          openId: userInfo.openId,
          unionId: userInfo.unionId ?? null,
          feishuName: userInfo.name,
          avatarUrl: userInfo.avatarUrl ?? null,
          boundAt: new Date(),
        },
        update: {
          openId: userInfo.openId,
          unionId: userInfo.unionId ?? null,
          feishuName: userInfo.name,
          avatarUrl: userInfo.avatarUrl ?? null,
          boundAt: new Date(),
        },
      });

      redirect(saved.returnPath, "success");
    } catch (error) {
      const msg =
        error instanceof Error ? error.message : "获取飞书用户信息失败，请重试";
      redirect(saved.returnPath, "error", msg.slice(0, 120));
    }
  }

  @Post("test-message")
  async sendTestMessage(@Req() req: IncomingMessage) {
    const identity = await requireStaffIdentity(req, true);
    const config = await loadFeishuConfiguration().catch(() => null);
    if (!config) {
      throw new ServiceUnavailableException("服务器尚未配置飞书应用凭证");
    }

    const binding = await database.feishuBinding.findUnique({
      where: { accountId: identity.accountId },
    });
    if (!binding) {
      throw new BadRequestException("请先关联飞书账号后再发送测试消息");
    }

    const client = new FeishuClient(config);
    const nowIso = new Date().toISOString();
    const card = buildFeishuInteractiveCard({
      title: "飞书账号关联测试消息",
      categoryLabel: "私聊通道测试",
      severity: "success",
      summary: `您的管理端账号（${identity.name}）已成功绑定飞书账号「${binding.feishuName}」，后续个人通知将实时推送到当前私聊窗口。`,
      ownerLabel: identity.name,
      actionUrl: `${config.adminBaseUrl}/todos`,
      occurredAt: nowIso,
    });

    try {
      const { messageId } = await client.sendInteractiveCard(
        "open_id",
        binding.openId,
        card,
      );
      return {
        ok: true,
        messageId,
        sentAt: formatBeijingDateTime(nowIso),
        message: "测试消息已发送至您的飞书私聊",
      };
    } catch (error) {
      throw new ServiceUnavailableException(
        error instanceof FeishuApiError
          ? error.message
          : "飞书测试消息发送失败，请检查机器人权限后重试",
      );
    }
  }

  @Delete("binding")
  async removeBinding(@Req() req: IncomingMessage) {
    const identity = await requireStaffIdentity(req, true);
    await database.feishuBinding.deleteMany({
      where: { accountId: identity.accountId },
    });
    return { ok: true, message: "已解除飞书账号关联" };
  }

  @Get("chats")
  @Header("Cache-Control", "no-store")
  async listBotChats(@Req() req: IncomingMessage) {
    const identity = await requireStaffIdentity(req, false);
    if (identity.roleId !== "admin") {
      throw new ForbiddenException("仅管理员可查看机器人群列表");
    }
    const config = await loadFeishuConfiguration().catch(() => null);
    if (!config) {
      throw new ServiceUnavailableException("服务器尚未配置飞书应用凭证");
    }
    const chats = await new FeishuClient(config).listBotChats();
    return { chats };
  }

  @Get("deliveries")
  @Header("Cache-Control", "no-store")
  async listDeliveries(@Req() req: IncomingMessage) {
    const identity = await requireStaffIdentity(req, false);
    if (identity.roleId !== "admin") {
      throw new ForbiddenException("仅管理员可查看飞书推送日志");
    }
    const items = await database.feishuDelivery.findMany({
      orderBy: { createdAt: "desc" },
      take: 50,
      select: {
        id: true,
        eventType: true,
        targetType: true,
        targetId: true,
        recipientName: true,
        title: true,
        status: true,
        attempts: true,
        feishuMessageId: true,
        error: true,
        createdAt: true,
        sentAt: true,
      },
    });
    return { items };
  }
}
