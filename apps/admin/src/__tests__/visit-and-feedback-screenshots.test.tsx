import { act as testAct } from "@testing-library/react";
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoProvider } from "@crazytalk/shared/react";
import { ToastProvider } from "@crazytalk/ui";
import { demoRepository, DEMO_STORAGE_KEY } from "../../../../packages/shared/src/repository";
import Feedback from "../pages/operations/Feedback";
import App from "../App";

function mount(path: string) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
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

function mountFeedback(path: string) {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <DemoProvider>
        <ToastProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/feedback" element={<Feedback />} />
              <Route path="/feedback/:id" element={<Feedback />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </DemoProvider>
    </QueryClientProvider>,
  );
}

function mockImageCompression(dataUrl = "data:image/jpeg;base64,/9j/2Q==") {
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn().mockResolvedValue({ width: 1200, height: 900, close }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(dataUrl);
  return { close };
}

function createClipboardData(files: File[]) {
  return {
    items: files.map((file) => ({
      kind: "file",
      type: file.type,
      getAsFile: () => file,
    })),
    files,
  };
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

describe("回访与反馈截图粘贴、拖拽、必填联动及回访详情展示", () => {
  it("记录回访不因星级隐藏截图区；1/2/5 星必填校验，3/4 星选填可直接保存", async () => {
    mockImageCompression();
    const student = demoRepository.read().students[0];
    mount(`/students/${student.id}?tab=service`);
    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "记录回访" }));
    });
    const form = within(screen.getByRole("dialog", { name: "记录回访" }));

    // 未选星时即已展示截图上传区
    expect(form.getByLabelText("反馈截图")).toBeTruthy();

    // 选择综合评价 5 星但不传截图，提交时应被拦截并提示必填
    await testAct(async () => {
      fireEvent.click(form.getByRole("combobox", { name: /综合评价/ }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "5 星" }));
    });
    await testAct(async () => {
      fireEvent.change(form.getByRole("textbox", { name: /回访内容/ }), {
        target: { value: "家长非常认可" },
      });
    });
    await testAct(async () => {
      fireEvent.click(form.getByRole("button", { name: "确认保存" }));
    });
    expect(form.getByText("1、2、5 星回访请至少上传 1 张反馈截图")).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "记录回访" })).toBeTruthy();

    // 切换综合评价为 3 星、同时设置上课状态为 5 星，无需截图即可直接保存（仅综合评价触发截图必填）
    const overallSelect = form.getByRole("combobox", { name: /综合评价/ });
    await testAct(async () => {
      fireEvent.click(overallSelect);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "3 星" }));
    });
    await waitFor(() => expect(document.activeElement).toBe(overallSelect));
    await testAct(async () => {
      fireEvent.click(form.getByRole("combobox", { name: /上课状态/ }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "5 星" }));
    });
    await testAct(async () => {
      fireEvent.click(form.getByRole("button", { name: "确认保存" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "记录回访" })).toBeNull(),
    );
  });

  it("记录回访输入内容并粘贴截图后点击取消直接关闭，不弹出二次确认", async () => {
    mockImageCompression();
    const student = demoRepository.read().students[0];
    mount(`/students/${student.id}?tab=service`);
    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "记录回访" }));
    });
    const dialog = screen.getByRole("dialog", { name: "记录回访" });
    const form = within(dialog);
    const contentBox = form.getByRole("textbox", { name: /回访内容/ });

    await testAct(async () => {
      fireEvent.click(form.getByRole("combobox", { name: /综合评价/ }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "5 星" }));
    });
    await testAct(async () => {
      fireEvent.change(contentBox, { target: { value: "填写到一半取消" } });
    });
    await testAct(async () => {
      fireEvent.paste(contentBox, {
        clipboardData: createClipboardData([
          new File(["p1"], "image.png", { type: "image/png" }),
        ]),
      });
    });
    await form.findByRole("button", { name: "预览 粘贴截图.png" });

    await testAct(async () => {
      fireEvent.click(form.getByRole("button", { name: "取消" }));
    });
    expect(screen.queryByRole("dialog", { name: "放弃未保存的内容？" })).toBeNull();
    expect(screen.queryByRole("dialog", { name: "记录回访" })).toBeNull();
  });

  it("记录回访支持直接粘贴、拖拽、点击上传最多 3 张，不干扰纯文本粘贴，并在服务跟进与回访详情中展示放大预览", async () => {
    mockImageCompression("data:image/jpeg;base64,/9j/VISITIMG==");
    const student = demoRepository.read().students[0];
    mount(`/students/${student.id}?tab=service`);
    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "记录回访" }));
    });
    const dialog = screen.getByRole("dialog", { name: "记录回访" });
    const form = within(dialog);
    const contentBox = form.getByRole("textbox", { name: /回访内容/ });

    // 1. 纯文本粘贴到回访内容框不被拦截
    await testAct(async () => {
      fireEvent.paste(contentBox, {
        clipboardData: {
          items: [{ kind: "string", type: "text/plain", getAsFile: () => null }],
          files: [],
        },
      });
    });
    expect(form.queryByText(/请选择 JPG/)).toBeNull();

    // 2. 在回访内容框聚焦时直接粘贴剪贴板图片（第 1 张，通用名 image.png 自动命名）
    await testAct(async () => {
      fireEvent.paste(contentBox, {
        clipboardData: createClipboardData([
          new File(["p1"], "image.png", { type: "image/png" }),
        ]),
      });
    });
    await form.findByRole("button", { name: "预览 粘贴截图.png" });

    // 3. 拖拽第 2 张图片到上传区域
    const uploader = dialog.querySelector(".screenshot-uploader")!;
    await testAct(async () => {
      fireEvent.drop(uploader, {
        dataTransfer: {
          types: ["Files"],
          files: [new File(["d2"], "拖拽图.png", { type: "image/png" })],
        },
      });
    });
    await form.findByRole("button", { name: "预览 拖拽图.png" });

    // 4. 点击上传第 3 张图片
    await testAct(async () => {
      fireEvent.change(form.getByLabelText("反馈截图"), {
        target: {
          files: [new File(["u3"], "选择图.jpg", { type: "image/jpeg" })],
        },
      });
    });
    await form.findByRole("button", { name: "预览 选择图.jpg" });
    expect(form.getByText(/已上传 3\/3 张/)).toBeTruthy();

    // 5. 继续粘贴第 4 张应提示上限且不增加数量
    await testAct(async () => {
      fireEvent.paste(contentBox, {
        clipboardData: createClipboardData([
          new File(["p4"], "image.png", { type: "image/png" }),
        ]),
      });
    });
    expect(form.getByText("最多添加 3 张截图")).toBeTruthy();

    // 6. 勾选回访标签「首周」、选 5 星并填写内容保存
    const tagGroup = form.getByRole("group", { name: "回访标签" });
    await testAct(async () => {
      fireEvent.click(within(tagGroup).getByRole("checkbox", { name: "首周" }));
    });
    const overallSelect = form.getByRole("combobox", { name: /综合评价/ });
    await testAct(async () => {
      fireEvent.click(overallSelect);
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "5 星" }));
    });
    await waitFor(() => expect(document.activeElement).toBe(overallSelect));
    await testAct(async () => {
      fireEvent.click(form.getByRole("combobox", { name: /上课状态/ }));
    });
    await testAct(async () => {
      fireEvent.click(screen.getByRole("option", { name: "4 星" }));
    });
    await testAct(async () => {
      fireEvent.change(contentBox, { target: { value: "三张截图回访测试" } });
    });
    await testAct(async () => {
      fireEvent.click(form.getByRole("button", { name: "确认保存" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "记录回访" })).toBeNull(),
    );

    // 7. 服务记录列表中可直接看到这 3 张截图、标题行展示月份与标签及综合评价/上课状态、正文为纯净文本
    expect(screen.getByRole("button", { name: "查看截图 粘贴截图.png" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看截图 拖拽图.png" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "查看截图 选择图.jpg" })).toBeTruthy();

    const visitArticle = screen.getByText("三张截图回访测试", { exact: true }).closest("article")!;
    expect(within(visitArticle).getByText("2026-10")).toBeTruthy();
    expect(within(visitArticle).getByText("首周")).toBeTruthy();
    expect(within(visitArticle).getByText("综合 5 星")).toBeTruthy();
    expect(within(visitArticle).getByText("上课状态 4 星")).toBeTruthy();
    await testAct(async () => {
      fireEvent.click(within(visitArticle).getByRole("button", { name: "查看详情" }));
    });

    const drawer = within(await screen.findByRole("dialog", { name: "回访记录" }));
    expect(drawer.getByText("综合评价")).toBeTruthy();
    expect(drawer.getByText("5 星")).toBeTruthy();
    expect(drawer.getByText("上课状态")).toBeTruthy();
    expect(drawer.getByText("4 星")).toBeTruthy();
    expect(drawer.getByText("三张截图回访测试")).toBeTruthy();
    const drawerShot = drawer.getByRole("button", { name: "查看截图 粘贴截图.png" });
    await testAct(async () => {
      fireEvent.click(drawerShot);
    });
    expect(
      screen.getByRole("img", { name: "反馈截图预览" }).getAttribute("src"),
    ).toBe("data:image/jpeg;base64,/9j/VISITIMG==");
  });

  it("回访详情向下兼容旧单图 visit.evidence 并支持放大预览", async () => {
    const fixture = demoRepository.read();
    const student = fixture.students[0];
    fixture.events.unshift({
      id: "legacy-visit-event",
      studentId: student.id,
      teacherId: "",
      date: "2026-12-01",
      type: "回访",
      content: "首三节 · 5 星 · 旧单图回访",
      operator: "测试教务",
      visit: {
        stars: 5,
        stage: "首三节",
        text: "旧单图回访",
        evidence: "data:image/png;base64,LEGACYDATA==",
      },
    });
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(fixture));
    demoRepository.refresh();

    mount(`/students/${student.id}?tab=service`);
    const article = (await screen.findByText(/旧单图回访/)).closest("article")!;
    await testAct(async () => {
      fireEvent.click(within(article).getByRole("button", { name: "查看详情" }));
    });
    const drawer = within(await screen.findByRole("dialog", { name: "回访记录" }));
    await testAct(async () => {
      fireEvent.click(drawer.getByRole("button", { name: "查看截图 回访截图" }));
    });
    expect(
      screen.getByRole("img", { name: "反馈截图预览" }).getAttribute("src"),
    ).toBe("data:image/png;base64,LEGACYDATA==");
  });

  it("登记反馈支持粘贴和拖拽截图、删除及 3 张上限校验", async () => {
    mockImageCompression("data:image/jpeg;base64,/9j/FBPIC==");
    const record = demoRepository.read().feedback[0];
    mountFeedback(`/feedback/${record.id}`);
    await testAct(async () => {
      fireEvent.click(screen.getByRole("button", { name: "编辑反馈资料" }));
    });
    const drawer = screen.getByRole("dialog", { name: "编辑反馈资料" });
    const form = within(drawer);
    const contentBox = form.getByRole("textbox", { name: /学员反馈/ });

    // 粘贴 2 张 + 拖拽 1 张
    await testAct(async () => {
      fireEvent.paste(contentBox, {
        clipboardData: createClipboardData([
          new File(["a"], "image.png", { type: "image/png" }),
          new File(["b"], "image.png", { type: "image/png" }),
        ]),
      });
    });
    await form.findByRole("button", { name: "预览 粘贴截图.png" });
    await form.findByRole("button", { name: "预览 粘贴截图-2.png" });

    const uploader = drawer.querySelector(".screenshot-uploader")!;
    await testAct(async () => {
      fireEvent.drop(uploader, {
        dataTransfer: {
          types: ["Files"],
          files: [new File(["c"], "拖拽反馈.webp", { type: "image/webp" })],
        },
      });
    });
    await form.findByRole("button", { name: "预览 拖拽反馈.webp" });

    // 超过 3 张应提示上限
    await testAct(async () => {
      fireEvent.paste(contentBox, {
        clipboardData: createClipboardData([
          new File(["d"], "extra.png", { type: "image/png" }),
        ]),
      });
    });
    expect(form.getByText("最多添加 3 张截图")).toBeTruthy();

    // 删除 1 张后保存，保留其余 2 张
    await testAct(async () => {
      fireEvent.click(form.getByRole("button", { name: "删除截图 粘贴截图-2.png" }));
    });
    await testAct(async () => {
      fireEvent.click(form.getByRole("button", { name: "保存反馈" }));
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "编辑反馈资料" })).toBeNull(),
    );
    expect(
      demoRepository.refresh().feedback.find((f) => f.id === record.id)?.screenshots,
    ).toHaveLength(2);
  });

  it("从学员详情页登记反馈时固定信息为只读展示，老师仅展示该学员关联老师且不重复展示 SO", async () => {
    const state = demoRepository.read();
    const student = state.students[0];
    const teacherA = state.teachers[0];
    const teacherB = state.teachers.find((t) => t.id !== teacherA.id && t.so !== teacherA.so) ?? state.teachers[1];
    const teacherC = {
      ...teacherA,
      id: "t-unrelated-check",
      name: "T. Unrelated",
      so: "OtherSO",
    };
    state.teachers.push(teacherC);
    student.teacherId = teacherA.id;
    student.teacherName = teacherA.name;
    student.originalTeacher = "";
    student.firstChangedTeacher = "";
    student.secondChangedTeacher = "";
    student.teacherChanges = [];
    student.owner = "Roma";
    student.project = "K12";
    state.lessons = [
      ...state.lessons.filter((l) => l.studentId !== student.id),
      {
        ...state.lessons[0],
        id: "lesson-for-teacher-b",
        studentId: student.id,
        teacherId: teacherB.id,
      },
    ];
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(`/students/${student.id}?tab=service`);
    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "登记反馈" }));
    });
    const drawer = within(screen.getByRole("dialog", { name: "登记反馈" }));

    // 固定字段为只读样式（无下拉框或可编辑输入框）
    expect(drawer.queryByRole("combobox", { name: /学员/ })).toBeNull();
    expect(drawer.queryByRole("combobox", { name: /教务/ })).toBeNull();
    expect(drawer.queryByRole("textbox", { name: /项目／渠道/ })).toBeNull();
    expect(drawer.queryByRole("textbox", { name: /^SO$/ })).toBeNull();
    expect(drawer.getByText(new RegExp(student.name))).toBeTruthy();
    expect(drawer.getByText("K12")).toBeTruthy();
    expect(drawer.getByText("Roma")).toBeTruthy();

    // 反馈日期、老师、关联课程仍可编辑
    expect(drawer.getByLabelText("反馈日期", { exact: true })).toBeTruthy();
    expect(drawer.getByRole("combobox", { name: /关联课程/ })).toBeTruthy();
    const teacherTrigger = drawer.getByRole("combobox", { name: /老师/ });
    expect(teacherTrigger.textContent).toBe(teacherA.name);
    expect(teacherTrigger.textContent).not.toContain(teacherA.so);
    expect(drawer.getByText(teacherA.so)).toBeTruthy();

    // 下拉列表仅展示与该学员相关的老师（当前老师 teacherA + 授课老师 teacherB），不展示无关的 teacherC
    await testAct(async () => {
      fireEvent.click(teacherTrigger);
    });
    expect(screen.getByRole("option", { name: teacherA.name })).toBeTruthy();
    const optionB = screen.getByRole("option", { name: teacherB.name });
    expect(optionB.textContent).toBe(teacherB.name);
    expect(screen.queryByRole("option", { name: teacherC.name })).toBeNull();
    await testAct(async () => {
      fireEvent.click(optionB);
    });
    expect(drawer.getByRole("combobox", { name: /老师/ }).textContent).toBe(teacherB.name);
    expect(drawer.getByText(teacherB.so)).toBeTruthy();
  });

  it("学员无匹配老师、课程和换师记录时，登记反馈的老师列表兜底展示全部老师", async () => {
    const state = demoRepository.read();
    const student = state.students[0];
    student.teacherId = "";
    student.teacherName = "";
    student.originalTeacher = "";
    student.firstChangedTeacher = "";
    student.secondChangedTeacher = "";
    student.teacherChanges = [];
    state.lessons = state.lessons.filter((l) => l.studentId !== student.id);
    const teacherC = {
      ...state.teachers[0],
      id: "t-fallback-check",
      name: "T. Fallback",
      so: "FallbackSO",
    };
    state.teachers.push(teacherC);
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(`/students/${student.id}?tab=service`);
    await testAct(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "登记反馈" }));
    });
    const drawer = within(screen.getByRole("dialog", { name: "登记反馈" }));
    await testAct(async () => {
      fireEvent.click(drawer.getByRole("combobox", { name: /老师/ }));
    });
    expect(screen.getByRole("option", { name: teacherC.name })).toBeTruthy();
  });

  it("服务记录列表中带截图的学员反馈也展示缩略图并支持放大预览", async () => {
    const state = demoRepository.read();
    const student = state.students[0];
    state.feedback.unshift({
      ...state.feedback[0],
      id: "fb-with-shot",
      studentId: student.id,
      date: "2026-12-02",
      rating: "差评",
      content: "服务记录反馈附图展示测试",
      screenshots: [
        {
          id: "fb-shot-1",
          name: "反馈课堂图.png",
          dataUrl: "data:image/jpeg;base64,/9j/FBFEED==",
        },
      ],
    });
    localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(state));
    demoRepository.refresh();

    mount(`/students/${student.id}?tab=service`);
    const article = (await screen.findByText("服务记录反馈附图展示测试")).closest("article")!;
    await testAct(async () => {
      fireEvent.click(within(article).getByRole("button", { name: "查看截图 反馈课堂图.png" }));
    });
    expect(
      screen.getByRole("img", { name: "反馈截图预览" }).getAttribute("src"),
    ).toBe("data:image/jpeg;base64,/9j/FBFEED==");
  });
});
