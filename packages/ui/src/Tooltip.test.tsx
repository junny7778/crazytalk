// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Tooltip } from "./Tooltip";

describe("Tooltip", () => {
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

  it("悬停触发展示、移入气泡保持打开、移出关闭，且点击不影响父级事件", async () => {
    const onParentClick = vi.fn();
    render(
      <div onClick={onParentClick}>
        <Tooltip
          title="可授课时间"
          content={<div>周一 17:00–22:00</div>}
          openDelay={20}
          closeDelay={20}
        >
          <span>触发文本</span>
        </Tooltip>
      </div>,
    );

    const anchorText = screen.getByText("触发文本");
    fireEvent.mouseEnter(anchorText);

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("可授课时间");
    expect(tooltip.textContent).toContain("周一 17:00–22:00");

    // Moving from anchor onto tooltip keeps it open
    fireEvent.mouseLeave(anchorText);
    fireEvent.mouseEnter(tooltip);
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.getByRole("tooltip")).toBeTruthy();

    // Leaving tooltip closes it
    fireEvent.mouseLeave(tooltip);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());

    // Clicking anchor still bubbles to parent handler
    fireEvent.click(anchorText);
    expect(onParentClick).toHaveBeenCalledTimes(1);
  });

  it("disabled 为 true 时不渲染悬停提示", async () => {
    render(
      <Tooltip title="提示" content="内容" disabled openDelay={10} closeDelay={10}>
        <span>禁用触发</span>
      </Tooltip>,
    );

    fireEvent.mouseEnter(screen.getByText("禁用触发"));
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("openDelay 为 0 时鼠标悬停立即同步展示，closeDelay 为 0 时立即关闭", () => {
    render(
      <Tooltip title="队伍 / 组别" content="A队 / 一组" openDelay={0} closeDelay={0}>
        <span>即时触发</span>
      </Tooltip>,
    );

    const anchor = screen.getByText("即时触发");
    fireEvent.mouseEnter(anchor);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.textContent).toContain("队伍 / 组别");
    expect(tooltip.textContent).toContain("A队 / 一组");

    fireEvent.mouseLeave(anchor);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("shouldOpen 为 false 时悬停不打开，变为 true 时首次悬停即打开并支持移入保持", async () => {
    let allowOpen = false;
    render(
      <Tooltip
        title="事项说明"
        content="超过两行截断后的完整说明内容"
        shouldOpen={() => allowOpen}
        openDelay={20}
        closeDelay={20}
      >
        <span>条件触发文本</span>
      </Tooltip>,
    );

    const anchor = screen.getByText("条件触发文本");
    fireEvent.mouseEnter(anchor);
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.queryByRole("tooltip")).toBeNull();

    allowOpen = true;
    fireEvent.mouseLeave(anchor);
    fireEvent.mouseEnter(anchor);

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip.textContent).toContain("事项说明");
    expect(tooltip.textContent).toContain("超过两行截断后的完整说明内容");

    fireEvent.mouseLeave(anchor);
    fireEvent.mouseEnter(tooltip);
    await new Promise((r) => setTimeout(r, 40));
    expect(screen.getByRole("tooltip")).toBeTruthy();

    fireEvent.mouseLeave(tooltip);
    await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
  });

  it("closeOnClick 为 true 时，点击触发元素立即关闭气泡并正常触发内部点击事件", async () => {
    const onBtnClick = vi.fn();
    render(
      <Tooltip
        title="9月回访"
        content="点击查看回访详情"
        closeOnClick
        openDelay={0}
        closeDelay={100}
      >
        <button type="button" onClick={onBtnClick}>
          4星（首周）
        </button>
      </Tooltip>,
    );

    const btn = screen.getByRole("button", { name: "4星（首周）" });
    fireEvent.mouseEnter(btn);
    expect(await screen.findByRole("tooltip")).toBeTruthy();

    fireEvent.click(btn);
    expect(onBtnClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
