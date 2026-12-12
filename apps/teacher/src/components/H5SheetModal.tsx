import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTeacherPortal } from "../context/TeacherContext";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";

export function H5SheetModal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useTeacherPortal();
  const modalRef = useRef<HTMLElement | null>(null);

  useBodyScrollLock(open, modalRef);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="th5-veil"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={modalRef}
        className="th5-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="th5-modalhead">
          <h2>{title}</h2>
          <button
            type="button"
            className="th5-round"
            aria-label={t("close")}
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </header>
        {children}
      </section>
    </div>
  );
}
