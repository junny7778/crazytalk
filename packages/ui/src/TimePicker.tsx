import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Clock } from "lucide-react";
import "./time-picker.css";

const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const allMinutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
const allSeconds = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
const halfHourMinutes = ["00", "30"];

export function TimePicker({
  value,
  onChange,
  label,
  disabled = false,
  english = false,
  halfHourOnly = false,
  allowEndOfDay = false,
  showSeconds = false,
  className = "",
  placeholder,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  disabled?: boolean;
  english?: boolean;
  halfHourOnly?: boolean;
  allowEndOfDay?: boolean;
  showSeconds?: boolean;
  className?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [hour = "", minute = "", second = ""] = value.split(":");
  const minutesForHour = (h: string) =>
    halfHourOnly
      ? allowEndOfDay && h === "23"
        ? ["00", "30", "59"]
        : halfHourMinutes
      : allMinutes;
  const minutes = minutesForHour(hour);
  const safeHour = /^\d{2}$/.test(hour) && Number(hour) < 24 ? hour : "00";
  const safeMinute = /^\d{2}$/.test(minute) && Number(minute) < 60 ? minute : "00";
  const safeSecond = /^\d{2}$/.test(second) && Number(second) < 60 ? second : "00";
  const parts = showSeconds
    ? (["hour", "minute", "second"] as const)
    : (["hour", "minute"] as const);

  return (
    <Popover.Root open={open && !disabled} onOpenChange={setOpen}>
      <Popover.Anchor asChild>
        <div className={`ct-time-picker ${className}`.trim()}>
          <input
            type="text"
            inputMode="numeric"
            placeholder={placeholder ?? (showSeconds ? "HH:mm:ss" : "HH:mm")}
            maxLength={showSeconds ? 8 : 5}
            aria-label={label}
            value={value}
            disabled={disabled}
            readOnly={halfHourOnly}
            tabIndex={halfHourOnly ? -1 : undefined}
            onClick={() => !disabled && setOpen(true)}
            onChange={halfHourOnly ? undefined : (event) => onChange(event.target.value)}
          />
          <Popover.Trigger asChild>
            <button
              type="button"
              disabled={disabled}
              aria-label={`${label} ${english ? "choose time" : "选择时间"}`}
            >
              <Clock size={16} />
            </button>
          </Popover.Trigger>
        </div>
      </Popover.Anchor>
      <Popover.Portal>
        <Popover.Content
          className={`ct-time-popup${showSeconds ? " ct-time-popup-seconds" : ""}`}
          sideOffset={6}
          align={showSeconds ? "end" : "start"}
          collisionPadding={12}
          aria-label={label}
        >
          <div className="ct-time-popup-heading">
            {english ? "Choose time" : "选择时间"}
            <strong>{value || (showSeconds ? "--:--:--" : "--:--")}</strong>
          </div>
          <div
            className={`ct-time-columns${showSeconds ? " ct-time-columns-seconds" : ""}`}
          >
            {parts.map((part) => {
              const options =
                part === "hour" ? hours : part === "minute" ? minutes : allSeconds;
              const currentPart =
                part === "hour" ? hour : part === "minute" ? minute : second;
              const partHeader =
                part === "hour"
                  ? english
                    ? "Hour"
                    : "小时"
                  : part === "minute"
                    ? english
                      ? "Minute"
                      : "分钟"
                    : english
                      ? "Second"
                      : "秒";
              const partUnitLabel =
                part === "hour"
                  ? english
                    ? "hour"
                    : "时"
                  : part === "minute"
                    ? english
                      ? "minute"
                      : "分"
                    : english
                      ? "second"
                      : "秒";
              return (
                <section key={part}>
                  <strong>{partHeader}</strong>
                  <div className="ct-time-options">
                    {options.map((option) => (
                      <button
                        type="button"
                        key={option}
                        aria-label={`${option} ${partUnitLabel}`}
                        aria-pressed={currentPart === option}
                        ref={(node) => {
                          if (node && currentPart === option)
                            node.scrollIntoView?.({ block: "nearest" });
                        }}
                        onClick={() => {
                          const nextMinutes =
                            part === "hour" ? minutesForHour(option) : minutes;
                          if (showSeconds) {
                            if (part === "hour") {
                              onChange(
                                `${option}:${nextMinutes.includes(safeMinute) ? safeMinute : "00"}:${safeSecond}`,
                              );
                            } else if (part === "minute") {
                              onChange(`${safeHour}:${option}:${safeSecond}`);
                            } else {
                              onChange(`${safeHour}:${safeMinute}:${option}`);
                            }
                            return;
                          }
                          onChange(
                            part === "hour"
                              ? `${option}:${nextMinutes.includes(safeMinute) ? safeMinute : "00"}`
                              : `${safeHour}:${option}`,
                          );
                          if (part === "minute") setOpen(false);
                        }}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
          {showSeconds && (
            <div className="ct-time-popup-footer">
              <button type="button" onClick={() => setOpen(false)}>
                {english ? "Done" : "确定"}
              </button>
            </div>
          )}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
