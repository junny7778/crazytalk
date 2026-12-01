import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ImagePlus,
  Wallet,
} from "lucide-react";
import {
  DEMO_TODAY,
  hasPostClassPhoto,
  lessonPayPeriod,
  requiresPostClassPhoto,
  roundPay,
} from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { SubpageShell } from "../layouts/H5Layouts";
import { MonthSwitcher } from "../components/MonthSwitcher";

function formatPeso(v: number) {
  return `${v < 0 ? "−" : ""}₱${Math.abs(v).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function PayPage() {
  const {
    data,
    teacher,
    lessons,
    reports,
    studentCancelMinutes,
    go,
    t,
  } = useTeacherPortal();

  const [month, setMonth] = useState(DEMO_TODAY.slice(0, 7));
  const [half, setHalf] = useState<"1" | "2">(() =>
    Number(DEMO_TODAY.slice(8, 10)) <= 15 ? "1" : "2",
  );
  const [expanded, setExpanded] = useState(false);

  const period = `${month}-${half}`;
  const record = data.halfMonthPayroll?.find(
    (item) =>
      item.teacherId === teacher?.id &&
      item.period === period &&
      item.status !== "待确认",
  );

  const missingPhotoLessons = lessons.filter(
    (l) =>
      lessonPayPeriod(l.date) === period &&
      l.status !== "未开始" &&
      requiresPostClassPhoto(l, studentCancelMinutes) &&
      !hasPostClassPhoto(reports, l.id),
  );

  const rows = record?.snapshot?.rows ?? [];
  const baseRows = rows.filter((r) => r.category === "底薪");
  const bonusRows = rows.filter((r) => r.category === "奖金");
  const deductionRows = rows.filter((r) => r.category === "扣款");
  const adjustRows = rows.filter((r) => r.category === "人工调整");

  const sumRows = (list: typeof rows) =>
    roundPay(list.reduce((acc, r) => acc + r.teacher, 0));

  const basePay = sumRows(baseRows);
  const bonusPay = sumRows(bonusRows);
  const deductionPay = sumRows(deductionRows);
  const adjustmentPay = sumRows(adjustRows);
  const totalPay = sumRows(rows);

  const rangeText =
    half === "1"
      ? `${month.replace("-", "/")}/01 – ${month.slice(5, 7)}/15`
      : `${month.replace("-", "/")}/16 – ${month.slice(5, 7)}/${new Date(
          Number(month.slice(0, 4)),
          Number(month.slice(5, 7)),
          0,
        ).getDate()}`;

  return (
    <SubpageShell title={t("payTitle")} fallback="/me">
      <MonthSwitcher month={month} onChange={setMonth} />

      <div className="th5-seg" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={half === "1"}
          className={half === "1" ? "on" : ""}
          onClick={() => {
            setHalf("1");
            setExpanded(false);
          }}
        >
          {t("firstHalfMonth")}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={half === "2"}
          className={half === "2" ? "on" : ""}
          onClick={() => {
            setHalf("2");
            setExpanded(false);
          }}
        >
          {t("secondHalfMonth")}
        </button>
      </div>

      {missingPhotoLessons.length > 0 ? (
        <button
          type="button"
          className="th5-notice th5-banner"
          onClick={() => go(`/lessons/${missingPhotoLessons[0].id}/close`)}
        >
          <ImagePlus size={20} />
          <div className="th5-grow">
            <b>
              {missingPhotoLessons.length}
              {t("missingPhotoPayBannerTitle")}
            </b>
            <p>{t("missingPhotoPayBannerDesc")}</p>
          </div>
          <ChevronRight size={16} />
        </button>
      ) : null}

      {record ? (
        <>
          <div className="th5-hero th5-arc th5-payhero">
            <div className="th5-herohead">
              <span className="th5-withicon">
                <Wallet size={18} />
                <span>{t("payTotalLabel")}</span>
              </span>
              <span className="th5-tag good">
                {record.status === "已发放"
                  ? t("payStatusPaid")
                  : t("payStatusConfirmed")}
              </span>
            </div>
            <h2>{formatPeso(totalPay)}</h2>
            <div className="th5-infoText">{rangeText}</div>
          </div>

          <div className="th5-sectionhead">
            <h2>{t("paySummaryHeading")}</h2>
          </div>

          <div className="th5-card th5-totals">
            <div>
              <b>{t("payBase")}</b>
              <span className="th5-grow">
                {baseRows.length}
                {t("lessonsShortUnit")}
              </span>
              <b>{formatPeso(basePay)}</b>
            </div>
            <div>
              <b>{t("payBonus")}</b>
              <span className="th5-grow">
                {bonusRows.length}
                {t("itemsShortUnit")}
              </span>
              <b>{formatPeso(bonusPay)}</b>
            </div>
            <div>
              <b>{t("payDeduction")}</b>
              <span className="th5-grow">
                {deductionRows.length}
                {t("itemsShortUnit")}
              </span>
              <b>{formatPeso(deductionPay)}</b>
            </div>
            <div>
              <b>{t("payAdjustment")}</b>
              <span className="th5-grow">
                {adjustRows.length}
                {t("itemsShortUnit")}
              </span>
              <b>{formatPeso(adjustmentPay)}</b>
            </div>
          </div>

          <button
            type="button"
            className="th5-detailsrow th5-spread th5-card th5-spaced"
            onClick={() => setExpanded((prev) => !prev)}
          >
            <span>{t("payDetailsTitle")}</span>
            <span className="th5-withicon">
              <span>{expanded ? t("collapseLabel") : t("expandLabel")}</span>
              {expanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </span>
          </button>

          {expanded ? (
            <div className="th5-card th5-totals th5-spaced">
              {rows.length ? (
                rows.map((entry) => (
                  <div key={entry.key}>
                    <span>
                      {entry.date} · {entry.title}
                      {entry.detail ? (
                        <>
                          <br />
                          {entry.detail}
                        </>
                      ) : null}
                    </span>
                    <b>{formatPeso(entry.teacher)}</b>
                  </div>
                ))
              ) : (
                <div>
                  <span>{t("noPayDetails")}</span>
                </div>
              )}
            </div>
          ) : null}

          {deductionRows.length > 0 ? (
            <>
              <div className="th5-sectionhead">
                <h2>{t("deductionDetailsHeading")}</h2>
              </div>
              <div className="th5-stack">
                {deductionRows.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    className="th5-studentLine th5-card"
                    onClick={() => {
                      if (entry.lessonId) go(`/lessons/${entry.lessonId}`);
                    }}
                  >
                    <div className="th5-grow">
                      <h3>{entry.title}</h3>
                      <small className="th5-muted">
                        {entry.date.slice(5).replace("-", "/")} ·{" "}
                        {entry.detail}
                      </small>
                    </div>
                    <b>{formatPeso(entry.teacher)}</b>
                    {entry.lessonId ? <ChevronRight size={14} /> : null}
                  </button>
                ))}
              </div>
            </>
          ) : null}
        </>
      ) : (
        <div className={`th5-empty ${missingPhotoLessons.length ? "th5-spaced" : ""}`}>
          <Wallet size={28} />
          <h3>{t("payPendingTitle")}</h3>
          <p className="th5-sub">{t("payPendingDesc")}</p>
        </div>
      )}
    </SubpageShell>
  );
}
