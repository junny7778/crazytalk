import { Avatar } from "@crazytalk/ui";
import { MessageSquareText } from "lucide-react";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import {
  localizeFeedbackMeasures,
  localizeFeedbackRating,
  localizeFeedbackVerdict,
} from "../utils";

export function FeedbackPage() {
  const { data, teacher, students, feedback, language, go, t } =
    useTeacherPortal();

  const positive = feedback.filter((item) => item.rating === "好评");
  const improvement = feedback.filter((item) => item.rating === "差评");

  return (
    <SubpageShell title={t("feedbackTitle")} fallback="/me">
      <div className="th5-stats">
        <div className="th5-mint">
          <strong>{positive.length}</strong>
          <span>{t("positiveCount")}</span>
        </div>
        <div className="th5-peach">
          <strong>{improvement.length}</strong>
          <span>{t("improvementCount")}</span>
        </div>
      </div>

      <div className="th5-sectionhead">
        <h2>{t("reviewedFeedbackHeading")}</h2>
      </div>

      {feedback.length ? (
        <div className="th5-stack">
          {feedback.map((item) => {
            const student = students.find((s) => s.id === item.studentId);
            const confirmedDeduction = data.actions.find(
              (a) =>
                a.teacherId === teacher?.id &&
                a.feedbackId === item.id &&
                a.type === "扣款" &&
                a.status === "已确认",
            );
            const hasPayslipComplaintRow = (data.halfMonthPayroll ?? []).some(
              (record) =>
                record.teacherId === teacher?.id &&
                record.status !== "待确认" &&
                record.snapshot?.rows.some(
                  (row) =>
                    row.key === `complaint:${item.id}` ||
                    row.key === `serious:${item.id}`,
                ),
            );
            const isPayrollRuleComplaint =
              item.rating === "差评" &&
              (item.tmResult === "处理成功" ||
                Boolean(item.payrollRuleComplaint) ||
                hasPayslipComplaintRow);
            const summaryLine = [
              localizeFeedbackVerdict(item.verdict, language),
              localizeFeedbackMeasures(item.measures, language),
            ]
              .filter(Boolean)
              .join(" · ");

            return (
              <article key={item.id} className="th5-block">
                <div className="th5-spread">
                  <div className="th5-identity">
                    <Avatar name={student?.name || item.studentId} size={35} />
                    <div>
                      <h3>{student?.name || item.studentId}</h3>
                      <small className="th5-muted">
                        {item.date.slice(5).replace("-", "/")}
                      </small>
                    </div>
                  </div>
                  <span
                    className={`th5-tag ${
                      item.rating === "好评"
                        ? "good"
                        : item.rating === "差评"
                          ? "warn"
                          : "info"
                    }`}
                  >
                    {localizeFeedbackRating(item.rating, language)}
                  </span>
                </div>

                <p className="th5-quote">{item.content}</p>

                {summaryLine ? (
                  <p className="th5-caption">{summaryLine}</p>
                ) : null}

                {isPayrollRuleComplaint ? (
                  <button
                    type="button"
                    className="th5-plainlink"
                    onClick={() => go("/me/pay")}
                  >
                    {t("viewInPayroll")}
                  </button>
                ) : confirmedDeduction ? (
                  <button
                    type="button"
                    className="th5-plainlink"
                    onClick={() => go("/me/pay")}
                  >
                    {t("viewInPayroll")} (₱{confirmedDeduction.amount})
                  </button>
                ) : null}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="th5-empty">
          <MessageSquareText size={28} />
          <h3>{t("noFeedbackRecords")}</h3>
        </div>
      )}
    </SubpageShell>
  );
}
