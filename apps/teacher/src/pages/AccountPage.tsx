import { useState } from "react";
import { ChevronRight, KeyRound, LogOut } from "lucide-react";
import {
  accountPasswordHint,
  accountPasswordHintEn,
  validateAccountPassword,
} from "@crazytalk/shared";
import { businessMode, businessRequest } from "@crazytalk/shared/react";
import { Avatar, useToast } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { H5SheetModal } from "../components/H5SheetModal";

export function AccountPage() {
  const { teacher, language, t } = useTeacherPortal();
  const toast = useToast();

  const [pwdOpen, setPwdOpen] = useState(false);
  const [currentPwd, setCurrentPwd] = useState("");
  const [nextPwd, setNextPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [pwdError, setPwdError] = useState("");
  const [busy, setBusy] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);

  async function savePassword(event: React.FormEvent) {
    event.preventDefault();
    setPwdError("");
    if (nextPwd !== confirmPwd) {
      setPwdError(t("passwordMismatch"));
      return;
    }
    const validationError = validateAccountPassword(nextPwd, language);
    if (validationError) {
      setPwdError(validationError);
      return;
    }
    setBusy(true);
    try {
      if (businessMode()) {
        await businessRequest("/password", "POST", {
          current: currentPwd,
          next: nextPwd,
        });
        toast(t("passwordUpdated"));
      } else {
        toast(t("passwordUpdatedDemo"));
      }
      setPwdOpen(false);
      setCurrentPwd("");
      setNextPwd("");
      setConfirmPwd("");
    } catch (cause) {
      setPwdError(cause instanceof Error ? cause.message : t("retry"));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    if (businessMode()) {
      await businessRequest("/session", "DELETE").catch(() => undefined);
      window.location.reload();
      return;
    }
    setSignOutOpen(false);
    toast(t("signOutDemoNotice"));
  }

  return (
    <SubpageShell title={t("accountTitle")} fallback="/me">
      <div className="th5-profilecard th5-card th5-mehead">
        <Avatar name={teacher?.name || "T"} src={teacher?.photo} size={50} />
        <div>
          <h2>{teacher?.name || "Teacher"}</h2>
          <small className="th5-muted">
            {teacher?.teacherNumber ? `${teacher.teacherNumber} · ` : ""}
            {teacher?.so} · {teacher?.accent}
          </small>
        </div>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("personalDetailsHeading")}</h2>
      </div>

      <div className="th5-kv">
        <div>
          <span>{t("teacherIdLabel")}</span>
          <b>{teacher?.teacherNumber || teacher?.id || "—"}</b>
        </div>
        <div>
          <span>{t("qualificationLabel")}</span>
          <b>{teacher?.accent || "—"}</b>
        </div>
        <div>
          <span>{t("teamLabel")}</span>
          <b>{teacher?.so || "—"}</b>
        </div>
      </div>

      <div className="th5-block th5-spaced">
        <h3>{t("teachingPhilosophyHeading")}</h3>
        {teacher?.teachingPhilosophy ? (
          <p className="th5-quote">{teacher.teachingPhilosophy}</p>
        ) : null}
        <p className="th5-formhint">{t("accountEditHint")}</p>
      </div>

      {/* NO language toggle here — language toggle stays strictly in the top bar */}
      <div className="th5-card th5-services th5-spaced">
        <button
          type="button"
          className="th5-service"
          onClick={() => setPwdOpen(true)}
        >
          <span className="th5-service-icon" aria-hidden="true">
            <KeyRound size={19} />
          </span>
          <span>{t("changePasswordAction")}</span>
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          className="th5-service danger"
          onClick={() => setSignOutOpen(true)}
        >
          <span className="th5-service-icon" aria-hidden="true">
            <LogOut size={19} />
          </span>
          <span>{t("signOutAction")}</span>
          <ChevronRight size={16} />
        </button>
      </div>

      <H5SheetModal
        open={pwdOpen}
        title={t("changePasswordAction")}
        onClose={() => {
          if (busy) return;
          setPwdOpen(false);
          setCurrentPwd("");
          setNextPwd("");
          setConfirmPwd("");
          setPwdError("");
        }}
      >
        <form onSubmit={savePassword}>
          {businessMode() ? (
            <label className="th5-field">
              <span>{t("currentPasswordLabel")}</span>
              <input
                className="th5-input"
                type="password"
                autoComplete="current-password"
                value={currentPwd}
                onChange={(e) => setCurrentPwd(e.target.value)}
                required
              />
            </label>
          ) : null}

          <label className="th5-field">
            <span>{t("newPasswordLabel")}</span>
            <input
              className="th5-input"
              type="password"
              autoComplete="new-password"
              value={nextPwd}
              onChange={(e) => setNextPwd(e.target.value)}
              required
            />
          </label>
          <p className="th5-formhint">
            {language === "en" ? accountPasswordHintEn : accountPasswordHint}
          </p>

          <label className="th5-field">
            <span>{t("confirmPasswordLabel")}</span>
            <input
              className="th5-input"
              type="password"
              autoComplete="new-password"
              value={confirmPwd}
              onChange={(e) => setConfirmPwd(e.target.value)}
              required
            />
          </label>

          {pwdError ? <p className="th5-error">{pwdError}</p> : null}

          <button
            type="submit"
            className="th5-primary th5-wide"
            disabled={busy}
          >
            {busy ? t("saving") : t("savePasswordBtn")}
          </button>
        </form>
      </H5SheetModal>

      <H5SheetModal
        open={signOutOpen}
        title={t("signOutConfirmTitle")}
        onClose={() => setSignOutOpen(false)}
      >
        <p className="th5-sub">{t("signOutConfirmDesc")}</p>
        <div className="th5-buttons">
          <button
            type="button"
            className="th5-secondary"
            onClick={() => setSignOutOpen(false)}
          >
            {t("cancel")}
          </button>
          <button
            type="button"
            className="th5-primary"
            onClick={handleSignOut}
          >
            {t("signOutAction")}
          </button>
        </div>
      </H5SheetModal>
    </SubpageShell>
  );
}
