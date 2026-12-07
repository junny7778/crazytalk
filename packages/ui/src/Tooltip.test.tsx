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
});
