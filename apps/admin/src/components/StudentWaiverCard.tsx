import { CheckCircle2, Clock3, ShieldAlert } from "lucide-react";
import type { StudentCancelEntitlement } from "@crazytalk/shared";

function formatEntitlementUsage(entitlement: StudentCancelEntitlement) {
  const totalWaived = entitlement.used + entitlement.overrideCount;
  return entitlement.overrideCount > 0
    ? `累计已免扣 ${totalWaived} 次，含组长特批 ${entitlement.overrideCount} 次`
    : `已免扣 ${totalWaived} 次`;
}

export function StudentWaiverCard({
  scenario,
  entitlement,
  plannedUnits,
  waiverMode,
  canExtraWaive,
  strictWithin3hCancel = false,
  onChange,
}: {
  /** "over_3h" = free pre-cancel; "within_3h" = pre-class <3h cancel; "student_absent" = in-class student absence; "both_absent" = in-class both absent */
  scenario: "over_3h" | "within_3h" | "student_absent" | "both_absent";
  entitlement: StudentCancelEntitlement;
  plannedUnits: number;
  waiverMode: "none" | "entitlement" | "leader_override";
  canExtraWaive: boolean;
  /** When true (active lesson.cancel within 3h), cancellation is only allowed via entitlement or leader override (never deduct-cancel). */
  strictWithin3hCancel?: boolean;
  onChange: (next: "none" | "entitlement" | "leader_override") => void;
}) {
  const effectiveWaiverMode: "none" | "entitlement" | "leader_override" =
    scenario === "over_3h"
      ? "none"
      : waiverMode === "entitlement" && entitlement.remaining > 0
        ? "entitlement"
        : waiverMode === "leader_override" &&
            entitlement.remaining === 0 &&
            canExtraWaive
          ? "leader_override"
          : "none";

  const stateClass =
    scenario === "over_3h"
      ? "is-free"
      : entitlement.remaining > 0
        ? "is-within"
        : "is-exhausted";

  const prefixLabel =
    scenario === "student_absent"
      ? "课中学员缺席"
      : scenario === "both_absent"
        ? "课中老师学员缺席"
        : "课前 3 小时内取消";

  const sharedQuotaNote = `3h 内取消、学员缺席与老师学员缺席共用 1 套餐 1 次${entitlement.shared ? "，共享订单共用" : ""}`;

  return (
    <div className={`sc-entitlement-card ${stateClass}`}>
      {scenario === "over_3h" ? (
        <>
          <div className="sc-entitlement-head">
            <CheckCircle2 size={16} />
            <strong>提前 3 小时以上取消 · 不扣学员课时</strong>
          </div>
          <p className="sc-entitlement-desc">
            不消耗免扣课时权益，当前剩余 {entitlement.remaining} /{" "}
            {entitlement.granted} 次（{formatEntitlementUsage(entitlement)}）。
          </p>
        </>
      ) : entitlement.remaining > 0 ? (
        <>
          <div className="sc-entitlement-head">
            <Clock3 size={16} />
            <strong>
              {strictWithin3hCancel
                ? `${prefixLabel} · 使用 1 次新购免扣权益（不扣课时）`
                : `${prefixLabel} · 默认扣除 ${plannedUnits} 课时`}
            </strong>
          </div>
          <p className="sc-entitlement-desc">
            套餐免扣权益剩余 {entitlement.remaining} / {entitlement.granted}{" "}
            次（{formatEntitlementUsage(entitlement)}；{sharedQuotaNote}）。
          </p>
          {strictWithin3hCancel ? (
            <p className="sc-entitlement-note">
              3 小时内取消仅支持免扣取消：本次将自动消耗 1 次新购免扣权益，本节不扣课时，使用后剩余{" "}
              {Math.max(0, entitlement.remaining - 1)} 次。
            </p>
          ) : (
            <label className="sc-waiver-check">
              <input
                type="checkbox"
                checked={effectiveWaiverMode === "entitlement"}
                onChange={(event) =>
                  onChange(event.target.checked ? "entitlement" : "none")
                }
              />
              <span>
                使用 1 次新购免扣权益（本节不扣课时，使用后剩余{" "}
                {Math.max(0, entitlement.remaining - 1)} 次）
              </span>
            </label>
          )}
        </>
      ) : (
        <>
          <div className="sc-entitlement-head">
            <ShieldAlert size={16} />
            <strong>
              {strictWithin3hCancel && !canExtraWaive
                ? `${prefixLabel} · 不可取消（无可用免扣权益）`
                : entitlement.granted > 0
                  ? `${prefixLabel} · 免扣课时权益已用完`
                  : `${prefixLabel} · 暂无免扣课时权益`}
            </strong>
          </div>
          <p className="sc-entitlement-desc">
            {strictWithin3hCancel
              ? canExtraWaive
                ? "学员已无新购免扣权益；仅教务组长或管理员可勾选特批免扣后取消（不扣课时）。"
                : "开课前 3 小时内无免扣权益不可取消，学员需正常上课或按课中缺席处理。"
              : canExtraWaive
                ? `默认扣除 ${plannedUnits} 课时`
                : `将扣除 ${plannedUnits} 课时`}
            {!strictWithin3hCancel && (
              <>
                ，当前剩余 0 / {entitlement.granted} 次（
                {formatEntitlementUsage(entitlement)}；{sharedQuotaNote}）。
              </>
            )}
          </p>
          {canExtraWaive ? (
            <label className="sc-waiver-check">
              <input
                type="checkbox"
                checked={effectiveWaiverMode === "leader_override"}
                onChange={(event) =>
                  onChange(event.target.checked ? "leader_override" : "none")
                }
              />
              <span>
                教务组长/管理员特批免扣{strictWithin3hCancel ? "并取消" : "课时"}
                （本节不扣课时，请在原因中写明依据）
              </span>
            </label>
          ) : (
            <p className="sc-entitlement-note">
              如需特批免扣{strictWithin3hCancel ? "取消" : ""}，请联系教务组长或管理员操作。
            </p>
          )}
        </>
      )}
    </div>
  );
}
