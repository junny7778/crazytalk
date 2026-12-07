import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button, Modal } from "@crazytalk/ui";

export type LightboxItem = {
  src: string;
  caption?: string;
};

export function ImageLightbox({
  items,
  initialIndex = 0,
  src,
  alt = "教材进度图片",
  caption,
  onClose,
}: {
  items?: LightboxItem[];
  initialIndex?: number;
  src: string | null;
  alt?: string;
  caption?: string;
  onClose: () => void;
}) {
  const list = items?.length ? items : src ? [{ src, caption }] : [];
  const [index, setIndex] = useState(initialIndex);

  useEffect(() => {
    if (!list.length) return;
    setIndex(Math.min(Math.max(0, initialIndex), list.length - 1));
  }, [initialIndex, src, list.length]);

  useEffect(() => {
    if (list.length <= 1) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") {
        setIndex((current) => (current - 1 + list.length) % list.length);
      } else if (event.key === "ArrowRight") {
        setIndex((current) => (current + 1) % list.length);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [list.length]);

  if (!list.length) return null;
  const active = list[index] ?? list[0];

  return (
    <Modal
      open
      onClose={onClose}
      title={alt}
      width={720}
      footer={
        list.length > 1 ? (
          <>
            <Button
              size="sm"
              variant="secondary"
              aria-label="上一张"
              onClick={() =>
                setIndex((current) => (current - 1 + list.length) % list.length)
              }
            >
              <ChevronLeft size={15} />
              上一张
            </Button>
            <span className="muted">
              {index + 1} / {list.length}
            </span>
            <Button
              size="sm"
              variant="secondary"
              aria-label="下一张"
              onClick={() => setIndex((current) => (current + 1) % list.length)}
            >
              下一张
              <ChevronRight size={15} />
            </Button>
          </>
        ) : undefined
      }
    >
      <div className="stack">
        <img
          src={active.src}
          alt={alt}
          style={{
            width: "100%",
            maxHeight: "70vh",
            objectFit: "contain",
            borderRadius: 12,
            border: "1px solid var(--ct-gray-200)",
          }}
        />
        {active.caption ? <small className="muted">{active.caption}</small> : null}
      </div>
    </Modal>
  );
}
