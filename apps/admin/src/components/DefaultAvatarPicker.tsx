import { Check } from "lucide-react";
import { DEFAULT_ACCOUNT_AVATARS, type AccountAvatar } from "@crazytalk/shared";

export default function DefaultAvatarPicker({
  value,
  onChange,
  disabled = false,
  label = "默认头像",
}: {
  value: string;
  onChange: (avatar: AccountAvatar) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <div className="account-avatar-options" role="group" aria-label={label}>
      {DEFAULT_ACCOUNT_AVATARS.map((avatar, index) => (
        <button
          type="button"
          key={avatar}
          className="account-avatar-option"
          aria-label={`默认头像 ${index + 1}`}
          aria-pressed={value === avatar}
          disabled={disabled}
          onClick={() => onChange(avatar)}
        >
          <img src={avatar} alt="" />
          <span>头像 {index + 1}</span>
          {value === avatar && (
            <span className="account-avatar-check" aria-hidden="true">
              <Check size={12} />
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
