export { TimePicker } from "./TimePicker";
export { Tooltip } from "./Tooltip";
import { Select } from "./Select";
import { DatePicker } from "./DatePicker";
export { LazyLoadBoundary, LoadingFailureScreen, LoadingScreen } from "./LoadingScreen";
export { DatePicker } from "./DatePicker";
export type { DatePickerProps } from "./DatePicker";
export { Select } from "./Select";
export {
  WeeklyAvailabilityEditor,
  availabilityInputError,
} from "./WeeklyAvailabilityEditor";
export type { AvailabilityValue } from "./WeeklyAvailabilityEditor";
import React, {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  X,
  Search,
  Check,
  Info,
  AlertCircle,
  ArrowUpRight,
  Inbox,
  Loader2,
} from "lucide-react";
export { tokens } from "./tokens";
export function Button({
  variant = "secondary",
  size,
  loading,
  children,
  className = "",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger" | "danger-solid";
  size?: "sm" | "xs";
  loading?: boolean;
}) {
  return (
    <button
      type="button"
      className={`btn btn-${variant} ${size ? `btn-${size}` : ""} ${className}`}
      {...props}
      disabled={props.disabled || loading}
    >
      {loading && <Loader2 size={16} className="spin" />}
      {children}
    </button>
  );
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "success" | "warning" | "danger" | "info" | "neutral";
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
export function Panel({
  children,
  className = "",
  title,
  description,
  action,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <section className={`panel ${className}`}>
      {title && (
        <div className="panel-heading">
          <div>
            <h2>{title}</h2>
            {description && <p className="panel-description">{description}</p>}
          </div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      <div className="row gap-12">{action}</div>
    </div>
  );
}
export function defaultAvatarSource(name: string) {
  const identity = name
    .trim()
    .replace(/^T\.\s*/, "")
    .toLowerCase();
  const hash = Array.from(identity).reduce(
    (value, character) => Math.imul(value ^ character.charCodeAt(0), 16777619),
    2166136261,
  );
  return `/avatars/avatar-${((hash >>> 0) % 4) + 1}.webp`;
}
export function Avatar({
  name,
  src,
  size = 36,
}: {
  name: string;
  src?: string | null;
  size?: number;
}) {
  const customSource = src?.trim() || "";
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const fallbackSource = defaultAvatarSource(name);
  const source =
    customSource && failedSrc !== customSource ? customSource : fallbackSource;
  return (
    <span
      className="avatar"
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <img
        src={source}
        alt=""
        width={size}
        height={size}
        loading="lazy"
        decoding="async"
        onError={
          customSource && source === customSource
            ? () => setFailedSrc(customSource)
            : undefined
        }
      />
    </span>
  );
}
export function SearchInput({
  value,
  onChange,
  placeholder = "搜索",
  label,
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
  label?: string;
}) {
  return (
    <label className="search-input">
      <Search size={16} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={label || placeholder}
      />
      {value && (
        <button aria-label="清除搜索" onClick={() => onChange("")}>
          <X size={14} />
        </button>
      )}
    </label>
  );
}
export function Tabs({
  items,
  value,
  onChange,
  variant = "segment",
}: {
  items: { value: string; label: string; count?: number }[];
  value: string;
  onChange: (v: string) => void;
  variant?: "segment" | "underline" | "chips";
}) {
  return (
    <div className={`tabs tabs-${variant}`} role="tablist">
      {items.map((item) => (
        <button
          key={item.value}
          role="tab"
          aria-selected={value === item.value}
          className={value === item.value ? "active" : ""}
          onClick={() => onChange(item.value)}
        >
          {item.label}
          {item.count !== undefined && (
            <span className="tab-count">{item.count}</span>
          )}
        </button>
      ))}
    </div>
  );
}
export function Field({
  label,
  required,
  error,
  hint,
  action,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const fieldId = React.useId();
  function annotate(nodes: ReactNode): ReactNode {
    return React.Children.map(nodes, (node) => {
      if (!React.isValidElement<Record<string, unknown>>(node)) return node;
      if (
        node.type === "input" &&
        ["checkbox", "radio"].includes(String(node.props.type))
      )
        return node;
      if (
        node.type === Select ||
        node.type === DatePicker ||
        (typeof node.type === "string" &&
          ["input", "textarea"].includes(node.type))
      )
        return React.cloneElement(node, {
          "aria-label": node.props["aria-label"] || label,
          id: node.props.id || fieldId,
          "aria-invalid": !!error,
        });
      if (typeof node.type === "string" && node.props.children)
        return React.cloneElement(node, {
          children: annotate(node.props.children as ReactNode),
        });
      return node;
    });
  }
  const fieldLabel = (
    <label htmlFor={fieldId}>
      {label}
      {required && <b className="danger"> *</b>}
    </label>
  );
  return (
    <div className={`field ${error ? "field-error" : ""}`}>
      {action ? (
        <div className="field-header">
          {fieldLabel}
          {action}
        </div>
      ) : (
        fieldLabel
      )}
      {annotate(children)}
      {error ? (
        <small className="danger" role="alert">
          {error}
        </small>
      ) : (
        hint && <small>{hint}</small>
      )}
    </div>
  );
}
export function EmptyState({
  title = "暂时没有内容",
  description,
  action,
}: {
  title?: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <Inbox size={32} />
      <strong>{title}</strong>
      {description && <p>{description}</p>}
      {action}
    </div>
  );
}
export function StatCard({
  title,
  label,
  value,
  note,
  trend,
  icon,
  onClick,
  children,
  variant = "standard",
}: {
  title?: string;
  variant?: "standard" | "dashboard" | "dashboard-featured";
  label: string;
  value: ReactNode;
  note?: ReactNode;
  trend?: string;
  icon?: ReactNode;
  onClick?: () => void;
  children?: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      className={`stat-card ${variant !== "standard" ? "dashboard-stat" : ""} ${variant === "dashboard-featured" ? "dashboard-stat-featured" : ""}`}
      onClick={onClick}
      disabled={!onClick}
    >
      <div className="row between">
        <span>{label}</span>
        {icon ? (
          <span className="stat-icon" aria-hidden="true">
            {icon}
          </span>
        ) : (
          onClick && (
            <span className="stat-arrow">
              <ArrowUpRight size={variant === "standard" ? 15 : 19} />
            </span>
          )
        )}
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-note">
        {trend && <span className="success">{trend} </span>}
        {note}
      </div>
      {children}
    </button>
  );
}
const activeOverlays: { id: string; layer: number }[] = [];

function acquireOverlayLayer(id: string): number {
  const existing = activeOverlays.find((entry) => entry.id === id);
  if (existing) return existing.layer;
  const maxLayer = activeOverlays.reduce(
    (max, entry) => Math.max(max, entry.layer),
    -1,
  );
  const nextLayer = maxLayer + 1;
  activeOverlays.push({ id, layer: nextLayer });
  return nextLayer;
}

function releaseOverlayLayer(id: string) {
  const index = activeOverlays.findIndex((entry) => entry.id === id);
  if (index >= 0) activeOverlays.splice(index, 1);
}

function Overlay({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 560,
  drawer = false,
  closeLabel = "关闭",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
  drawer?: boolean;
  closeLabel?: string;
}) {
  const overlayId = React.useId();
  const [layer, setLayer] = useState(0);

  React.useLayoutEffect(() => {
    if (!open) {
      releaseOverlayLayer(overlayId);
      setLayer(0);
      return;
    }
    setLayer(acquireOverlayLayer(overlayId));
    return () => {
      releaseOverlayLayer(overlayId);
    };
  }, [open, overlayId]);

  const overlayZIndex = 100 + layer * 2;
  const contentZIndex = 101 + layer * 2;

  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          className={`overlay ${drawer ? "drawer-overlay" : ""}`}
          style={{ zIndex: overlayZIndex }}
        />
        <Dialog.Content
          className={drawer ? "drawer" : "modal"}
          style={
            {
              "--overlay-width": `${width}px`,
              zIndex: contentZIndex,
            } as React.CSSProperties
          }
          aria-describedby={description ? "overlay-description" : undefined}
        >
          <header className="overlay-header">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              {description && (
                <Dialog.Description id="overlay-description">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close asChild>
              <button className="icon-button" aria-label={closeLabel}>
                <X size={20} />
              </button>
            </Dialog.Close>
          </header>
          <div className="overlay-body">{children}</div>
          {footer && <footer className="overlay-footer">{footer}</footer>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Modal(props: React.ComponentProps<typeof Overlay>) {
  return <Overlay {...props} />;
}
export function Drawer(props: React.ComponentProps<typeof Overlay>) {
  return <Overlay {...props} drawer />;
}
type Toast = {
  id: number;
  message: string;
  tone: "success" | "error" | "info" | "hint";
  undo?: () => void | Promise<void>;
  undoing?: boolean;
  leaving?: boolean;
};
const MOBILE_TOAST_EXIT_MS = 220;
const ToastContext = createContext<
  (
    message: string,
    options?: { tone?: Toast["tone"]; undo?: () => void | Promise<void> },
  ) => void
>(() => {});
export function ToastProvider({
  children,
  variant = "desktop",
}: {
  children: ReactNode;
  variant?: "desktop" | "mobile";
}) {
  const [items, setItems] = useState<Toast[]>([]);
  const timersRef = useRef<Map<number, ReturnType<typeof setTimeout>[]>>(new Map());
  const isMobile = variant === "mobile";

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const group of timers.values()) {
        for (const timer of group) clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  function clearToastTimers(id: number) {
    const group = timersRef.current.get(id);
    if (group) {
      for (const timer of group) clearTimeout(timer);
      timersRef.current.delete(id);
    }
  }

  function dismiss(id: number) {
    clearToastTimers(id);
    setItems((s) => s.filter((t) => t.id !== id));
  }

  function show(
    message: string,
    options?: { tone?: Toast["tone"]; undo?: () => void | Promise<void> },
  ) {
    const id = Date.now() + Math.random();
    const tone: Toast["tone"] = options?.tone || "success";
    if (isMobile) {
      for (const group of timersRef.current.values()) {
        for (const timer of group) clearTimeout(timer);
      }
      timersRef.current.clear();
      setItems([{ id, message, tone, undo: options?.undo, leaving: false }]);
    } else {
      setItems((s) => [
        ...(tone === "hint" ? s.filter((item) => item.tone !== "hint") : s),
        { id, message, tone, undo: options?.undo },
      ]);
    }
    const duration = isMobile
      ? options?.undo
        ? 8000
        : tone === "error"
          ? 2800
          : 2200
      : tone === "hint"
        ? 3200
        : options?.undo
          ? 10000
          : 4200;
    const group: ReturnType<typeof setTimeout>[] = [];
    if (isMobile) {
      const fadeDelay = Math.max(0, duration - MOBILE_TOAST_EXIT_MS);
      group.push(
        setTimeout(() => {
          setItems((s) =>
            s.map((t) => (t.id === id ? { ...t, leaving: true } : t)),
          );
        }, fadeDelay),
      );
    }
    group.push(
      setTimeout(() => {
        timersRef.current.delete(id);
        setItems((s) => s.filter((t) => t.id !== id));
      }, duration),
    );
    timersRef.current.set(id, group);
  }

  const iconSize = isMobile ? 16 : 22;

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        className={`toast-stack${isMobile ? " toast-stack-mobile" : ""}`}
        aria-live="polite"
      >
        {items.map((item) => (
          <div
            className={`toast${isMobile ? " toast-mobile" : ""} toast-${item.tone}${isMobile && item.undo ? " toast-mobile-interactive" : ""}${isMobile && item.leaving ? " toast-mobile-out" : ""}`}
            key={item.id}
          >
            {item.tone === "error" ? (
              <AlertCircle size={iconSize} />
            ) : isMobile && item.tone === "info" ? (
              <Info size={iconSize} />
            ) : item.tone !== "hint" ? (
              <Check size={iconSize} />
            ) : null}
            <span>{item.message}</span>
            {item.undo && (
              <button
                disabled={item.undoing}
                onClick={async () => {
                  setItems((s) =>
                    s.map((t) =>
                      t.id === item.id ? { ...t, undoing: true } : t,
                    ),
                  );
                  try {
                    await item.undo?.();
                    dismiss(item.id);
                  } catch (error) {
                    setItems((s) =>
                      s.map((t) =>
                        t.id === item.id ? { ...t, undoing: false } : t,
                      ),
                    );
                    show(
                      error instanceof Error
                        ? error.message
                        : "撤销失败，请重试",
                      { tone: "error" },
                    );
                  }
                }}
              >
                撤销
              </button>
            )}
            {!isMobile && item.tone !== "hint" && (
              <button
                aria-label="关闭提示"
                onClick={() => dismiss(item.id)}
              >
                <X size={16} />
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}
export const useToast = () => useContext(ToastContext);

export { DataExplanation } from "./DataExplanation";
