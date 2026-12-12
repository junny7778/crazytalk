import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import type { FeedbackScreenshot } from "@crazytalk/shared";
import { Modal } from "@crazytalk/ui";
import { ImagePlus, X } from "lucide-react";
import {
  compressedScreenshot,
  MAX_SCREENSHOT_COUNT,
  MAX_SCREENSHOT_TOTAL_DATAURL_CHARS,
  resolveScreenshotName,
} from "../lib/screenshot";
import "./screenshot-uploader.css";

const handledPasteEvents = new WeakSet<Event>();

function extractClipboardImages(clipboardData: DataTransfer | null | undefined): {
  imageFiles: File[];
  hasOtherFiles: boolean;
} {
  if (!clipboardData) return { imageFiles: [], hasOtherFiles: false };
  const imageFiles: File[] = [];
  let hasOtherFiles = false;

  const items = Array.from(clipboardData.items || []);
  for (const item of items) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    if (!file) continue;
    if (file.type.startsWith("image/") || item.type.startsWith("image/")) {
      imageFiles.push(file);
    } else {
      hasOtherFiles = true;
    }
  }

  if (!imageFiles.length) {
    for (const file of Array.from(clipboardData.files || [])) {
      if (file.type.startsWith("image/")) {
        imageFiles.push(file);
      } else {
        hasOtherFiles = true;
      }
    }
  }

  return { imageFiles, hasOtherFiles };
}

export default function ScreenshotUploader({
  value,
  onChange,
  onError,
  maxCount = MAX_SCREENSHOT_COUNT,
  inputLabel = "反馈截图",
  disabled = false,
  uploading: controlledUploading,
  onUploadingChange,
  pasteActive = true,
}: {
  value: FeedbackScreenshot[];
  onChange: (next: FeedbackScreenshot[]) => void;
  onError: (message: string) => void;
  maxCount?: number;
  inputLabel?: string;
  disabled?: boolean;
  uploading?: boolean;
  onUploadingChange?: (loading: boolean) => void;
  pasteActive?: boolean;
}) {
  const [internalUploading, setInternalUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const dragDepthRef = useRef(0);
  const uploading = controlledUploading ?? internalUploading;

  const valueRef = useRef(value);
  valueRef.current = value;
  const uploadingRef = useRef(uploading);
  uploadingRef.current = uploading;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const onUploadingChangeRef = useRef(onUploadingChange);
  onUploadingChangeRef.current = onUploadingChange;

  function setLoading(next: boolean) {
    uploadingRef.current = next;
    setInternalUploading(next);
    onUploadingChangeRef.current?.(next);
  }

  async function addFiles(files: File[], fromPaste: boolean) {
    if (!files.length || disabledRef.current || uploadingRef.current) return;
    onErrorRef.current("");
    const current = valueRef.current;
    if (files.length + current.length > maxCount) {
      onErrorRef.current(`最多添加 ${maxCount} 张截图`);
      return;
    }
    setLoading(true);
    try {
      const existingNames = new Set(current.map((item) => item.name));
      const added = await Promise.all(
        files.map(async (file) => ({
          id: crypto.randomUUID(),
          name: resolveScreenshotName(file, existingNames, fromPaste),
          dataUrl: await compressedScreenshot(file),
        })),
      );
      const screenshots = [...current, ...added];
      if (
        screenshots.reduce((sum, item) => sum + item.dataUrl.length, 0) >
        MAX_SCREENSHOT_TOTAL_DATAURL_CHARS
      ) {
        throw new Error("图片内容较大，请减少截图数量或使用较小的图片");
      }
      onChangeRef.current(screenshots);
    } catch (error) {
      onErrorRef.current(
        error instanceof Error ? error.message : "读取图片失败，请重新选择",
      );
    } finally {
      setLoading(false);
    }
  }

  const addFilesRef = useRef(addFiles);
  addFilesRef.current = addFiles;

  function handlePaste(
    nativeEvent: Event,
    clipboardData: DataTransfer | null | undefined,
    insideUploader: boolean,
  ) {
    if (handledPasteEvents.has(nativeEvent)) return;
    if (disabledRef.current) return;
    const { imageFiles, hasOtherFiles } = extractClipboardImages(clipboardData);
    if (imageFiles.length > 0) {
      handledPasteEvents.add(nativeEvent);
      nativeEvent.preventDefault();
      void addFilesRef.current(imageFiles, true);
      return;
    }
    if (insideUploader && hasOtherFiles) {
      handledPasteEvents.add(nativeEvent);
      nativeEvent.preventDefault();
      onErrorRef.current("请选择 JPG、PNG 或 WebP 图片");
    }
  }

  useEffect(() => {
    if (!pasteActive || disabled || preview) return;
    function onDocumentPaste(event: globalThis.ClipboardEvent) {
      const target = event.target;
      const insideUploader = Boolean(
        target instanceof Node && containerRef.current?.contains(target),
      );
      handlePaste(event, event.clipboardData, insideUploader);
    }
    document.addEventListener("paste", onDocumentPaste);
    return () => {
      document.removeEventListener("paste", onDocumentPaste);
    };
  }, [pasteActive, disabled, preview]);

  function onContainerPaste(event: ClipboardEvent<HTMLDivElement>) {
    if (!pasteActive || disabled || preview) return;
    handlePaste(event.nativeEvent, event.clipboardData, true);
  }

  function hasFilePayload(dataTransfer: DataTransfer | null | undefined) {
    if (!dataTransfer) return false;
    const types = Array.from(dataTransfer.types || []);
    return types.includes("Files") || (dataTransfer.files?.length ?? 0) > 0;
  }

  function onDragEnter(event: DragEvent<HTMLDivElement>) {
    if (disabled || !hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent<HTMLDivElement>) {
    if (disabled || !hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    if (!dragging) setDragging(true);
  }

  function onDragLeave(event: DragEvent<HTMLDivElement>) {
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    if (!hasFilePayload(event.dataTransfer)) return;
    event.preventDefault();
    dragDepthRef.current = 0;
    setDragging(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer?.files || []);
    void addFiles(files, false);
  }

  const fileInputDisabled = disabled || uploading || value.length >= maxCount;

  return (
    <>
      <div
        ref={containerRef}
        className={`screenshot-uploader${dragging ? " is-dragging" : ""}${disabled ? " is-disabled" : ""}`}
        onPaste={onContainerPaste}
        onDragEnter={onDragEnter}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        {value.length === 0 ? (
          <label className="screenshot-dropzone">
            <span className="screenshot-dropzone-main">
              <ImagePlus size={18} aria-hidden="true" />
              <span className="screenshot-dropzone-text">
                {uploading
                  ? "正在读取…"
                  : dragging
                    ? "松开鼠标上传截图"
                    : "最多 3 张，支持粘贴或拖拽/点击上传，JPG/PNG/WebP，单张 ≤ 8 MB"}
              </span>
            </span>
            <input
              aria-label={inputLabel}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              disabled={fileInputDisabled}
              onChange={(event) => {
                const files = Array.from(event.target.files || []);
                event.target.value = "";
                void addFiles(files, false);
              }}
            />
          </label>
        ) : (
          <>
            <div className="screenshot-grid">
              {value.map((shot) => (
                <div key={shot.id} className="screenshot-card">
                  <button
                    type="button"
                    className="screenshot-thumb-btn"
                    onClick={() => setPreview(shot.dataUrl)}
                    aria-label={`预览 ${shot.name}`}
                  >
                    <img src={shot.dataUrl} alt={shot.name} />
                  </button>
                  <button
                    type="button"
                    className="screenshot-remove-btn"
                    aria-label={`删除截图 ${shot.name}`}
                    disabled={disabled || uploading}
                    onClick={() => {
                      onError("");
                      onChange(value.filter((item) => item.id !== shot.id));
                    }}
                  >
                    <X size={13} />
                  </button>
                  <small>{shot.name}</small>
                </div>
              ))}
              {value.length < maxCount && (
                <label className="screenshot-upload-tile">
                  <ImagePlus size={20} aria-hidden="true" />
                  <span>{uploading ? "正在读取…" : dragging ? "松开上传" : "添加截图"}</span>
                  <small>粘贴 / 拖拽 / 点击</small>
                  <input
                    aria-label={inputLabel}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    disabled={fileInputDisabled}
                    onChange={(event) => {
                      const files = Array.from(event.target.files || []);
                      event.target.value = "";
                      void addFiles(files, false);
                    }}
                  />
                </label>
              )}
            </div>
            {value.length >= maxCount && (
              <span className="screenshot-limit-note">
                已上传 {value.length}/{maxCount} 张，删除后可继续粘贴或上传
              </span>
            )}
          </>
        )}
      </div>
      <Modal
        open={!!preview}
        onClose={() => setPreview(null)}
        title="截图预览"
        width={850}
      >
        {preview && (
          <img
            className="screenshot-preview-image"
            src={preview}
            alt="反馈截图预览"
          />
        )}
      </Modal>
    </>
  );
}
