// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import HorizontalScrollDock from "../components/HorizontalScrollDock";

function setupScrollableDimensions(
  el: HTMLElement,
  opts: {
    clientWidth: number;
    scrollWidth: number;
    clientHeight?: number;
    scrollHeight?: number;
    rect: { left: number; width: number; top: number; bottom: number };
  },
) {
  Object.defineProperty(el, "clientWidth", { configurable: true, value: opts.clientWidth });
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: opts.scrollWidth });
  Object.defineProperty(el, "clientHeight", {
    configurable: true,
    value: opts.clientHeight ?? 900,
  });
  Object.defineProperty(el, "scrollHeight", {
    configurable: true,
    value: opts.scrollHeight ?? (opts.clientHeight ?? 900),
  });
  vi.spyOn(el, "getBoundingClientRect").mockImplementation(
    () =>
      ({
        left: opts.rect.left,
        right: opts.rect.left + opts.rect.width,
        width: opts.rect.width,
        top: opts.rect.top,
        bottom: opts.rect.bottom,
        height: opts.rect.bottom - opts.rect.top,
        x: opts.rect.left,
        y: opts.rect.top,
        toJSON: () => {},
      }) as DOMRect,
  );
}

describe("HorizontalScrollDock", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("列表横向溢出且底部超出视口时展示悬浮滚动条，并支持左右按钮、滑轨和反向同步", async () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    const { container } = render(
      <div>
        <div className="table-wrap" data-testid="table-wrap">
          <table>
            <tbody>
              <tr>
                <td>cell</td>
              </tr>
            </tbody>
          </table>
        </div>
        <HorizontalScrollDock />
      </div>,
    );

    const wrap = screen.getByTestId("table-wrap");
    setupScrollableDimensions(wrap, {
      clientWidth: 600,
      scrollWidth: 1400,
      rect: { left: 208, width: 600, top: 180, bottom: 1200 },
    });

    await act(async () => {
      fireEvent(window, new Event("resize"));
    });

    const dock = await screen.findByRole("region", { name: "列表横向滚动条" });
    expect(dock.style.left).toBe("208px");
    expect(dock.style.width).toBe("600px");

    const leftBtn = screen.getByRole("button", { name: "向左滚动列表" }) as HTMLButtonElement;
    const rightBtn = screen.getByRole("button", { name: "向右滚动列表" }) as HTMLButtonElement;
    expect(leftBtn.disabled).toBe(true);
    expect(rightBtn.disabled).toBe(false);

    // 点击向右按钮应推进目标表 scrollLeft 并更新向左按钮状态
    await act(async () => {
      fireEvent.click(rightBtn);
    });
    expect(wrap.scrollLeft).toBeGreaterThanOrEqual(240);
    expect(leftBtn.disabled).toBe(false);

    // 拖动悬浮轨道应反向同步目标表 scrollLeft
    const track = container.querySelector(".ct-hscroll-dock-track") as HTMLDivElement;
    await act(async () => {
      track.scrollLeft = 500;
      fireEvent.scroll(track);
    });
    expect(wrap.scrollLeft).toBe(500);

    // 直接滚动表格容器时，悬浮轨道应跟随同步
    await act(async () => {
      wrap.scrollLeft = 120;
      fireEvent.scroll(wrap);
    });
    expect(track.scrollLeft).toBe(120);

    // 点击向左按钮可回到 0
    await act(async () => {
      fireEvent.click(leftBtn);
    });
    expect(wrap.scrollLeft).toBe(0);
    expect(leftBtn.disabled).toBe(true);
  });

  it("表格底部进入视口或无横向溢出时自动隐藏，弹窗内表格不触发页面悬浮条", async () => {
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 800 });

    render(
      <div>
        <div role="dialog">
          <div className="table-wrap" data-testid="dialog-wrap">
            <table />
          </div>
        </div>
        <div className="table-wrap" data-testid="main-wrap">
          <table />
        </div>
        <HorizontalScrollDock />
      </div>,
    );

    const dialogWrap = screen.getByTestId("dialog-wrap");
    setupScrollableDimensions(dialogWrap, {
      clientWidth: 400,
      scrollWidth: 900,
      rect: { left: 100, width: 400, top: 100, bottom: 1100 },
    });

    const mainWrap = screen.getByTestId("main-wrap");
    setupScrollableDimensions(mainWrap, {
      clientWidth: 600,
      scrollWidth: 1200,
      rect: { left: 208, width: 600, top: 120, bottom: 760 }, // 底部已在视口内
    });

    await act(async () => {
      fireEvent(window, new Event("scroll"));
    });

    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "列表横向滚动条" })).toBeNull();
    });

    // 若仅表头露出在视口底部 120px 内，不展示悬浮条以免遮压表头或首行
    setupScrollableDimensions(mainWrap, {
      clientWidth: 600,
      scrollWidth: 1200,
      rect: { left: 208, width: 600, top: 720, bottom: 1320 },
    });
    await act(async () => {
      fireEvent(window, new Event("scroll"));
    });
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "列表横向滚动条" })).toBeNull();
    });

    // 若移出视口但无横向溢出，同样不展示
    setupScrollableDimensions(mainWrap, {
      clientWidth: 600,
      scrollWidth: 600,
      rect: { left: 208, width: 600, top: 120, bottom: 1200 },
    });
    await act(async () => {
      fireEvent(window, new Event("scroll"));
    });
    await waitFor(() => {
      expect(screen.queryByRole("region", { name: "列表横向滚动条" })).toBeNull();
    });
  });

  it("支持 Shift + 鼠标滚轮横向滚动列表容器", () => {
    render(
      <div>
        <div className="table-wrap" data-testid="wheel-wrap">
          <table>
            <tbody>
              <tr>
                <td data-testid="wheel-cell">内容</td>
              </tr>
            </tbody>
          </table>
        </div>
        <HorizontalScrollDock />
      </div>,
    );

    const wrap = screen.getByTestId("wheel-wrap");
    setupScrollableDimensions(wrap, {
      clientWidth: 500,
      scrollWidth: 1200,
      rect: { left: 0, width: 500, top: 0, bottom: 400 },
    });

    const cell = screen.getByTestId("wheel-cell");
    const wheelEvt = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      deltaY: 160,
      deltaX: 0,
      shiftKey: true,
    });
    const dispatched = cell.dispatchEvent(wheelEvt);
    expect(dispatched).toBe(false); // preventDefault() called
    expect(wrap.scrollLeft).toBe(160);
  });
});
