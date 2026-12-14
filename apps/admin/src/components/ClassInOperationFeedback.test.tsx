// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {QueryClient,QueryClientProvider} from "@tanstack/react-query";
import {businessRequest,waitForBusinessOperation} from "@crazytalk/shared/react";
import ClassInOperationFeedback from "./ClassInOperationFeedback";
vi.mock("@crazytalk/shared/react",()=>({businessMode:()=>true,businessAccountId:()=>"u1",useBusiness:()=>({acceptState:vi.fn()}),businessRequest:vi.fn(),waitForBusinessOperation:vi.fn()}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
function mount(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><ClassInOperationFeedback studentId="student"/></QueryClientProvider>);}
const operation={id:"same-operation",type:"lesson.changeTeacher",studentIds:["student"],status:"processing",message:"正在处理"};
it("重新进入页面读取原操作，仅显示统一 loading，不重新提交",async()=>{
  vi.mocked(businessRequest).mockResolvedValue([operation]);
  const first=mount();
  expect(await screen.findByText("正在换老师")).toBeTruthy();
  expect(screen.getByRole("status").querySelector(".spin")).toBeTruthy();
  first.unmount();mount();
  expect(await screen.findByText("正在换老师")).toBeTruthy();
  expect(vi.mocked(businessRequest).mock.calls.every(c=>!c[1]||c[1]==="GET")).toBe(true);
  expect(screen.queryByRole("button",{name:/重试/})).toBeNull();
});
it("失败后在原业务页面继续同一操作，不重复提交换师命令",async()=>{
  vi.mocked(businessRequest).mockImplementation(async(_path,method)=>method==="POST"?{operationId:operation.id}:[{...operation,status:"failed",retryable:true,message:"原老师部分课程尚未取消"}]);
  vi.mocked(waitForBusinessOperation).mockRejectedValue(new Error("平台仍不可用"));
  mount();fireEvent.click(await screen.findByRole("button",{name:"继续换老师"}));
  await waitFor(()=>expect(businessRequest).toHaveBeenCalledWith("/commands/same-operation/continue","POST"));
  expect(await screen.findByText("平台仍不可用")).toBeTruthy();
  expect(waitForBusinessOperation).toHaveBeenCalledWith(operation.id,expect.any(Function));
  expect(vi.mocked(businessRequest).mock.calls.some(c=>c[0]==="/commands")).toBe(false);
});
it("S1: 相同失败提示的重复同步告警自动去重，仅显示一条",async()=>{
  vi.mocked(businessRequest).mockResolvedValue([
    {id:"op-1",type:"lesson.cancel",studentIds:["student"],status:"failed",retryable:true,message:"缺少外部课节映射，待核实取消结果"},
    {id:"op-2",type:"lesson.cancel",studentIds:["student"],status:"failed",retryable:true,message:"缺少外部课节映射，待核实取消结果"},
  ]);
  mount();
  expect(await screen.findAllByText("缺少外部课节映射，待核实取消结果")).toHaveLength(1);
});

it("G6: 仅展示当前课节或学员级同步告警，不串显同一学员其他课次的告警", async () => {
  vi.mocked(businessRequest).mockResolvedValue([
    { id: "op-bad", type: "lesson.cancel", studentIds: ["student"], lessonIds: ["l-bad"], status: "failed", retryable: true, message: "12-15 课节缺少外部映射" },
    { id: "op-ok", type: "lesson.cancel", studentIds: ["student"], lessonIds: ["l-ok"], status: "completed", retryable: false, message: "12-08 课节已同步" },
    { id: "op-student", type: "student.bindClassIn", studentIds: ["student"], lessonIds: [], status: "failed", retryable: true, message: "学员账号换绑待继续" },
  ]);

  const okView = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClassInOperationFeedback studentId="student" lessonId="l-ok" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("12-08 课节已同步")).toBeTruthy();
  expect(screen.getByText("学员账号换绑待继续")).toBeTruthy();
  expect(screen.queryByText("12-15 课节缺少外部映射")).toBeNull();
  okView.unmount();

  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ClassInOperationFeedback studentId="student" lessonId="l-bad" />
    </QueryClientProvider>,
  );
  expect(await screen.findByText("12-15 课节缺少外部映射")).toBeTruthy();
  expect(screen.getByText("学员账号换绑待继续")).toBeTruthy();
  expect(screen.queryByText("12-08 课节已同步")).toBeNull();
});

it("点击继续服务变更返回与失败卡片相同错误时不重复渲染两行告警", async () => {
  const lifecycleOp = {
    id: "op-refund-1",
    type: "student.lifecycle",
    studentIds: ["student"],
    status: "failed" as const,
    retryable: true,
    message: "1 节未来课程取消未完成，请核实",
  };
  vi.mocked(businessRequest).mockImplementation(async (_path, method) =>
    method === "POST" ? { operationId: lifecycleOp.id } : [lifecycleOp],
  );
  vi.mocked(waitForBusinessOperation).mockRejectedValue(
    new Error("1 节未来课程取消未完成，请核实"),
  );
  mount();
  fireEvent.click(await screen.findByRole("button", { name: "继续服务变更" }));
  await waitFor(() =>
    expect(businessRequest).toHaveBeenCalledWith(
      "/commands/op-refund-1/continue",
      "POST",
    ),
  );
  await waitFor(() =>
    expect(screen.getAllByText("1 节未来课程取消未完成，请核实")).toHaveLength(1),
  );
});
