export const MAX_TRAINING_PDF_BYTES = 30 * 1024 * 1024;
export const MAX_TRAINING_VIDEO_BYTES = 500 * 1024 * 1024;
export const TRAINING_FILE_ACCEPT =
  ".pdf,.mp4,.webm,application/pdf,video/mp4,video/webm";

export type TrainingAllowedMime =
  | "application/pdf"
  | "video/mp4"
  | "video/webm";

export type TrainingValidationResult =
  | { ok: true; kind: "pdf" | "video"; mime: TrainingAllowedMime }
  | { ok: false; error: string };

const EXT_TO_MIME: Record<string, TrainingAllowedMime> = {
  pdf: "application/pdf",
  mp4: "video/mp4",
  webm: "video/webm",
};

const ALLOWED_MIMES = new Set<string>(Object.values(EXT_TO_MIME));

function fileExtension(name: string): string {
  const parts = name.trim().toLowerCase().split(".");
  return parts.length > 1 ? parts[parts.length - 1] ?? "" : "";
}

export function formatTrainingFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "1 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Validate training material format (PDF / MP4 / WebM) and size limits before upload. */
export function validateTrainingFile(file: File): TrainingValidationResult {
  const ext = fileExtension(file.name);
  const rawMime = (file.type || "").split(";")[0].trim().toLowerCase();
  const extMime = EXT_TO_MIME[ext];

  if (!extMime && !ALLOWED_MIMES.has(rawMime)) {
    return { ok: false, error: "仅支持上传 PDF 文档或 MP4、WebM 格式视频" };
  }

  // Reject extension/MIME mismatch (e.g., .mov labeled or .png renamed to .pdf with image MIME)
  if (ext && !extMime) {
    return { ok: false, error: "仅支持上传 PDF 文档或 MP4、WebM 格式视频" };
  }
  if (rawMime && !ALLOWED_MIMES.has(rawMime)) {
    return { ok: false, error: "仅支持上传 PDF 文档或 MP4、WebM 格式视频" };
  }
  if (extMime && rawMime && extMime !== rawMime) {
    return { ok: false, error: "文件扩展名与文件类型不匹配，请检查后重新选择" };
  }

  const resolvedMime = (rawMime || extMime) as TrainingAllowedMime;
  if (resolvedMime === "application/pdf") {
    if (file.size > MAX_TRAINING_PDF_BYTES) {
      return { ok: false, error: "PDF 文件大小不能超过 30 MB" };
    }
    return { ok: true, kind: "pdf", mime: "application/pdf" };
  }

  if (file.size > MAX_TRAINING_VIDEO_BYTES) {
    return { ok: false, error: "视频大小不能超过 500 MB" };
  }
  return { ok: true, kind: "video", mime: resolvedMime };
}
