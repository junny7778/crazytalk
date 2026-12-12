export const MAX_SCREENSHOT_COUNT = 3;
export const MAX_SCREENSHOT_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_SCREENSHOT_TOTAL_DATAURL_CHARS = 1_000_000;

const ALLOWED_IMAGE_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

const MIME_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

/**
 * Compresses an uploaded or pasted image into a normalized JPEG data URL.
 */
export async function compressedScreenshot(file: File): Promise<string> {
  if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
    throw new Error("请选择 JPG、PNG 或 WebP 图片");
  }
  if (file.size > MAX_SCREENSHOT_FILE_BYTES) {
    throw new Error("单张图片不能超过 8 MB");
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法读取图片，请重新选择");
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.8);
  } finally {
    bitmap.close();
  }
}

/**
 * Resolves a human-readable unique filename for pasted or uploaded screenshots.
 */
export function resolveScreenshotName(
  file: File,
  existingNames: Set<string>,
  fromPaste: boolean,
): string {
  const rawName = file.name?.trim() || "";
  const isGenericPasteName =
    fromPaste && (!rawName || /^(image|blob)(\.[a-z0-9]+)?$/i.test(rawName));

  const ext = MIME_EXTENSIONS[file.type] || "png";
  const baseCandidate = isGenericPasteName
    ? `粘贴截图.${ext}`
    : rawName || `截图.${ext}`;

  if (!existingNames.has(baseCandidate)) {
    existingNames.add(baseCandidate);
    return baseCandidate;
  }

  const dot = baseCandidate.lastIndexOf(".");
  const stem = dot > 0 ? baseCandidate.slice(0, dot) : baseCandidate;
  const suffix = dot > 0 ? baseCandidate.slice(dot) : "";
  let index = 2;
  while (existingNames.has(`${stem}-${index}${suffix}`)) {
    index += 1;
  }
  const uniqueName = `${stem}-${index}${suffix}`;
  existingNames.add(uniqueName);
  return uniqueName;
}
