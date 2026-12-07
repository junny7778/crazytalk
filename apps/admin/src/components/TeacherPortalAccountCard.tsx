import { useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Copy, Eye, EyeOff, KeyRound, RefreshCw, ShieldAlert } from "lucide-react";
import {
  accountPasswordHint,
  generateCompliantPassword,
  teacherLoginSchema,
  type Account,
  type Teacher,
} from "@crazytalk/shared";
import { businessMode, businessRequest, useDemo } from "@crazytalk/shared/react";
import { Badge, Button, Field, Modal, Panel, useToast } from "@crazytalk/ui";
import { passwordError, setDemoPassword } from "../lib/demoPasswords";
import { useBusinessAction } from "../pages/operations/common";

type Props = {
  teacher: Teacher;
  account: Account | undefined;
  canManage: boolean;
};

type CredentialReceipt = {
  login: string;
  password: string;
};

function PasswordToggleField({
  label,
  hint,
  error,
  action,
  value,
  visible,
  onToggleVisible,
  onChange,
}: {
  label: string;
  hint?: string;
  error?: string;
  action?: ReactNode;
  value: string;
  visible: boolean;
  onToggleVisible: () => void;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} required hint={hint} error={error} action={action}>
      <div className="settings-account-password">
        <input
          type={visible ? "text" : "password"}
          autoComplete="new-password"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <button
          type="button"
          aria-label={`${visible ? "隐藏" : "显示"}${label}`}
          onClick={onToggleVisible}
        >
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
    </Field>
  );
}

export default function TeacherPortalAccountCard({ teacher, account, canManage }: Props) {
  const { act } = useDemo();
  const run = useBusinessAction();
  const toast = useToast();

  const [createOpen, setCreateOpen] = useState(false);
  const [loginInput, setLoginInput] = useState("");
  const [createPassword, setCreatePassword] = useState("");
  const [createConfirm, setCreateConfirm] = useState("");
  const [createPasswordVisible, setCreatePasswordVisible] = useState(false);
  const [createConfirmVisible, setCreateConfirmVisible] = useState(false);
  const [createError, setCreateError] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createdCredential, setCreatedCredential] = useState<CredentialReceipt | null>(null);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetPassword, setResetPassword] = useState("");
  const [resetConfirm, setResetConfirm] = useState("");
  const [resetPasswordVisible, setResetPasswordVisible] = useState(false);
  const [resetConfirmVisible, setResetConfirmVisible] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetBusy, setResetBusy] = useState(false);
  const [resetCredential, setResetCredential] = useState<CredentialReceipt | null>(null);

  const [statusTarget, setStatusTarget] = useState<boolean | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const isOffboarded = teacher.status === "已离职";

  async function copyText(text: string, message: string) {
    try {
      if (!navigator.clipboard?.writeText) throw new Error("clipboard unavailable");
      await navigator.clipboard.writeText(text);
      toast(message);
    } catch {
      toast("复制失败，请手动选中复制", { tone: "error" });
    }
  }

  function openCreateModal() {
    setLoginInput("");
    setCreatePassword("");
    setCreateConfirm("");
    setCreatePasswordVisible(false);
    setCreateConfirmVisible(false);
    setCreateError("");
    setCreatedCredential(null);
    setCreateOpen(true);
  }

  function closeCreateModal() {
    if (createBusy) return;
    setCreateOpen(false);
    setCreatePassword("");
    setCreateConfirm("");
    setCreateError("");
    setCreatedCredential(null);
  }

  function openResetModal() {
    setResetPassword("");
    setResetConfirm("");
    setResetPasswordVisible(false);
    setResetConfirmVisible(false);
    setResetError("");
    setResetCredential(null);
    setResetOpen(true);
  }

  function closeResetModal() {
    if (resetBusy) return;
    setResetOpen(false);
    setResetPassword("");
    setResetConfirm("");
    setResetError("");
    setResetCredential(null);
  }

  function fillRandomPassword(mode: "create" | "reset") {
    const generated = generateCompliantPassword(12);
    if (mode === "create") {
      setCreatePassword(generated);
      setCreateConfirm(generated);
      setCreatePasswordVisible(true);
      setCreateConfirmVisible(true);
      setCreateError("");
    } else {
      setResetPassword(generated);
      setResetConfirm(generated);
      setResetPasswordVisible(true);
      setResetConfirmVisible(true);
      setResetError("");
    }
  }

  const parsedLogin = teacherLoginSchema.safeParse(loginInput);
  const createPasswordIssue = passwordError(createPassword, createConfirm);
  const resetPasswordIssue = passwordError(resetPassword, resetConfirm);

  async function submitCreate() {
    if (!parsedLogin.success || createPasswordIssue) return;
    const trimmedLogin = parsedLogin.data;
    setCreateError("");
    setCreateBusy(true);
    try {
      const result = await act({
        type: "teacher.account.create",
        teacherId: teacher.id,
        login: trimmedLogin,
        ...(businessMode() ? { initialPassword: createPassword } : {}),
      });
      if (!businessMode()) {
        const created = result.data.accounts.find((item) => item.teacherId === teacher.id);
        if (created) await setDemoPassword(created.id, createPassword);
      }
      toast(result.message);
      setCreatedCredential({ login: trimmedLogin, password: createPassword });
      setCreatePassword("");
      setCreateConfirm("");
    } catch (cause) {
      setCreateError(cause instanceof Error ? cause.message : "开通老师端登录账号失败");
    } finally {
      setCreateBusy(false);
    }
  }

  async function submitReset() {
    if (!account || resetPasswordIssue) return;
    setResetError("");
    setResetBusy(true);
    try {
      if (businessMode()) {
        await businessRequest(`/teachers/${teacher.id}/account/password`, "POST", {
          next: resetPassword,
        });
      } else {
        await setDemoPassword(account.id, resetPassword);
      }
      toast("密码已重置，该老师所有登录态已失效");
      setResetCredential({ login: account.phone, password: resetPassword });
      setResetPassword("");
      setResetConfirm("");
    } catch (cause) {
      setResetError(cause instanceof Error ? cause.message : "重置密码失败");
    } finally {
      setResetBusy(false);
    }
  }

  async function confirmStatusChange() {
    if (statusTarget === null || statusBusy) return;
    setStatusBusy(true);
    try {
      await run(
        {
          type: "teacher.account.status",
          teacherId: teacher.id,
          enabled: statusTarget,
        },
        () => setStatusTarget(null),
      );
    } finally {
      setStatusBusy(false);
    }
  }

  const statusText = !account ? "未开通" : account.enabled ? "已启用" : "已停用";
  const statusTone = !account ? "neutral" : account.enabled ? "success" : "warning";
  const statusHint = isOffboarded
    ? account
      ? "老师已离职，登录账号已同步停用且不可重新启用"
      : "老师已离职，无法开通老师端登录账号"
    : !account
      ? "开通后老师可使用该账号和密码登录老师端工作台"
      : account.enabled
        ? teacher.status === "待离职"
          ? "账号正常启用中，老师可查看离职消息；正式离职生效后将自动停用账号"
          : "账号正常启用中，老师可登录老师端"
        : "已停用，老师无法登录老师端，历史登录态已失效";

  return (
    <>
      <Panel
        title="老师端登录账号"
        action={
          canManage && !isOffboarded ? (
            !account ? (
              <Button variant="primary" size="sm" onClick={openCreateModal}>
                <KeyRound size={14} />
                开通账号
              </Button>
            ) : account.enabled ? (
              <div className="row">
                <Button
                  size="sm"
                  variant="ghost"
                  className="teacher-offboard-action"
                  onClick={() => setStatusTarget(false)}
                >
                  停用账号
                </Button>
                <Button size="sm" variant="primary" onClick={openResetModal}>
                  重置密码
                </Button>
              </div>
            ) : (
              <div className="row">
                <Button size="sm" variant="ghost" onClick={openResetModal}>
                  重置密码
                </Button>
                <Button size="sm" variant="primary" onClick={() => setStatusTarget(true)}>
                  重新启用
                </Button>
              </div>
            )
          ) : undefined
        }
      >
        <dl className="profile-summary-fields">
          <div>
            <dt>账号状态</dt>
            <dd>
              <Badge tone={statusTone}>{statusText}</Badge>
            </dd>
          </div>
          <div>
            <dt>登录账号</dt>
            <dd>
              {account ? (
                <div className="row">
                  <span>{account.phone}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label="复制登录账号"
                    onClick={() => void copyText(account.phone, "已复制登录账号")}
                  >
                    <Copy size={12} />
                    复制
                  </Button>
                </div>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt>说明</dt>
            <dd>{statusHint}</dd>
          </div>
        </dl>
      </Panel>

      <Modal
        open={createOpen}
        onClose={closeCreateModal}
        title={createdCredential ? "老师端登录账号已开通" : "开通老师端登录账号"}
        width={480}
        footer={
          createdCredential ? (
            <>
              <Button
                variant="ghost"
                onClick={() =>
                  void copyText(
                    `登录账号：${createdCredential.login}\n初始密码：${createdCredential.password}`,
                    "已复制账号和密码",
                  )
                }
              >
                <Copy size={14} />
                复制账号密码
              </Button>
              <Button variant="primary" onClick={closeCreateModal}>
                完成
              </Button>
            </>
          ) : (
            <>
              <Button disabled={createBusy} onClick={closeCreateModal}>
                取消
              </Button>
              <Button
                variant="primary"
                loading={createBusy}
                disabled={createBusy || !parsedLogin.success || Boolean(createPasswordIssue)}
                onClick={() => void submitCreate()}
              >
                {createBusy ? "开通中…" : "确认开通"}
              </Button>
            </>
          )
        }
      >
        {createdCredential ? (
          <div className="stack">
            <div className="notice notice-info">
              <CheckCircle2 size={18} />
              请将以下登录凭证发送给老师。关闭此弹窗后，系统不再保存或展示明文密码。
            </div>
            <dl className="detail-pairs">
              <dt>老师姓名</dt>
              <dd>{teacher.name}</dd>
              <dt>登录账号</dt>
              <dd>{createdCredential.login}</dd>
              <dt>初始密码</dt>
              <dd>{createdCredential.password}</dd>
            </dl>
          </div>
        ) : (
          <div className="stack">
            <Field
              label="登录账号"
              required
              error={loginInput && !parsedLogin.success ? parsedLogin.error.issues[0]?.message : undefined}
            >
              <input
                type="text"
                autoComplete="off"
                placeholder="例如手机号、邮箱或英文账号"
                value={loginInput}
                onChange={(event) => setLoginInput(event.target.value)}
              />
            </Field>
            <PasswordToggleField
              label="初始密码"
              hint={accountPasswordHint}
              action={
                <Button size="xs" variant="ghost" onClick={() => fillRandomPassword("create")}>
                  <RefreshCw size={12} />
                  随机生成密码
                </Button>
              }
              error={
                createPassword && passwordError(createPassword, createPassword)
                  ? passwordError(createPassword, createPassword)
                  : undefined
              }
              value={createPassword}
              visible={createPasswordVisible}
              onToggleVisible={() => setCreatePasswordVisible((current) => !current)}
              onChange={setCreatePassword}
            />
            <PasswordToggleField
              label="确认密码"
              error={
                createConfirm && createPassword !== createConfirm
                  ? "两次输入的密码不一致"
                  : undefined
              }
              value={createConfirm}
              visible={createConfirmVisible}
              onToggleVisible={() => setCreateConfirmVisible((current) => !current)}
              onChange={setCreateConfirm}
            />
            {createError && (
              <p className="danger" role="alert">
                {createError}
              </p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={resetOpen && Boolean(account)}
        onClose={closeResetModal}
        title={resetCredential ? "老师端登录密码已重置" : `重置 ${teacher.name} 的登录密码`}
        width={480}
        footer={
          resetCredential ? (
            <>
              <Button
                variant="ghost"
                onClick={() =>
                  void copyText(
                    `登录账号：${resetCredential.login}\n新密码：${resetCredential.password}`,
                    "已复制账号和新密码",
                  )
                }
              >
                <Copy size={14} />
                复制账号密码
              </Button>
              <Button variant="primary" onClick={closeResetModal}>
                完成
              </Button>
            </>
          ) : (
            <>
              <Button disabled={resetBusy} onClick={closeResetModal}>
                取消
              </Button>
              <Button
                variant="primary"
                loading={resetBusy}
                disabled={resetBusy || Boolean(resetPasswordIssue)}
                onClick={() => void submitReset()}
              >
                {resetBusy ? "重置中…" : "确认重置"}
              </Button>
            </>
          )
        }
      >
        {resetCredential ? (
          <div className="stack">
            <div className="notice notice-info">
              <CheckCircle2 size={18} />
              密码已更新，该老师所有旧设备登录态已立即失效。关闭弹窗后系统不再展示明文密码。
            </div>
            <dl className="detail-pairs">
              <dt>登录账号</dt>
              <dd>{resetCredential.login}</dd>
              <dt>新密码</dt>
              <dd>{resetCredential.password}</dd>
            </dl>
          </div>
        ) : (
          <div className="stack">
            <div className="notice">
              <AlertTriangle size={18} />
              重置密码后，该老师所有已登录设备将立即下线，需使用新密码重新登录。
            </div>
            <div className="row between">
              <span className="muted">登录账号：{account?.phone}</span>
              <Button size="xs" variant="ghost" onClick={() => fillRandomPassword("reset")}>
                <RefreshCw size={12} />
                随机生成密码
              </Button>
            </div>
            <PasswordToggleField
              label="新密码"
              hint={accountPasswordHint}
              error={
                resetPassword && passwordError(resetPassword, resetPassword)
                  ? passwordError(resetPassword, resetPassword)
                  : undefined
              }
              value={resetPassword}
              visible={resetPasswordVisible}
              onToggleVisible={() => setResetPasswordVisible((current) => !current)}
              onChange={setResetPassword}
            />
            <PasswordToggleField
              label="确认新密码"
              error={
                resetConfirm && resetPassword !== resetConfirm
                  ? "两次输入的密码不一致"
                  : undefined
              }
              value={resetConfirm}
              visible={resetConfirmVisible}
              onToggleVisible={() => setResetConfirmVisible((current) => !current)}
              onChange={setResetConfirm}
            />
            {resetError && (
              <p className="danger" role="alert">
                {resetError}
              </p>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={statusTarget !== null && Boolean(account)}
        onClose={() => {
          if (!statusBusy) setStatusTarget(null);
        }}
        title={statusTarget ? "重新启用老师端登录账号" : "停用老师端登录账号"}
        width={440}
        footer={
          <>
            <Button disabled={statusBusy} onClick={() => setStatusTarget(null)}>
              取消
            </Button>
            <Button
              variant={statusTarget ? "primary" : "danger-solid"}
              loading={statusBusy}
              disabled={statusBusy}
              onClick={() => void confirmStatusChange()}
            >
              {statusBusy ? "处理中…" : statusTarget ? "确认启用" : "确认停用"}
            </Button>
          </>
        }
      >
        {statusTarget === false ? (
          <div className="stack">
            <div className="notice notice-danger">
              <ShieldAlert size={18} />
              <span>
                停用「{account?.phone}」后，老师将立即退出老师端且无法再登录；历史排课、考勤、薪资和反馈记录不受影响。
              </span>
            </div>
          </div>
        ) : (
          <div className="stack">
            <div className="notice notice-info">
              <AlertTriangle size={18} />
              <span>
                重新启用「{account?.phone}」后，老师需使用原账号密码重新登录（停用前的旧登录态已失效）。
              </span>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
