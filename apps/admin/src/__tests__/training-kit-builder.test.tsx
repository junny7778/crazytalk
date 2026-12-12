// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act as testAct,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { demoRepository } from "@crazytalk/shared";
import { ToastProvider } from "@crazytalk/ui";
import { TrainingKitManagerPanel } from "../components/TeacherContentManager";
import { MAX_TRAINING_PDF_BYTES, MAX_TRAINING_VIDEO_BYTES } from "../lib/trainingMedia";

function renderPanel() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter>
            <TrainingKitManagerPanel />
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function makeSizedFile(name: string, type: string, size: number) {
  const file = new File(["mock"], name, { type });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

describe("Training Kit 两步宽弹窗与表单式题库编辑器", () => {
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
    vi.restoreAllMocks();
    cleanup();
  });

  it("严格校验 PDF（≤30M）与 MP4/WebM（≤500M），拒绝图片与超大文件", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /新增培训课程/ }));
    const dialog = screen.getByRole("dialog", { name: "新增培训课程" });
    const modal = within(dialog);
    const input = modal.getByLabelText("上传 PDF 或视频学习资料") as HTMLInputElement;

    // 1. 拒绝图片和 Word 文档
    await testAct(async () => {
      fireEvent.change(input, {
        target: {
          files: [new File(["png"], "cover.png", { type: "image/png" })],
        },
      });
    });
    expect(modal.getByRole("alert").textContent).toContain("仅支持上传 PDF 文档或 MP4、WebM 格式视频");

    // 2. 拒绝超过 30 MB 的 PDF
    await testAct(async () => {
      fireEvent.change(input, {
        target: {
          files: [makeSizedFile("large.pdf", "application/pdf", MAX_TRAINING_PDF_BYTES + 1)],
        },
      });
    });
    expect(modal.getByRole("alert").textContent).toContain("PDF 文件大小不能超过 30 MB");

    // 3. 拒绝超过 500 MB 的 MP4
    await testAct(async () => {
      fireEvent.change(input, {
        target: {
          files: [makeSizedFile("huge.mp4", "video/mp4", MAX_TRAINING_VIDEO_BYTES + 1)],
        },
      });
    });
    expect(modal.getByRole("alert").textContent).toContain("视频大小不能超过 500 MB");

    // 4. 接受合法 PDF、MP4 与 WebM
    await testAct(async () => {
      fireEvent.change(input, {
        target: {
          files: [
            makeSizedFile("handbook.pdf", "application/pdf", 2 * 1024 * 1024),
            makeSizedFile("demo.webm", "video/webm", 12 * 1024 * 1024),
          ],
        },
      });
    });
    expect(modal.queryByRole("alert")).toBeNull();
    expect(modal.getByText("handbook.pdf")).toBeTruthy();
    expect(modal.getByText("demo.webm")).toBeTruthy();
  });

  it("支持两步流程创建含单选题与多选题的培训课程并保存完整题库结构", async () => {
    renderPanel();
    fireEvent.click(screen.getByRole("button", { name: /新增培训课程/ }));
    const dialog = screen.getByRole("dialog", { name: "新增培训课程" });
    const modal = within(dialog);

    fireEvent.change(modal.getByRole("textbox", { name: /课程名称/ }), {
      target: { value: "新师试听转化全流程" },
    });

    const fileInput = modal.getByLabelText("上传 PDF 或视频学习资料") as HTMLInputElement;
    await testAct(async () => {
      fireEvent.change(fileInput, {
        target: {
          files: [
            makeSizedFile("sop.pdf", "application/pdf", 1024 * 1024),
            makeSizedFile("class-clip.mp4", "video/mp4", 8 * 1024 * 1024),
          ],
        },
      });
    });

    // 进入第 2 步：编辑题目
    fireEvent.click(modal.getByRole("button", { name: /下一步：编辑题目/ }));
    expect(modal.getByText("还没有添加考核题目")).toBeTruthy();

    // 添加第 1 题：单选题，新增第 3 个选项并改选 B 为唯一正确答案
    fireEvent.click(modal.getAllByRole("button", { name: /添加单选题/ })[0]);
    fireEvent.change(modal.getByLabelText("第 1 题题干"), {
      target: { value: "试听课前应先确认哪项信息？" },
    });
    fireEvent.change(modal.getByLabelText("第 1 题选项 A"), {
      target: { value: "学生昵称即可" },
    });
    fireEvent.change(modal.getByLabelText("第 1 题选项 B"), {
      target: { value: "年龄、英语基础与课前测评结果" },
    });
    fireEvent.click(modal.getAllByRole("button", { name: /添加选项/ })[0]);
    fireEvent.change(modal.getByLabelText("第 1 题选项 C"), {
      target: { value: "无需了解直接开讲" },
    });
    fireEvent.click(modal.getByLabelText("第 1 题设为正确答案 B"));

    // 校验未完成多选题时阻止保存
    fireEvent.click(modal.getAllByRole("button", { name: /添加多选题/ })[0]);
    await testAct(async () => {
      fireEvent.click(modal.getByRole("button", { name: "保存培训课程" }));
    });
    expect(modal.getByRole("alert").textContent).toContain("请填写题干内容");

    // 完善第 2 题多选题并勾选 A 和 C
    fireEvent.change(modal.getByLabelText("第 2 题题干"), {
      target: { value: "试听课中推荐搭配的互动动作有哪些？" },
    });
    fireEvent.change(modal.getByLabelText("第 2 题选项 A"), {
      target: { value: "微笑鼓励与肢体动作" },
    });
    fireEvent.change(modal.getByLabelText("第 2 题选项 B"), {
      target: { value: "全程代读不留思考时间" },
    });
    fireEvent.change(modal.getByLabelText("第 2 题选项 C"), {
      target: { value: "及时纠音与表扬" },
    });
    fireEvent.click(modal.getByLabelText("第 2 题勾选正确答案 B")); // 默认 B 被选中 -> 取消 B
    fireEvent.click(modal.getByLabelText("第 2 题勾选正确答案 C")); // 选中 A + C

    await testAct(async () => {
      fireEvent.click(modal.getByRole("button", { name: "保存培训课程" }));
    });

    const saved = demoRepository
      .read()
      .trainingCourses.find((c) => c.title === "新师试听转化全流程");
    expect(saved).toBeTruthy();
    expect(saved!.materials).toHaveLength(2);
    expect(saved!.materials.map((m) => m.kind)).toEqual(["pdf", "video"]);
    expect(saved!.questions).toHaveLength(2);
    expect(saved!.questions[0]).toMatchObject({
      prompt: "试听课前应先确认哪项信息？",
      options: ["学生昵称即可", "年龄、英语基础与课前测评结果", "无需了解直接开讲"],
      answerIndices: [1],
      multi: false,
    });
    expect(saved!.questions[1]).toMatchObject({
      prompt: "试听课中推荐搭配的互动动作有哪些？",
      options: ["微笑鼓励与肢体动作", "全程代读不留思考时间", "及时纠音与表扬"],
      answerIndices: [0, 2],
      multi: true,
    });
  });
});
