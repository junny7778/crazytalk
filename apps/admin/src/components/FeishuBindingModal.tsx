import { useCallback, useEffect, useState } from "react";
import { User } from "lucide-react";
import { formatBeijingDateTime } from "@crazytalk/shared";
import { businessMode, businessRequest } from "@crazytalk/shared/react";
import { Avatar, Badge, Button, Modal, useToast } from "@crazytalk/ui";

export interface FeishuBindingStatusResponse {
  configured: boolean;
  enabled: boolean;
  oauthRedirectUri: string | null;
  bound: boolean;
  binding: {
    feishuName: string;
    avatarUrl: string | null;
    openIdMasked: string;
    boundAt: string;
  } | null;
}

export default function FeishuBindingModal({
  onClose,
}: {
  onClose: () => void;
}) {
  const toast = useToast();
  const isBusiness = businessMode();
  const [loading, setLoading] = useState(isBusiness);
  const [busyAction, setBusyAction] = useState<
    "oauth" | "test" | "unbind" | null
  >(null);
  const [status, setStatus] = useState<FeishuBindingStatusResponse | null>(null);
  const [error, setError] = useState("");

  const loadStatus = useCallback(async () => {
    if (!isBusiness) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const next = (await businessRequest(
        "/integrations/feishu/me",
        "GET",
      )) as FeishuBindingStatusResponse;
      setStatus(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "加载飞书关联状态失败");
    } finally {
      setLoading(false);
    }
  }, [isBusiness]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  async function handleStartOAuth() {
    if (busyAction) return;
    setBusyAction("oauth");
    setError("");
    try {
      const returnPath = `${window.location.pathname}${window.location.search}`;
      const res = (await businessRequest(
        "/integrations/feishu/oauth/start",
        "POST",
        { returnPath },
      )) as { authorizeUrl: string };
      window.location.assign(res.authorizeUrl);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发起飞书授权失败");
      setBusyAction(null);
    }
  }

  async function handleSendTestMessage() {
    if (busyAction) return;
    setBusyAction("test");
    setError("");
    try {
      const res = (await businessRequest(
        "/integrations/feishu/test-message",
        "POST",
      )) as { message?: string };
      toast(res.message || "测试消息已发送至您的飞书私聊");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "发送测试消息失败");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleUnbind() {
    if (busyAction) return;
    setBusyAction("unbind");
    setError("");
    try {
      const res = (await businessRequest(
        "/integrations/feishu/binding",
        "DELETE",
      )) as { message?: string };
      toast(res.message || "已解除飞书账号关联");
      await loadStatus();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "解除绑定失败");
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <Modal
      open
      title="关联飞书账号"
      width={460}
      onClose={() => {
        if (!busyAction) onClose();
      }}
    >
      <div className="feishu-bind-body">
        {!isBusiness ? (
          <div className="inset stack">
            <strong>当前处于本地演示模式</strong>
            <p className="muted">
              飞书 OAuth 授权绑定与实时事件推送仅在连接后端服务（business 模式）时可用。
            </p>
          </div>
        ) : loading ? (
          <p className="muted">正在读取飞书关联状态…</p>
        ) : status && !status.configured ? (
          <div className="inset stack">
            <strong>服务器尚未配置飞书应用凭证</strong>
            <p className="muted">
              请在服务端环境变量（apps/api/.env）中填写飞书应用的 App ID、App Secret 与回调地址后重启服务重试。
            </p>
          </div>
        ) : status?.bound && status.binding ? (
          <>
            <div className="feishu-profile-card">
              <div className="feishu-profile-row">
                <div className="feishu-profile-main">
                  <Avatar
                    name={status.binding.feishuName}
                    src={status.binding.avatarUrl || undefined}
                    size={48}
                  />
                  <div className="feishu-profile-meta">
                    <strong className="feishu-profile-name">
                      {status.binding.feishuName}
                    </strong>
                    <span className="feishu-profile-sub">
                      OpenID：{status.binding.openIdMasked}
                    </span>
                  </div>
                </div>
                <Badge tone={status.enabled ? "success" : "warning"}>
                  {status.enabled ? "已绑定" : "已暂停推送"}
                </Badge>
              </div>
              <dl className="detail-pairs feishu-profile-pairs">
                <dt>绑定时间</dt>
                <dd>{formatBeijingDateTime(status.binding.boundAt).slice(0, 16)}</dd>
                <dt>接收范围</dt>
                <dd>本人负责的待办、请假/审批及异常通知（实时私聊）</dd>
              </dl>
            </div>
            <div className="feishu-bind-actions is-end">
              <Button
                variant="danger"
                loading={busyAction === "unbind"}
                disabled={Boolean(busyAction && busyAction !== "unbind")}
                onClick={handleUnbind}
              >
                解除绑定
              </Button>
              <Button
                variant="primary"
                loading={busyAction === "test"}
                disabled={Boolean(busyAction && busyAction !== "test")}
                onClick={handleSendTestMessage}
              >
                发送私聊测试消息
              </Button>
            </div>
          </>
        ) : status ? (
          <>
            <div className="feishu-profile-card">
              <div className="feishu-profile-row">
                <div className="feishu-profile-main">
                  <span
                    className="feishu-avatar-placeholder"
                    data-testid="feishu-avatar-placeholder"
                    aria-hidden="true"
                  >
                    <User size={22} />
                  </span>
                  <div className="feishu-profile-meta">
                    <strong className="feishu-profile-name is-unbound">
                      未绑定
                    </strong>
                    <span className="feishu-profile-sub">
                      授权后可绑定飞书
                    </span>
                  </div>
                </div>
              </div>
              <p className="feishu-profile-desc">
                关联后，与你相关的待办与通知将推送到你的飞书私聊窗口
              </p>
            </div>
            <div className="feishu-bind-actions">
              <Button
                variant="primary"
                className="feishu-bind-primary"
                loading={busyAction === "oauth"}
                disabled={Boolean(busyAction)}
                onClick={handleStartOAuth}
              >
                前往飞书绑定
              </Button>
            </div>
          </>
        ) : null}

        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
