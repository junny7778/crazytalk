import { Modal } from "@crazytalk/ui";

export function ImageLightbox({
  src,
  alt = "教材进度图片",
  caption,
  onClose,
}: {
  src: string | null;
  alt?: string;
  caption?: string;
  onClose: () => void;
}) {
  if (!src) return null;
  return (
    <Modal open onClose={onClose} title={alt} width={720}>
      <div className="stack">
        <img
          src={src}
          alt={alt}
          style={{
            width: "100%",
            maxHeight: "70vh",
            objectFit: "contain",
            borderRadius: 12,
            border: "1px solid var(--ct-gray-200)",
          }}
        />
        {caption ? <small className="muted">{caption}</small> : null}
      </div>
    </Modal>
  );
}
