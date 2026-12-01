import { businessHeaders, businessMode } from "@crazytalk/shared/react";

const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.82;
const MAX_BYTES = 5 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("无法读取图片文件"));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("图片解析失败"));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error("图片压缩失败"));
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  });
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("图片编码失败"));
    reader.readAsDataURL(blob);
  });
}

export async function compressLessonImage(file: File): Promise<{ blob: Blob; dataUrl: string }> {
  const sourceUrl = await readFileAsDataUrl(file);
  if (typeof document === "undefined") {
    return { blob: file, dataUrl: sourceUrl };
  }
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return { blob: file, dataUrl: sourceUrl };
  }
  try {
    const img = await loadImage(sourceUrl);
    const scale = Math.min(1, MAX_DIMENSION / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));
    canvas.width = width;
    canvas.height = height;
    ctx.drawImage(img, 0, 0, width, height);
    const blob = await canvasToBlob(canvas);
    const dataUrl = await blobToDataUrl(blob);
    return { blob, dataUrl };
  } catch {
    return { blob: file, dataUrl: sourceUrl };
  }
}

export async function uploadLessonProgressPhoto(file: File): Promise<string> {
  const { blob, dataUrl } = await compressLessonImage(file);
  if (blob.size > MAX_BYTES) {
    throw new Error("图片压缩后仍超过 5 MB，请换一张图片重试");
  }
  if (!businessMode()) {
    return dataUrl;
  }
  const response = await fetch("/api/files/raw", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      ...businessHeaders(),
      "Content-Type": "image/jpeg",
    },
    body: blob,
  });
  if (!response.ok) {
    throw new Error("上传失败，请检查网络后重试");
  }
  const payload = (await response.json()) as { url?: string };
  if (!payload.url) throw new Error("服务端未返回图片地址");
  return payload.url;
}
