import { useEffect, useRef, useState } from "react";
import {
  CirclePlay,
  ExternalLink,
  FileText,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react";
import type { TrainingMaterial } from "@crazytalk/shared";
import { useTeacherPortal } from "../context/TeacherContext";
import { useBodyScrollLock } from "../hooks/useBodyScrollLock";

interface FullscreenVideoElement extends HTMLVideoElement {
  webkitEnterFullscreen?: () => void;
}

export function TrainingMaterialViewer({
  material,
  courseSummary,
  onClose,
}: {
  material: TrainingMaterial | null;
  courseSummary?: string;
  onClose: () => void;
}) {
  const { t } = useTeacherPortal();
  const containerRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const [isFullscreen, setIsFullscreen] = useState(false);
  const [videoError, setVideoError] = useState(false);

  useBodyScrollLock(Boolean(material), bodyRef);

  useEffect(() => {
    setVideoError(false);
    setIsFullscreen(false);
  }, [material?.id, material?.url]);

  useEffect(() => {
    if (!material) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !document.fullscreenElement) {
        onClose();
      }
    };
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onFullscreenChange);
    };
  }, [material, onClose]);

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    const onBegin = () => setIsFullscreen(true);
    const onEnd = () => setIsFullscreen(false);
    videoEl.addEventListener("webkitbeginfullscreen", onBegin);
    videoEl.addEventListener("webkitendfullscreen", onEnd);
    return () => {
      videoEl.removeEventListener("webkitbeginfullscreen", onBegin);
      videoEl.removeEventListener("webkitendfullscreen", onEnd);
    };
  }, [material?.id]);

  if (!material) return null;

  const isRealUrl =
    material.url.startsWith("/api/files/") ||
    /^https?:\/\//.test(material.url) ||
    material.url.startsWith("blob:");

  async function toggleNativeFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
      return;
    }
    if (material?.kind === "video" && videoRef.current) {
      const videoEl = videoRef.current as FullscreenVideoElement;
      if (typeof videoEl.requestFullscreen === "function") {
        try {
          await videoEl.requestFullscreen();
          return;
        } catch {
          // Fall back to iOS native fullscreen or container fullscreen below
        }
      }
      if (typeof videoEl.webkitEnterFullscreen === "function") {
        try {
          videoEl.webkitEnterFullscreen();
          return;
        } catch {
          // Ignore webkit fullscreen rejection in unsupported contexts
        }
      }
    }
    if (typeof containerRef.current?.requestFullscreen === "function") {
      await containerRef.current.requestFullscreen().catch(() => {});
    }
  }

  return (
    <section
      ref={containerRef}
      className="th5-material-viewer"
      role="dialog"
      aria-modal="true"
      aria-label={material.title}
    >
      <header className="th5-material-head">
        <div className="th5-material-title">
          <span className="th5-material-kind">
            {material.kind.toUpperCase()}
          </span>
          <b>{material.title}</b>
        </div>
        <div className="th5-material-actions">
          <button
            type="button"
            className="th5-iconbtn"
            aria-label={
              isFullscreen ? t("exitFullscreen") : t("enterFullscreen")
            }
            onClick={() => {
              void toggleNativeFullscreen();
            }}
          >
            {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
          </button>
          {isRealUrl ? (
            <a
              href={material.url}
              target="_blank"
              rel="noopener noreferrer"
              className="th5-iconbtn"
              aria-label={t("openInNewTab")}
            >
              <ExternalLink size={18} />
            </a>
          ) : null}
          <button
            type="button"
            className="th5-iconbtn"
            aria-label={t("close")}
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </div>
      </header>

      <div ref={bodyRef} className="th5-material-body">
        {isRealUrl && material.kind === "video" ? (
          videoError ? (
            <div className="th5-material-fallback">
              <CirclePlay size={32} />
              <p>{t("videoPlaybackError")}</p>
              <a
                href={material.url}
                target="_blank"
                rel="noopener noreferrer"
                className="th5-material-extbtn"
              >
                <ExternalLink size={15} />
                <span>{t("openInNewTab")}</span>
              </a>
            </div>
          ) : (
            <video
              ref={videoRef}
              className="th5-material-video"
              src={material.url}
              controls
              playsInline
              preload="metadata"
              onError={() => setVideoError(true)}
            />
          )
        ) : isRealUrl && material.kind === "pdf" ? (
          <iframe
            className="th5-material-pdf"
            src={material.url}
            title={material.title}
          />
        ) : (
          <div className="th5-material-fallback">
            {material.kind === "video" ? (
              <CirclePlay size={34} />
            ) : (
              <FileText size={34} />
            )}
            <strong>{material.title}</strong>
            {courseSummary ? <p>{courseSummary}</p> : null}
            <small>
              {material.kind.toUpperCase()}
              {material.sizeText ? ` · ${material.sizeText}` : ""}
            </small>
            {isRealUrl ? (
              <a
                href={material.url}
                target="_blank"
                rel="noopener noreferrer"
                className="th5-material-extbtn"
              >
                <ExternalLink size={15} />
                <span>{t("openInNewTab")}</span>
              </a>
            ) : (
              <p>{t("demoMaterialPreviewHint")}</p>
            )}
          </div>
        )}
      </div>

      {isRealUrl && material.kind === "pdf" ? (
        <footer className="th5-material-foot">
          <span>{t("pdfViewerFallbackHint")}</span>
          <a
            href={material.url}
            target="_blank"
            rel="noopener noreferrer"
            className="th5-material-extbtn"
          >
            <ExternalLink size={14} />
            <span>{t("openInNewTab")}</span>
          </a>
        </footer>
      ) : null}
    </section>
  );
}
