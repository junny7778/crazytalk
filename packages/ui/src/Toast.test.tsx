// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { ToastProvider, useToast } from "./index";

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function Action({ undo }: { undo: () => Promise<void> }) {
  const toast = useToast();
  return <button onClick={() => toast("已确认", { undo })}>确认</button>;
}

it("撤销等待后端完成，失败显示原业务错误并保留重试入口", async () => {
  let reject!: (reason: Error) => void;
  const undo = vi.fn(
    () =>
      new Promise<void>((_resolve, fail) => {
        reject = fail;
      }),
  );
  render(
    <ToastProvider>
      <Action undo={undo} />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "确认" }));
  fireEvent.click(screen.getByRole("button", { name: "撤销" }));
  expect(
    (screen.getByRole("button", { name: "撤销" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  await act(async () => reject(new Error("撤销时间已过，请更正结果")));
  expect(screen.getByText("撤销时间已过，请更正结果")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "撤销" }) as HTMLButtonElement)
      .disabled,
  ).toBe(false);
  undo.mockResolvedValueOnce();
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "撤销" })),
  );
  expect(screen.queryByRole("button", { name: "撤销" })).toBeNull();
});

function MobileTrigger() {
  const toast = useToast();
  return (
    <>
      <button onClick={() => toast("第一条提示")}>first</button>
      <button onClick={() => toast("请先选择教材进度图片", { tone: "error" })}>second</button>
    </>
  );
}

it("desktop 保留关闭按钮与多条堆叠，mobile 使用单条替换胶囊且不渲染关闭按钮", () => {
  const desktop = render(
    <ToastProvider>
      <MobileTrigger />
    </ToastProvider>,
  );
  fireEvent.click(within(desktop.container).getByRole("button", { name: "first" }));
  fireEvent.click(within(desktop.container).getByRole("button", { name: "second" }));
  expect(desktop.container.querySelectorAll(".toast")).toHaveLength(2);
  expect(desktop.container.querySelectorAll('button[aria-label="关闭提示"]')).toHaveLength(2);
  desktop.unmount();

  const mobile = render(
    <ToastProvider variant="mobile">
      <MobileTrigger />
    </ToastProvider>,
  );
  fireEvent.click(within(mobile.container).getByRole("button", { name: "first" }));
  fireEvent.click(within(mobile.container).getByRole("button", { name: "second" }));
  expect(mobile.container.querySelector(".toast-stack-mobile")).toBeTruthy();
  const pills = mobile.container.querySelectorAll(".toast-mobile.toast-error");
  expect(pills).toHaveLength(1);
  expect(pills[0].textContent).toBe("请先选择教材进度图片");
  expect(mobile.container.querySelector('button[aria-label="关闭提示"]')).toBeNull();
});

it("mobile Toast 消失前会进入淡出状态随后移除", () => {
  vi.useFakeTimers();
  const mobile = render(
    <ToastProvider variant="mobile">
      <MobileTrigger />
    </ToastProvider>,
  );
  fireEvent.click(within(mobile.container).getByRole("button", { name: "second" }));
  expect(mobile.container.querySelector(".toast-mobile")).toBeTruthy();
  expect(mobile.container.querySelector(".toast-mobile-out")).toBeNull();

  act(() => {
    vi.advanceTimersByTime(2600);
  });
  expect(mobile.container.querySelector(".toast-mobile.toast-mobile-out")).toBeTruthy();

  act(() => {
    vi.advanceTimersByTime(250);
  });
  expect(mobile.container.querySelector(".toast-mobile")).toBeNull();
});
