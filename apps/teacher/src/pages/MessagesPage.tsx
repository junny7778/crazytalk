import { useMemo, useState } from "react";
import {
  Bell,
  CalendarDays,
  CalendarOff,
  Camera,
  Check,
  CheckCheck,
  Clock,
  GraduationCap,
  Inbox,
  MessageSquare,
  SlidersHorizontal,
  UserMinus,
  Wallet,
  X,
} from "lucide-react";
import {
  formatBeijingDateTime,
  resolveTeacherMessageText,
  resolveTeacherMessageTopic,
  TEACHER_MESSAGE_TOPICS,
  type TeacherMessage,
  type TeacherMessageTopic,
} from "@crazytalk/shared";
import { useToast } from "@crazytalk/ui";
import { H5SheetModal } from "../components/H5SheetModal";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";

type FilterKey = "all" | "unread" | "system" | "academic";
type TopicFilterKey = "all" | TeacherMessageTopic;

export function MessagesPage() {
  const { teacher, messages, unreadCount, language, act, go, t } =
    useTeacherPortal();
  const toast = useToast();
  const [filter, setFilter] = useState<FilterKey>("all");
  const [topic, setTopic] = useState<TopicFilterKey>("all");
  const [topicSheetOpen, setTopicSheetOpen] = useState(false);
  const [limit, setLimit] = useState(25);

  const topicLabels: Record<TopicFilterKey, string> = {
    all: t("inboxTopicAll"),
    schedule: t("inboxTopicSchedule"),
    attendance: t("inboxTopicAttendance"),
    leave: t("inboxTopicLeave"),
    feedback: t("inboxTopicFeedback"),
    payroll_training: t("inboxTopicPayrollTraining"),
    other: t("inboxTopicOther"),
  };

  function handleLeftFilter(next: FilterKey) {
    setFilter(next);
    setLimit(25);
    if (next === "system" || next === "academic") {
      setTopic("all");
    }
  }

  function handleSelectTopic(next: TopicFilterKey) {
    setTopic(next);
    setLimit(25);
    if (next !== "all" && (filter === "system" || filter === "academic")) {
      setFilter("all");
    }
    setTopicSheetOpen(false);
  }

  const filtered = useMemo(
    () =>
      messages.filter((item) => {
        if (filter === "unread" && item.readAt) return false;
        if (filter === "system" && item.category !== "system") return false;
        if (filter === "academic" && item.category === "system") return false;
        if (topic !== "all" && resolveTeacherMessageTopic(item) !== topic) {
          return false;
        }
        return true;
      }),
    [messages, filter, topic],
  );

  const topicStats = useMemo(() => {
    const scope =
      filter === "unread" ? messages.filter((m) => !m.readAt) : messages;
    const counts: Record<TopicFilterKey, { total: number; unread: number }> = {
      all: { total: scope.length, unread: 0 },
      schedule: { total: 0, unread: 0 },
      attendance: { total: 0, unread: 0 },
      leave: { total: 0, unread: 0 },
      feedback: { total: 0, unread: 0 },
      payroll_training: { total: 0, unread: 0 },
      other: { total: 0, unread: 0 },
    };
    for (const item of scope) {
      const resolved = resolveTeacherMessageTopic(item);
      counts[resolved].total += 1;
      if (!item.readAt) {
        counts.all.unread += 1;
        counts[resolved].unread += 1;
      }
    }
    return counts;
  }, [messages, filter]);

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

  function topicIcon(key: TopicFilterKey, size = 18) {
    switch (key) {
      case "all":
        return <Inbox size={size} />;
      case "schedule":
        return <CalendarDays size={size} />;
      case "attendance":
        return <Clock size={size} />;
      case "leave":
        return <CalendarOff size={size} />;
      case "feedback":
        return <MessageSquare size={size} />;
      case "payroll_training":
        return <Wallet size={size} />;
      case "other":
        return <Bell size={size} />;
    }
  }

  function categoryIcon(msg: TeacherMessage) {
    if (msg.relatedId?.startsWith("offboard")) return <UserMinus size={18} />;
    if (
      msg.relatedId?.startsWith("missing-photo:") ||
      msg.targetPath?.endsWith("/close")
    ) {
      return <Camera size={18} />;
    }
    if (msg.category === "payroll" || msg.targetPath?.includes("/pay")) {
      return <Wallet size={18} />;
    }
    if (msg.category === "training" || msg.targetPath?.includes("/training")) {
      return <GraduationCap size={18} />;
    }
    const resolvedTopic = resolveTeacherMessageTopic(msg);
    if (resolvedTopic === "attendance") return <Clock size={18} />;
    if (resolvedTopic === "leave") return <CalendarOff size={18} />;
    if (resolvedTopic === "feedback") return <MessageSquare size={18} />;
    if (resolvedTopic === "other") return <Bell size={18} />;
    return <CalendarDays size={18} />;
  }

  const topicOptions: TopicFilterKey[] = ["all", ...TEACHER_MESSAGE_TOPICS];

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

      <div className="th5-inbox-toolbar">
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
              onClick={() => handleLeftFilter(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={`th5-chip th5-filter-btn ${topic !== "all" ? "on" : ""}`}
          aria-label={t("inboxCategoryFilterBtn")}
          aria-haspopup="dialog"
          aria-expanded={topicSheetOpen}
          aria-pressed={topic !== "all"}
          onClick={() => setTopicSheetOpen(true)}
        >
          <SlidersHorizontal size={17} aria-hidden="true" />
          {topic !== "all" ? (
            <i className="th5-filter-dot" aria-hidden="true" />
          ) : null}
        </button>
      </div>

      {topic !== "all" ? (
        <div className="th5-active-filter-bar" role="status">
          <span className="th5-active-filter-pill">
            <span>
              {t("inboxActiveCategoryPrefix")}
              {topicLabels[topic]}
            </span>
            <button
              type="button"
              className="th5-active-filter-clear"
              aria-label={t("inboxClearCategory")}
              onClick={() => {
                setTopic("all");
                setLimit(25);
              }}
            >
              <X size={13} aria-hidden="true" />
            </button>
          </span>
        </div>
      ) : null}

      <H5SheetModal
        open={topicSheetOpen}
        title={t("inboxCategorySheetTitle")}
        onClose={() => setTopicSheetOpen(false)}
      >
        {filter === "unread" ? (
          <p className="th5-sub th5-topic-hint">
            {t("inboxCategoryUnreadHint")}
          </p>
        ) : null}
        <div
          className="th5-topic-list"
          role="radiogroup"
          aria-label={t("inboxCategorySheetTitle")}
        >
          {topicOptions.map((key) => {
            const selected = topic === key;
            const stats = topicStats[key];
            return (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={selected}
                className={`th5-topic-option ${selected ? "on" : ""}`}
                onClick={() => handleSelectTopic(key)}
              >
                <span className="th5-topic-option-main">
                  <span className={`th5-sheeticon ${selected ? "" : "lav"}`}>
                    {topicIcon(key, 17)}
                  </span>
                  <span className="th5-topic-option-label">
                    {topicLabels[key]}
                  </span>
                </span>
                <span className="th5-topic-option-meta">
                  {filter !== "unread" && stats.unread > 0 ? (
                    <i className="th5-unread" aria-hidden="true" />
                  ) : null}
                  <span className="th5-topic-count">{stats.total}</span>
                  {selected ? (
                    <Check
                      size={16}
                      className="th5-topic-check"
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      </H5SheetModal>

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
              {t("offboardingEffectiveLabel")}
              {language === "zh" ? "：" : ": "}
              {ob.effectiveDate}
            </p>
            {ob.reason ? (
              <p className="th5-sub">
                {t("offboardingReasonLabel")}
                {language === "zh" ? "：" : ": "}
                {ob.reason}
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
              const display = resolveTeacherMessageText(msg, language);
              return (
                <button
                  key={msg.id}
                  type="button"
                  className={`th5-message th5-card ${unread ? "th5-peach" : ""}`}
                  onClick={() => openMessage(msg.id, msg.readAt, msg.targetPath)}
                >
                  <span className={`th5-sheeticon ${unread ? "" : "lav"}`}>
                    {categoryIcon(msg)}
                  </span>
                  <div>
                    <div className="th5-spread">
                      <h3>
                        {unread ? <i className="th5-unread" /> : null}
                        {display.title}
                      </h3>
                      <small>
                        {(msg.createdAt.includes("T")
                          ? formatBeijingDateTime(msg.createdAt).slice(5, 10)
                          : msg.createdAt.slice(5, 10)
                        ).replace("-", "/")}
                      </small>
                    </div>
                    <p>{display.body}</p>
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
