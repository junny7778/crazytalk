// @vitest-environment jsdom
import React, { Suspense } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { LazyLoadBoundary, LoadingScreen } from "./index";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("LazyLoadBoundary 正常渲染子组件", () => {
  render(
    <LazyLoadBoundary>
      <div data-testid="healthy">页面加载成功</div>
    </LazyLoadBoundary>,
  );
  expect(screen.getByTestId("healthy").textContent).toBe("页面加载成功");
});

it("LazyLoadBoundary 在懒加载分包失败时渲染失败页并支持点击重新加载", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});

  let shouldFail = true;
  const FakeChunk = React.lazy(async () => {
    if (shouldFail) {
      throw new Error("Failed to fetch dynamically imported module");
    }
    return {
      default: () => <div data-testid="recovered">恢复成功</div>,
    };
  });

  const onRetry = vi.fn();
  render(
    <LazyLoadBoundary onRetry={onRetry}>
      <Suspense fallback={<LoadingScreen message="正在加载页面…" />}>
        <FakeChunk />
      </Suspense>
    </LazyLoadBoundary>,
  );

  await waitFor(() => expect(screen.getByText("数据加载失败")).toBeTruthy());
  const retryButton = screen.getByRole("button", { name: "重新加载" });
  expect(retryButton).toBeTruthy();

  shouldFail = false;
  fireEvent.click(retryButton);
  expect(onRetry).toHaveBeenCalledTimes(1);
});
