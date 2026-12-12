// @vitest-environment jsdom
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Drawer, Modal } from "./index";

describe("Overlay 叠层 z-index", () => {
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

  it("单层 Modal 蒙层为 100/101，嵌套及兄弟叠层弹窗递增至 102/103，全部关闭后恢复 100/101", () => {
    function Demo() {
      const [firstOpen, setFirstOpen] = useState(true);
      const [nestedOpen, setNestedOpen] = useState(false);
      const [drawerOpen, setDrawerOpen] = useState(false);
      const [siblingOpen, setSiblingOpen] = useState(false);

      return (
        <>
          <button onClick={() => setFirstOpen(true)}>打开第一层</button>
          <button onClick={() => setDrawerOpen(true)}>打开抽屉</button>
          <Modal
            open={firstOpen}
            onClose={() => setFirstOpen(false)}
            title="第一层弹窗"
          >
            <button onClick={() => setNestedOpen(true)}>打开嵌套弹窗</button>
            <Modal
              open={nestedOpen}
              onClose={() => setNestedOpen(false)}
              title="嵌套弹窗"
              width={400}
            >
              内容
            </Modal>
          </Modal>
          <Drawer
            open={drawerOpen}
            onClose={() => setDrawerOpen(false)}
            title="主抽屉"
          >
            <button onClick={() => setSiblingOpen(true)}>打开兄弟弹窗</button>
          </Drawer>
          <Modal
            open={siblingOpen}
            onClose={() => setSiblingOpen(false)}
            title="兄弟弹窗"
            width={400}
          >
            确认
          </Modal>
        </>
      );
    }

    render(<Demo />);

    const overlays = () =>
      Array.from(document.body.querySelectorAll<HTMLElement>(".overlay"));
    const firstModal = screen.getByRole("dialog", { name: "第一层弹窗" });
    expect(overlays()).toHaveLength(1);
    expect(overlays()[0].style.zIndex).toBe("100");
    expect(firstModal.style.zIndex).toBe("101");

    // 嵌套第二层 Modal：蒙层 102 高于底层弹窗 101，内容 103
    fireEvent.click(screen.getByRole("button", { name: "打开嵌套弹窗" }));
    const nestedModal = screen.getByRole("dialog", { name: "嵌套弹窗" });
    expect(overlays()).toHaveLength(2);
    expect(overlays()[1].style.zIndex).toBe("102");
    expect(nestedModal.style.zIndex).toBe("103");

    // 全部关闭后重新打开：层级回落至 100/101
    fireEvent.click(within(nestedModal).getByRole("button", { name: "关闭" }));
    fireEvent.click(within(firstModal).getByRole("button", { name: "关闭" }));
    expect(overlays()).toHaveLength(0);

    // Drawer + 兄弟 Modal 同样按 100/101 -> 102/103 递增
    fireEvent.click(screen.getByRole("button", { name: "打开抽屉" }));
    const drawer = screen.getByRole("dialog", { name: "主抽屉" });
    expect(overlays()[0].style.zIndex).toBe("100");
    expect(drawer.style.zIndex).toBe("101");

    fireEvent.click(screen.getByRole("button", { name: "打开兄弟弹窗" }));
    const siblingModal = screen.getByRole("dialog", { name: "兄弟弹窗" });
    expect(overlays()[1].style.zIndex).toBe("102");
    expect(siblingModal.style.zIndex).toBe("103");
  });
});
