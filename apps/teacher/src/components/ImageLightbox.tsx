import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X, ZoomIn, ZoomOut } from "lucide-react";
import { useTeacherPortal } from "../context/TeacherContext";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";

export function ImageLightbox({
  images,
  initialIndex = 0,
  src,
  alt,
  onClose,
}: {
  images?: string[];
  initialIndex?: number;
  src?: string | null;
  alt?: string;
  onClose: () => void;
}) {
  const { t } = useTeacherPortal();
  const list = src === null ? [] : images?.length ? images : src ? [src] : [];
  const [index, setIndex] = useState(initialIndex);
  const [zoom, setZoom] = useState(false);
  const viewRef = useRef<HTMLDivElement | null>(null);

  useBodyScrollLock(list.length > 0, viewRef);

  useEffect(() => {
    setIndex(Math.min(Math.max(0, initialIndex), Math.max(0, list.length - 1)));
    setZoom(false);
  }, [initialIndex, src, list.length]);

  useEffect(() => {
    if (!list.length) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (list.length > 1 && event.key === "ArrowLeft") {
        setZoom(false);
        setIndex((i) => (i - 1 + list.length) % list.length);
      }
      if (list.length > 1 && event.key === "ArrowRight") {
        setZoom(false);
        setIndex((i) => (i + 1) % list.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list.length, onClose]);

  if (!list.length) return null;

  const activeSrc = list[index] ?? list[0];
  const label = alt || t("textbookProgressPhoto");

  return (
    <section
      className="th5-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={label}
    >
      <header>
        <b>
          {label} · {index + 1} / {list.length}
        </b>
        <button
          type="button"
          className="th5-iconbtn"
          aria-label={t("close")}
          onClick={onClose}
        >
          <X size={19} />
        </button>
      </header>
      <div ref={viewRef} className={`th5-view ${zoom ? "zoom" : ""}`}>
        <img src={activeSrc} alt={label} />
      </div>
      <footer>
        {list.length > 1 ? (
          <button
            type="button"
            className="th5-iconbtn"
            aria-label={t("previous")}
            onClick={() => {
              setZoom(false);
              setIndex((i) => (i - 1 + list.length) % list.length);
            }}
          >
            <ChevronLeft size={20} />
          </button>
        ) : null}
        <button
          type="button"
          className="th5-iconbtn"
          aria-label={t("tapToZoom")}
          onClick={() => setZoom((z) => !z)}
        >
          {zoom ? <ZoomOut size={20} /> : <ZoomIn size={20} />}
        </button>
        {list.length > 1 ? (
          <button
            type="button"
            className="th5-iconbtn"
            aria-label={t("nextPeriod")}
            onClick={() => {
              setZoom(false);
              setIndex((i) => (i + 1) % list.length);
            }}
          >
            <ChevronRight size={20} />
          </button>
        ) : null}
      </footer>
    </section>
  );
}
