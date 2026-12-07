// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository } from "../../../../packages/shared/src/repository";
import App from "../App";

function mountAdmin(path: string) {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <App />
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  demoRepository.reset();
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

describe("Batch 3 G8: 老师编辑资料回显已有导师等级", () => {
  it("G8: 导师等级为 A 时编辑资料抽屉直接回显 A 而非请选择，保存后保留", async () => {
    const teacher = demoRepository.read().teachers[0];
    teacher.level = "A";

    mountAdmin(`/teachers/${teacher.id}`);
    fireEvent.click(await screen.findByRole("button", { name: "编辑资料" }));

    const dialog = await screen.findByRole("dialog");
    const levelSelect = within(dialog).getByRole("combobox", { name: "导师等级" });
    expect(levelSelect.textContent?.trim()).toBe("A");
    expect(levelSelect.textContent).not.toContain("请选择");

    const saveBtn = within(dialog).getByRole("button", { name: /保存/ });
    fireEvent.click(saveBtn);

    await waitFor(() =>
      expect(demoRepository.read().teachers.find((t) => t.id === teacher.id)?.level).toBe("A"),
    );
  });
});
