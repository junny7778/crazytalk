import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import {
  ArrowLeft,
  CalendarDays,
  Home,
  Inbox,
  UserRound,
  Users,
} from "lucide-react";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";

export function MobileFrame({ children }: { children: ReactNode }) {
  return (
    <div className="th5-root">
      <div className="th5-frame">{children}</div>
    </div>
  );
}

export function TabShell({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  const {
    language,
    setLanguage,
    teacher,
    pendingLessons,
    unreadCount,
    trainingCourses,
    trainingAttempts,
    go,
    t,
    to,
  } = useTeacherPortal();

  const hasPendingTraining = trainingCourses
    .filter((c) => c.required)
    .some((c) => !trainingAttempts.some((a) => a.courseId === c.id && a.passed));

  const tabs = [
    {
      path: "/",
      label: t("tabToday"),
      icon: Home,
      end: true,
      badge: pendingLessons.length > 0 ? pendingLessons.length : undefined,
    },
    { path: "/schedule", label: t("tabSchedule"), icon: CalendarDays },
    { path: "/students", label: t("tabStudents"), icon: Users },
    {
      path: "/messages",
      label: t("tabInbox"),
      icon: Inbox,
      badge: unreadCount > 0 ? unreadCount : undefined,
    },
    {
      path: "/me",
      label: t("tabMe"),
      icon: UserRound,
      dot: hasPendingTraining,
    },
  ];

  return (
    <MobileFrame>
      <header className="th5-top">
        <button
          type="button"
          className="th5-avatbtn"
          aria-label={t("meTitle")}
          onClick={() => go("/me")}
        >
          <Avatar name={teacher?.name || "T"} size={34} />
        </button>
        <strong>{title}</strong>
        <div className="th5-langcap" role="group" aria-label="Language">
          <button
            type="button"
            className={language === "zh" ? "on" : ""}
            onClick={() => setLanguage("zh")}
          >
            {t("langZh")}
          </button>
          <button
            type="button"
            className={language === "en" ? "on" : ""}
            onClick={() => setLanguage("en")}
          >
            {t("langEn")}
          </button>
        </div>
      </header>

      <main className="th5-content tabpage">{children}</main>

      <div className="th5-dock-wrap">
        <nav className="th5-dock" aria-label="Primary navigation">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.path}
                to={to(tab.path)}
                end={tab.end}
                className={({ isActive }) =>
                  `th5-dock-item ${isActive ? "active" : ""}`
                }
              >
                <Icon size={19} />
                <span>{tab.label}</span>
                {tab.badge ? (
                  <span className="th5-dock-badge">
                    {tab.badge > 99 ? "99+" : tab.badge}
                  </span>
                ) : tab.dot ? (
                  <span className="th5-dock-badge dot" />
                ) : null}
              </NavLink>
            );
          })}
        </nav>
      </div>
    </MobileFrame>
  );
}

export function SubpageShell({
  title,
  fallback = "/me",
  stickyCta,
  children,
}: {
  title: string;
  fallback?: string;
  stickyCta?: ReactNode;
  children: ReactNode;
}) {
  const { back, t } = useTeacherPortal();
  return (
    <MobileFrame>
      <header className="th5-top secbar">
        <button
          type="button"
          className="th5-round"
          aria-label={t("back")}
          onClick={() => back(fallback)}
        >
          <ArrowLeft size={19} />
        </button>
        <strong>{title}</strong>
      </header>
      <main className={`th5-content ${stickyCta ? "with-footer" : ""}`}>
        {children}
      </main>
      {stickyCta ? <footer className="th5-footer">{stickyCta}</footer> : null}
    </MobileFrame>
  );
}

export function SheetDetailShell({
  title,
  fallback = "/",
  stickyCta,
  children,
}: {
  title: string;
  fallback?: string;
  stickyCta?: ReactNode;
  children: ReactNode;
}) {
  const { back, t } = useTeacherPortal();
  return (
    <MobileFrame>
      <header className="th5-sheetbar th5-arc">
        <button
          type="button"
          className="th5-round"
          aria-label={t("back")}
          onClick={() => back(fallback)}
        >
          <ArrowLeft size={19} />
        </button>
        <strong>{title}</strong>
      </header>
      <main className={`th5-sheet ${stickyCta ? "" : "no-footer"}`}>
        <div className="th5-handle" aria-hidden="true" />
        {children}
      </main>
      {stickyCta ? <footer className="th5-footer">{stickyCta}</footer> : null}
    </MobileFrame>
  );
}
