import { CircleAlert, Clock3, Coffee } from "lucide-react";
import { DEMO_TODAY, type AvailabilitySlot } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";

const ORDERED_DAYS: {
  day: number;
  short: string;
  labelKey: "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
}[] = [
  { day: 1, short: "MON", labelKey: "mon" },
  { day: 2, short: "TUE", labelKey: "tue" },
  { day: 3, short: "WED", labelKey: "wed" },
  { day: 4, short: "THU", labelKey: "thu" },
  { day: 5, short: "FRI", labelKey: "fri" },
  { day: 6, short: "SAT", labelKey: "sat" },
  { day: 0, short: "SUN", labelKey: "sun" },
];

export function AvailabilityPage() {
  const { teacher, t } = useTeacherPortal();
  const slots = teacher?.availability ?? [];
  const pendingSchedule =
    teacher?.pendingSchedule &&
    teacher.pendingSchedule.effectiveDate > DEMO_TODAY
      ? teacher.pendingSchedule
      : undefined;

  function renderScheduleCard(scheduleSlots: AvailabilitySlot[]) {
    return (
      <div className="th5-card">
        {ORDERED_DAYS.map(({ day, short, labelKey }) => {
          const daySlots = scheduleSlots
            .filter((slot) => slot.day === day)
            .slice()
            .sort((a, b) => a.start.localeCompare(b.start));
          const hoursText = daySlots
            .map((slot) => `${slot.start} – ${slot.end}`)
            .join(" / ");

          return (
            <div key={day} className="th5-avrow">
              <span className="th5-daybadge">{short}</span>
              <div className="th5-grow">
                <h3>{t(labelKey)}</h3>
                <small>{hoursText || t("dayOff")}</small>
              </div>
              <span className="th5-clock" aria-hidden="true">
                {daySlots.length ? <Clock3 size={16} /> : <Coffee size={16} />}
              </span>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <SubpageShell title={t("availabilityTitle")} fallback="/me">
      <div className="th5-notice th5-withicon">
        <CircleAlert size={18} />
        <span>{t("availabilityNotice")}</span>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("weeklyHoursHeading")}</h2>
      </div>

      {renderScheduleCard(slots)}

      {pendingSchedule ? (
        <>
          <div className="th5-sectionhead">
            <h2>{t("upcomingScheduleHeading")}</h2>
            <small>
              {t("upcomingScheduleEffectivePrefix")}
              {pendingSchedule.effectiveDate}
              {t("upcomingScheduleEffectiveSuffix")}
            </small>
          </div>
          {renderScheduleCard(pendingSchedule.slots)}
        </>
      ) : null}
    </SubpageShell>
  );
}
