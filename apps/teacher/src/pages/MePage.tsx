import {
  CalendarClock,
  CalendarOff,
  ChevronRight,
  Fingerprint,
  GraduationCap,
  MessageSquareText,
  Settings,
  Wallet,
} from "lucide-react";
import { Avatar } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { TabShell } from "../layouts/H5Layouts";

export function MePage() {
  const { data, teacher, trainingCourses, trainingAttempts, go, t } =
    useTeacherPortal();

  const pendingLeaveCount = data.leaves.filter(
    (lv) => lv.teacherId === teacher?.id && lv.status === "待审批",
  ).length;

  const requiredCourses = trainingCourses.filter((c) => c.required);
  const requiredPassed = requiredCourses.filter((c) =>
    trainingAttempts.some((a) => a.courseId === c.id && a.passed),
  ).length;
  const trainingPendingCount = Math.max(
    0,
    requiredCourses.length - requiredPassed,
  );

  return (
    <TabShell title={t("meTitle")}>
      <div className="th5-profilecard th5-card th5-mehead">
        <Avatar name={teacher?.name || "T"} src={teacher?.photo} size={74} />
        <div>
          <p className="th5-kicker">{t("teacherRoleKicker")}</p>
          <h2>{teacher?.name || "Teacher"}</h2>
          <p className="th5-sub">
            {teacher?.so}　·　{teacher?.accent}
          </p>
        </div>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("myWorkspaceHeading")}</h2>
      </div>

      {/* 2x2 Pastel Grid — Exact 4 colors (peach/lav/mint/sand) & white icon box, NO subtitle descriptions */}
      <section className="th5-tiles" aria-label={t("meTitle")}>
        <button
          type="button"
          className="th5-peach"
          onClick={() => go("/me/availability")}
        >
          <span className="th5-tileicon">
            <CalendarClock size={24} />
          </span>
          <strong>{t("tileAvailability")}</strong>
        </button>

        <button
          type="button"
          className="th5-lav"
          onClick={() => go("/me/attendance")}
        >
          <span className="th5-tileicon">
            <Fingerprint size={24} />
          </span>
          <strong>{t("tileAttendance")}</strong>
        </button>

        <button
          type="button"
          className="th5-mint"
          onClick={() => go("/me/pay")}
        >
          <span className="th5-tileicon">
            <Wallet size={24} />
          </span>
          <strong>{t("tilePay")}</strong>
        </button>

        <button
          type="button"
          className="th5-sand"
          onClick={() => go("/me/training")}
        >
          <span className="th5-tileicon">
            <GraduationCap size={24} />
          </span>
          <strong>{t("tileTraining")}</strong>
          {trainingPendingCount > 0 ? (
            <span className="th5-tag warn">{trainingPendingCount}</span>
          ) : null}
        </button>

        <button
          type="button"
          className="th5-pastel-sky th5-tile-wide"
          onClick={() => go("/me/attendance?tab=leave")}
        >
          <span className="th5-tileicon" aria-hidden="true">
            <CalendarOff size={22} />
          </span>
          <strong className="th5-tile-wide-title">
            {t("meLeaveShortcutTitle")}
          </strong>
          {pendingLeaveCount > 0 ? (
            <span className="th5-tag warn">
              {pendingLeaveCount}
              {t("meLeavePendingSuffix")}
            </span>
          ) : null}
          <ChevronRight size={16} className="th5-tile-wide-arrow" />
        </button>
      </section>

      <div className="th5-sectionhead">
        <h2>{t("moreServicesHeading")}</h2>
      </div>

      {/* Bottom White Card — ONLY 2 Rows (NO Monthly Report) */}
      <div className="th5-card th5-services">
        <button
          type="button"
          className="th5-service"
          onClick={() => go("/me/feedback")}
        >
          <span className="th5-service-icon" aria-hidden="true">
            <MessageSquareText size={19} />
          </span>
          <span>{t("menuFeedback")}</span>
          <ChevronRight size={16} />
        </button>
        <button
          type="button"
          className="th5-service"
          onClick={() => go("/me/account")}
        >
          <span className="th5-service-icon" aria-hidden="true">
            <Settings size={19} />
          </span>
          <span>{t("menuAccount")}</span>
          <ChevronRight size={16} />
        </button>
      </div>
    </TabShell>
  );
}
