import { Megaphone } from "lucide-react";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";

export function AnnouncementsPage() {
  const { announcements, t } = useTeacherPortal();

  return (
    <SubpageShell title={t("systemAnnouncements")} fallback="/">
      {announcements.length ? (
        <div className="th5-stack">
          {announcements.map((item) => (
            <article key={item.id} className="th5-profile-card th5-ann-card">
              <span className="th5-ann-meta">
                {item.publishedAt.slice(0, 10)} · {item.createdBy}
              </span>
              <h3 className="th5-ann-title">{item.title}</h3>
              <p className="th5-ann-body">{item.body}</p>
            </article>
          ))}
        </div>
      ) : (
        <div className="th5-profile-card">
          <div className="th5-empty">
            <Megaphone size={28} />
            <h3>{t("noAnnouncementsYet")}</h3>
          </div>
        </div>
      )}
    </SubpageShell>
  );
}
