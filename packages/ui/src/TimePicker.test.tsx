// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { TimePicker } from "./TimePicker";

describe("TimePicker", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("默认 2 列 HH:mm 模式选择分钟后自动收起", () => {
    function Demo() {
      const [val, setVal] = useState("09:00");
      return <TimePicker label="开始时间" value={val} onChange={setVal} />;
    }

    render(<Demo />);
    fireEvent.click(screen.getByRole("button", { name: "开始时间 选择时间" }));
    const popup = screen.getByRole("dialog", { name: "开始时间" });
    expect(within(popup).getByText("小时")).toBeTruthy();
    expect(within(popup).getByText("分钟")).toBeTruthy();
    expect(within(popup).queryByText("秒")).toBeNull();

    fireEvent.click(within(popup).getByRole("button", { name: "10 时" }));
    fireEvent.click(within(popup).getByRole("button", { name: "30 分" }));

    expect((screen.getByLabelText("开始时间") as HTMLInputElement).value).toBe("10:30");
    expect(screen.queryByRole("dialog", { name: "开始时间" })).toBeNull();
  });

  it("showSeconds 模式支持 小时/分钟/秒 三列选择并点击确定后关闭", () => {
    function Demo() {
      const [val, setVal] = useState("00:00:00");
      return (
        <TimePicker
          label="开始时刻"
          showSeconds
          value={val}
          onChange={setVal}
        />
      );
    }

    render(<Demo />);
    fireEvent.click(screen.getByRole("button", { name: "开始时刻 选择时间" }));
    const popup = screen.getByRole("dialog", { name: "开始时刻" });
    expect(popup.classList.contains("ct-time-popup-seconds")).toBe(true);
    expect(within(popup).getByText("小时")).toBeTruthy();
    expect(within(popup).getByText("分钟")).toBeTruthy();
    expect(within(popup).getByText("秒")).toBeTruthy();

    fireEvent.click(within(popup).getByRole("button", { name: "09 时" }));
    fireEvent.click(within(popup).getByRole("button", { name: "30 分" }));
    fireEvent.click(within(popup).getByRole("button", { name: "45 秒" }));

    expect((screen.getByRole("textbox", { name: "开始时刻" }) as HTMLInputElement).value).toBe(
      "09:30:45",
    );
    expect(screen.getByRole("dialog", { name: "开始时刻" })).toBeTruthy();

    fireEvent.click(within(popup).getByRole("button", { name: "确定" }));
    expect(screen.queryByRole("dialog", { name: "开始时刻" })).toBeNull();
  });
});
