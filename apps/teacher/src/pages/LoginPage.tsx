import { useState } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, UserRound } from "lucide-react";
import type { BusinessLoginProps } from "@crazytalk/shared/react";
import teachingImg from "../assets/teaching.jpg";
import zh from "../locales/zh";
import en from "../locales/en";

export function TeacherLoginPage({
  login,
  password,
  onLoginChange,
  onPasswordChange,
  onSubmit,
  error,
  busy,
}: BusinessLoginProps) {
  const [lang, setLang] = useState<"zh" | "en">(() =>
    typeof window !== "undefined" &&
    window.sessionStorage.getItem("ct-h5-login-lang") === "en"
      ? "en"
      : "zh",
  );
  const [showPassword, setShowPassword] = useState(false);

  const dict = lang === "zh" ? zh : en;
  const displayError =
    lang === "en"
      ? error === zh.sessionExpiredError
        ? dict.sessionExpiredError
        : error === zh.teacherPortalOnlyError
          ? dict.teacherPortalOnlyError
          : error === zh.adminSessionOnTeacherPortalError
            ? dict.adminSessionOnTeacherPortalError
            : error
      : error;
  const toggleLang = (next: "zh" | "en") => {
    setLang(next);
    if (typeof window !== "undefined") {
      window.sessionStorage.setItem("ct-h5-login-lang", next);
    }
  };

  return (
    <div className="th5-root">
      <div className="th5-frame">
        <header className="th5-top th5-login-top">
          <div className="th5-langcap" role="group" aria-label="Language">
            <button
              type="button"
              className={lang === "zh" ? "on" : ""}
              onClick={() => toggleLang("zh")}
            >
              {dict.langZh}
            </button>
            <button
              type="button"
              className={lang === "en" ? "on" : ""}
              onClick={() => toggleLang("en")}
            >
              {dict.langEn}
            </button>
          </div>
        </header>

        <div className="th5-login-page">
          <div className="th5-login-hero" aria-hidden="true">
            <img src={teachingImg} alt="" />
          </div>

          <div className="th5-login-fields">
            <h1>{dict.signInTitle}</h1>
            <p className="th5-sub th5-login-intro">{dict.signInSub}</p>

            <form onSubmit={onSubmit}>
              <label className="th5-field">
                <span>{dict.signInAccount}</span>
                <div className="th5-login-input">
                  <UserRound size={18} />
                  <input
                    className="th5-input"
                    type="text"
                    autoComplete="username"
                    placeholder={dict.signInAccountPlaceholder}
                    value={login}
                    onChange={(e) => onLoginChange(e.target.value)}
                    required
                  />
                </div>
              </label>

              <label className="th5-field">
                <span>{dict.signInPassword}</span>
                <div className="th5-pw th5-login-input">
                  <LockKeyhole size={18} />
                  <input
                    className="th5-input"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    placeholder={dict.signInPasswordPlaceholder}
                    value={password}
                    onChange={(e) => onPasswordChange(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="th5-iconbtn"
                    aria-label={
                      showPassword ? dict.hidePassword : dict.showPassword
                    }
                    onClick={() => setShowPassword((prev) => !prev)}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
              </label>

              {displayError ? (
                <p role="alert" className="th5-error">
                  {displayError}
                </p>
              ) : null}

              <button
                type="submit"
                className="th5-primary th5-wide"
                disabled={busy}
              >
                <span>{busy ? dict.signingIn : dict.signInButton}</span>
                <ArrowRight size={17} />
              </button>
            </form>

            <p className="th5-caption th5-spaced">
              {dict.accountHelpCaption}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
