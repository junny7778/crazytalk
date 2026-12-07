// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { compressLessonImage } from "./upload";

describe("compressLessonImage", () => {
  const originalImage = globalThis.Image;

  beforeEach(() => {
    vi.spyOn(FileReader.prototype, "readAsDataURL").mockImplementation(function (
      this: FileReader,
      blob: Blob,
    ) {
      const value =
        blob.type === "image/webp"
          ? "data:image/webp;base64,d2VicA=="
          : blob.type === "image/jpeg"
            ? "data:image/jpeg;base64,anBlZw=="
            : "data:image/png;base64,cG5n";
      Object.defineProperty(this, "result", { value, configurable: true });
      this.onload?.(new ProgressEvent("load") as ProgressEvent<FileReader>);
    });

    class MockImage {
      width = 2400;
      height = 1800;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", MockImage);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal("Image", originalImage);
  });

  it("优先编码为 WebP 并按最长边 1600 缩放", async () => {
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage,
    } as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((cb, mime) => {
        cb(new Blob(["webp-bytes"], { type: mime || "image/webp" }));
      });

    const input = new File([new Uint8Array(5000)], "photo.png", { type: "image/png" });
    const result = await compressLessonImage(input);

    expect(toBlobSpy).toHaveBeenCalledWith(expect.any(Function), "image/webp", 0.82);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1600, 1200);
    expect(result.blob.type).toBe("image/webp");
    expect(result.dataUrl).toContain("data:image/webp");
  });

  it("浏览器不支持 WebP 编码时自动回退为 JPEG", async () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "toBlob")
      .mockImplementation((cb, mime) => {
        if (mime === "image/webp") {
          cb(new Blob(["png-fallback"], { type: "image/png" }));
        } else {
          cb(new Blob(["jpeg-bytes"], { type: "image/jpeg" }));
        }
      });

    const input = new File([new Uint8Array(5000)], "photo.png", { type: "image/png" });
    const result = await compressLessonImage(input);

    expect(toBlobSpy).toHaveBeenNthCalledWith(1, expect.any(Function), "image/webp", 0.82);
    expect(toBlobSpy).toHaveBeenNthCalledWith(2, expect.any(Function), "image/jpeg", 0.82);
    expect(result.blob.type).toBe("image/jpeg");
    expect(result.dataUrl).toContain("data:image/jpeg");
  });

  it("未缩放且压缩后不小于原文件时直接保留原文件", async () => {
    class SmallImage {
      width = 800;
      height = 600;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", SmallImage);
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation((cb) => {
      cb(new Blob([new Uint8Array(200)], { type: "image/webp" }));
    });

    const input = new File([new Uint8Array(100)], "small.webp", { type: "image/webp" });
    const result = await compressLessonImage(input);

    expect(result.blob).toBe(input);
  });
});
