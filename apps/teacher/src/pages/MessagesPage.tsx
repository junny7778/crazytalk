import { useState } from "react";
import {
  CalendarDays,
  Camera,
  CheckCheck,
  GraduationCap,
  Inbox,
  UserMinus,
  Wallet,
} from "lucide-react";
import { useToast } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";

type FilterKey = "all" | "unread" | "system" | "academic";

export function MessagesPage() {
  const { teacher, messages, unreadCount, language, act, go, t } =
    useTeacherPortal();
  const toast = useToast();
  const [filter, setFilter] = useState<FilterKey>("all");
  const [limit, setLimit] = useState(25);

  const filtered = messages.filter((item) => {
    if (filter === "unread") return !item.readAt;
    if (filter === "system") return item.category === "system";
    if (filter === "academic") return item.category !== "system";
    return true;
  });

  async function markAllRead() {
    if (!teacher || unreadCount === 0) return;
    try {
      await act({ type: "teacherMessage.readAll", teacherId: teacher.id });
      toast(t("markAllReadToast"));
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("retry"));
    }
  }

  async function openMessage(id: string, readAt?: string, targetPath?: string) {
    if (!readAt) {
      try {
        await act({ type: "teacherMessage.read", id });
      } catch {
        // non-blocking
      }
    }
    if (targetPath) go(targetPath);
  }

  function categoryIcon(
    category: string,
    targetPath?: string,
    relatedId?: string,
  ) {
    if (relatedId?.startsWith("offboard")) return <UserMinus size={18} />;
    if (
      relatedId?.startsWith("missing-photo:") ||
      targetPath?.endsWith("/close")
    )
      return <Camera size={18} />;
    if (category === "payroll" || targetPath?.includes("/pay"))
      return <Wallet size={18} />;
    if (category === "training" || targetPath?.includes("/training"))
      return <GraduationCap size={18} />;
    return <CalendarDays size={18} />;
  }

  return (
    <TabShell title={t("inboxTitle")}>
      <div className="th5-daynav">
        <div>
          <p className="th5-kicker">
            {unreadCount}
            {t("unreadCountSuffix")}
          </p>
          <h1>{t("inboxHeading")}</h1>
        </div>
        <button
          type="button"
          className="th5-plainlink"
          onClick={markAllRead}
          disabled={unreadCount === 0}
        >
          <CheckCheck size={16} />
          <span>{t("markAllRead")}</span>
        </button>
      </div>

      <div className="th5-chips">
        {(
          [
            ["all", t("filterAll")],
            ["unread", t("filterUnread")],
            ["system", t("filterSystem")],
            ["academic", t("filterAcademic")],
          ] as [FilterKey, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`th5-chip ${filter === key ? "on" : ""}`}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {teacher?.offboarding ? (() => {
        const ob = teacher.offboarding;
        const total = ob.totalNoticeCount ?? ob.studentNotices.length;
        const done =
          ob.notifiedNoticeCount ??
          ob.studentNotices.filter((n) => n.notified).length;
        const statusLabel =
          ob.status === "pending_notice"
            ? t("offboardingStatusPendingNotice")
            : ob.status === "scheduled"
              ? t("offboardingStatusScheduled")
              : t("offboardingStatusCompleted");
        const tagClass =
          ob.status === "pending_notice"
            ? "th5-tag warn"
            : ob.status === "scheduled"
              ? "th5-tag info"
              : "th5-tag bad";
        return (
          <section
            className="th5-card th5-peach th5-spaced"
            aria-label={t("offboardingCardTitle")}
          >
            <div className="th5-spread">
              <div className="row gap-8">
                <UserMinus size={18} />
                <h3>{t("offboardingCardTitle")}</h3>
              </div>
              <span className={tagClass}>{statusLabel}</span>
            </div>
            <p className="th5-sub">
              {t("offboardingEffectiveLabel")}：{ob.effectiveDate}
            </p>
            {ob.reason ? (
              <p className="th5-sub">
                {t("offboardingReasonLabel")}：{ob.reason}
              </p>
            ) : null}
            {ob.status === "pending_notice" && total > 0 ? (
              <p className="th5-sub">
                {t("offboardingProgressPre")}
                {done}/{total}
              </p>
            ) : null}
          </section>
        );
      })() : null}

      <div className="th5-stack th5-spaced">
        {filtered.length ? (
          <>
            {filtered.slice(0, limit).map((msg) => {
              const unread = !msg.readAt;
              return (
                <button
                  key={msg.id}
                  type="button"
                  className={`th5-message th5-card ${unread ? "th5-peach" : ""}`}
                  onClick={() => openMessage(msg.id, msg.readAt, msg.targetPath)}
                >
                  <span className={`th5-sheeticon ${unread ? "" : "lav"}`}>
                    {categoryIcon(msg.category, msg.targetPath, msg.relatedId)}
                  </span>
                  <div>
                    <div className="th5-spread">
                      <h3>
                        {unread ? <i className="th5-unread" /> : null}
                        {msg.title}
                      </h3>
                      <small>{msg.createdAt.slice(5, 10).replace("-", "/")}</small>
                    </div>
                    <p>{msg.body}</p>
                    {msg.targetPath ? (
                      <span className="th5-jump">{t("openActionLink")}</span>
                    ) : null}
                  </div>
                </button>
              );
            })}
            {filtered.length > limit && (
              <button
                type="button"
                className="th5-chip"
                onClick={() => setLimit((n) => n + 25)}
              >
                {language === "zh"
                  ? `显示更多（剩余 ${filtered.length - limit}）`
                  : `Show more (${filtered.length - limit} remaining)`}
              </button>
            )}
          </>
        ) : (
          <div className="th5-empty">
            <Inbox size={28} />
            <h3>{t("noMessages")}</h3>
            <p className="th5-sub">{t("noMessagesHint")}</p>
          </div>
        )}
      </div>
    </TabShell>
  );
}
