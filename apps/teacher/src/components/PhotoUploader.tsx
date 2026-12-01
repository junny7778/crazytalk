import { useRef, useState } from "react";
import { Camera, Expand, Trash2, Upload } from "lucide-react";
import { useToast } from "@crazytalk/ui";
import { useTeacherPortal } from "../context/TeacherContext";
import { uploadLessonProgressPhoto } from "../services/upload";
import { ImageLightbox } from "./ImageLightbox";

export function PhotoUploader({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (nextUrl: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTeacherPortal();
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);

  async function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setUploading(true);
    try {
      const url = await uploadLessonProgressPhoto(file);
      onChange(url);
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : t("uploadPhotoFailed"));
    } finally {
      setUploading(false);
    }
  }

  return (
    <div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        aria-label={t("uploadPhotoLabel")}
        style={{ display: "none" }}
        disabled={disabled || uploading}
        onChange={handleFileChange}
      />

      {value ? (
        <>
          <button
            type="button"
            className="th5-photo"
            onClick={() => setZoomOpen(true)}
          >
            <img src={value} alt={t("textbookProgressPhoto")} />
            <span className="th5-enlarge" aria-hidden="true">
              <Expand size={16} />
            </span>
          </button>
          <div className="th5-thumbtools">
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => inputRef.current?.click()}
            >
              <Upload size={14} />
              <span>
                {uploading ? t("uploadingPhoto") : t("replacePhotoShort")}
              </span>
            </button>
            <button
              type="button"
              disabled={disabled || uploading}
              onClick={() => onChange("")}
            >
              <Trash2 size={14} />
              <span>{t("removePhotoShort")}</span>
            </button>
          </div>
        </>
      ) : (
        <button
          type="button"
          className="th5-upload"
          disabled={disabled || uploading}
          onClick={() => inputRef.current?.click()}
        >
          <Camera size={26} />
          <b>{uploading ? t("uploadingPhoto") : t("uploadPhotoTap")}</b>
          <small>{t("uploadPhotoHint")}</small>
        </button>
      )}

      <ImageLightbox
        src={zoomOpen ? value : null}
        alt={t("textbookProgressPhoto")}
        onClose={() => setZoomOpen(false)}
      />
    </div>
  );
}
