import { useState } from "react";
import {
  DEFAULT_ACCOUNT_AVATARS,
  type AccountAvatar,
} from "@crazytalk/shared";
import { useDemo } from "@crazytalk/shared/react";
import {
  Avatar,
  Button,
  Modal,
  defaultAvatarSource,
  useToast,
} from "@crazytalk/ui";
import DefaultAvatarPicker from "./DefaultAvatarPicker";

function normalizeAvatarChoice(
  name: string,
  avatar?: AccountAvatar,
): AccountAvatar {
  if (avatar && DEFAULT_ACCOUNT_AVATARS.includes(avatar)) return avatar;
  const fallback = defaultAvatarSource(name) as AccountAvatar;
  return DEFAULT_ACCOUNT_AVATARS.includes(fallback)
    ? fallback
    : DEFAULT_ACCOUNT_AVATARS[0];
}

export default function AccountAvatarModal({
  name,
  currentAvatar,
  onClose,
}: {
  name: string;
  currentAvatar?: AccountAvatar;
  onClose: () => void;
}) {
  const { act, preview } = useDemo();
  const toast = useToast();
  const [selected, setSelected] = useState<AccountAvatar>(() =>
    normalizeAvatarChoice(name, currentAvatar),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    if (busy || preview) return;
    setBusy(true);
    setError("");
    try {
      const result = await act({
        type: "account.avatar.update",
        avatar: selected,
      });
      toast(result.message || "头像已更新");
      onClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "头像更新失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      title="修改头像"
      width={420}
      onClose={() => {
        if (!busy) onClose();
      }}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={busy || preview}
            onClick={save}
          >
            保存头像
          </Button>
        </>
      }
    >
      <div className="stack account-avatar-modal">
        <div className="account-avatar-preview">
          <Avatar name={name} src={selected} size={64} />
          <div className="stack account-avatar-preview-meta">
            <strong>{name || "当前账号"}</strong>
            <small className="muted">从以下 4 个默认头像中选择</small>
          </div>
        </div>
        <DefaultAvatarPicker
          value={selected}
          onChange={setSelected}
          disabled={busy || preview}
        />
        {error && <p role="alert">{error}</p>}
      </div>
    </Modal>
  );
}
