// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { Avatar } from "./index";

afterEach(cleanup);

it("同一用户在后台、老师端及重新渲染后保持同一头像", () => {
  const { container, rerender } = render(<Avatar name="T. Carol" />);
  const source = container.querySelector("img")?.getAttribute("src");
  expect(source).toMatch(/^\/avatars\/avatar-[1-4]\.webp$/);
  rerender(<Avatar name="Carol" size={64} />);
  expect(container.querySelector("img")?.getAttribute("src")).toBe(source);
  expect(container.querySelector("img")?.getAttribute("width")).toBe("64");
  expect(container.textContent).toBe("");
});

it("传入 src 时优先渲染自定义头像，加载失败或清空时回退到默认头像", () => {
  const { container, rerender } = render(<Avatar name="T. Carol" />);
  const fallback = container.querySelector("img")?.getAttribute("src");
  expect(fallback).toMatch(/^\/avatars\/avatar-[1-4]\.webp$/);

  rerender(<Avatar name="T. Carol" src="/api/files/avatar-custom-1" />);
  const img = container.querySelector("img")!;
  expect(img.getAttribute("src")).toBe("/api/files/avatar-custom-1");

  fireEvent.error(img);
  expect(container.querySelector("img")?.getAttribute("src")).toBe(fallback);

  rerender(<Avatar name="T. Carol" src="/api/files/avatar-custom-2" />);
  expect(container.querySelector("img")?.getAttribute("src")).toBe(
    "/api/files/avatar-custom-2",
  );

  rerender(<Avatar name="T. Carol" src="" />);
  expect(container.querySelector("img")?.getAttribute("src")).toBe(fallback);
});
