// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {act,cleanup,fireEvent,render,screen,waitFor} from "@testing-library/react";
import {MemoryRouter} from "react-router-dom";
import {ToastProvider} from "@crazytalk/ui";
import {createSeed} from "../../../../packages/shared/src/seed";
import {StudentActionModal} from "./StudentActions";
const hooks=vi.hoisted(()=>({useDemo:vi.fn()}));
vi.mock("@crazytalk/shared/react",()=>({businessMode:()=>true,businessRequest:vi.fn(),useDemo:hooks.useDemo}));
afterEach(()=>{cleanup();vi.resetAllMocks();});
it("换师等待真实提交结果，失败保留原因；处理中可关闭，迟到结果不再关闭新页面",async()=>{
  const data=createSeed();const student=data.students[0];
  // V3：需先清空原老师名下未开始课程后，换老师弹窗才开放提交
  data.lessons=data.lessons.map((l)=>l.studentId===student.id && l.teacherId===student.teacherId && l.status==="未开始" ? {...l, status:"已取消" as const} : l);
  let reject:(reason:Error)=>void=()=>{};
  let resolve:(value:{message:string;data:typeof data})=>void=()=>{};
  const execute=vi.fn(()=>new Promise<{message:string;data:typeof data}>((yes,no)=>{resolve=yes;reject=no;}));
  hooks.useDemo.mockReturnValue({data,can:()=>true,act:execute});
  const close=vi.fn();
  const view=render(<MemoryRouter><ToastProvider><StudentActionModal student={student} action="changeTeacher" onClose={close}/></ToastProvider></MemoryRouter>);
  fireEvent.change(screen.getByLabelText(/备注 \/ 原因/),{target:{value:"更换适合的老师"}});
  fireEvent.click(screen.getByRole("checkbox"));
  fireEvent.click(screen.getByRole("button",{name:"确认保存"}));
  const loading=await screen.findByRole("button",{name:"正在解除排课关系"});
  expect(loading.hasAttribute("disabled")).toBe(true);expect(loading.querySelector(".spin")).toBeTruthy();
  expect(close).not.toHaveBeenCalled();fireEvent.click(loading);expect(execute).toHaveBeenCalledTimes(1);
  await act(async()=>reject(new Error("原老师部分课程尚未取消")));
  expect(await screen.findByRole("alert")).toHaveProperty("textContent","原老师部分课程尚未取消");
  expect(screen.getByLabelText(/备注 \/ 原因/)).toHaveProperty("value","更换适合的老师");
  fireEvent.click(screen.getByRole("button",{name:"确认保存"}));
  await screen.findByRole("button",{name:"正在解除排课关系"});
  fireEvent.click(screen.getAllByRole("button",{name:"关闭"})[0]);
  expect(close).toHaveBeenCalledTimes(1);view.unmount();
  await act(async()=>resolve({message:"原预约已全部取消",data}));
  await waitFor(()=>expect(close).toHaveBeenCalledTimes(1));
});
