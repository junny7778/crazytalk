// @vitest-environment jsdom
import {afterEach,expect,it,vi} from "vitest";
import {cleanup,fireEvent,render,screen,waitFor,within} from "@testing-library/react";
import {ToastProvider,defaultAvatarSource} from "@crazytalk/ui";
import TeacherProfileCard,{clearTeacherCardCache,renderTeacherCard} from "./TeacherProfileCard";
const originalContext=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,"getContext")!;
const originalFonts=Object.getOwnPropertyDescriptor(document,"fonts");
const originalClipboardItem=Object.getOwnPropertyDescriptor(globalThis,"ClipboardItem");
const originalClipboard=Object.getOwnPropertyDescriptor(navigator,"clipboard");
afterEach(()=>{
  cleanup();
  clearTeacherCardCache();
  Object.defineProperty(HTMLCanvasElement.prototype,"getContext",originalContext);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  if(originalFonts)Object.defineProperty(document,"fonts",originalFonts);
  else Reflect.deleteProperty(document,"fonts");
  if(originalClipboardItem)Object.defineProperty(globalThis,"ClipboardItem",originalClipboardItem);
  else Reflect.deleteProperty(globalThis,"ClipboardItem");
  if(originalClipboard)Object.defineProperty(navigator,"clipboard",originalClipboard);
  else Reflect.deleteProperty(navigator,"clipboard");
});
function mockCanvasEnv(pngDataUrl="data:image/png;base64,iVBORw0KGgo=") {
  Object.defineProperty(document,"fonts",{configurable:true,value:{load:async()=>[],ready:Promise.resolve()}});
  vi.stubGlobal("Image",class {src="";width=200;height=200;crossOrigin="";decode(){return Promise.resolve();}});
  const drawImage=vi.fn();
  const ctx={save:vi.fn(),restore:vi.fn(),beginPath:vi.fn(),roundRect:vi.fn(),clip:vi.fn(),fill:vi.fn(),fillRect:vi.fn(),arc:vi.fn(),stroke:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),scale:vi.fn(),fillText:vi.fn(),drawImage,measureText:(text:string)=>({width:text.length*8})};
  Object.defineProperty(HTMLCanvasElement.prototype,"getContext",{configurable:true,value:vi.fn(()=>ctx)});
  vi.spyOn(HTMLCanvasElement.prototype,"toDataURL").mockReturnValue(pngDataUrl);
  return {drawImage,ctx};
}
it.each([undefined,"/avatars/avatar-2.webp","/uploads/teacher-avatar.webp"])("预览和复制使用老师头像 %s，去掉底部 logo 且未设置时与默认头像一致",async(photo)=>{
  const {drawImage,ctx}=mockCanvasEnv("data:image/png;base64,card");
  const fields={name:"老师验收d52394",specialties:"少儿",certificates:"",education:"",experience:"",message:""};
  expect(await renderTeacherCard(fields,photo)).toBe("data:image/png;base64,card");
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(drawImage.mock.calls.some((call)=>String(call[0].src).includes("/brand/logo.webp"))).toBe(false);
  expect(drawImage.mock.calls[1][0].src).toBe(photo || defaultAvatarSource(fields.name));
  expect(ctx.fillText.mock.calls.some(([text])=>text==="老")).toBe(false);
});
it("点击复制图片将 PNG 写入剪贴板并展示成功提示",async()=>{
  mockCanvasEnv();
  const write=vi.fn().mockResolvedValue(undefined);
  class MockClipboardItem {
    items:Record<string,Blob>;
    constructor(items:Record<string,Blob>){this.items=items;}
  }
  vi.stubGlobal("ClipboardItem",MockClipboardItem);
  Object.defineProperty(navigator,"clipboard",{configurable:true,value:{write}});
  const fields={name:"Miya",specialties:"少儿",certificates:"TEFL",education:"",experience:"",message:"耐心引导"};
  render(
    <ToastProvider>
      <TeacherProfileCard content={{title:"Miya · 老师简介",text:"",teacher:fields}} fields={fields} onClose={()=>{}}/>
    </ToastProvider>,
  );
  expect(screen.queryByRole("button",{name:"导出图片"})).toBeNull();
  const copyBtn=await screen.findByRole("button",{name:"复制图片"});
  await waitFor(()=>expect((copyBtn as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(copyBtn);
  await waitFor(()=>expect(write).toHaveBeenCalledTimes(1));
  const written=write.mock.calls[0][0] as MockClipboardItem[];
  expect(written).toHaveLength(1);
  expect(written[0].items["image/png"]).toBeInstanceOf(Blob);
  expect(written[0].items["image/png"].type).toBe("image/png");
  expect(await screen.findAllByText("图片已复制到剪贴板")).toHaveLength(1);
  expect(within(screen.getByRole("dialog")).queryByText("图片已复制到剪贴板")).toBeNull();
});
it("不支持剪贴板图片写入或权限失败时显示友好 toast 提示",async()=>{
  mockCanvasEnv();
  Reflect.deleteProperty(globalThis,"ClipboardItem");
  const fields={name:"Miya",specialties:"少儿",certificates:"",education:"",experience:"",message:""};
  render(
    <ToastProvider>
      <TeacherProfileCard content={{title:"Miya · 老师简介",text:"",teacher:fields}} fields={fields} onClose={()=>{}}/>
    </ToastProvider>,
  );
  const copyBtn=await screen.findByRole("button",{name:"复制图片"});
  await waitFor(()=>expect((copyBtn as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(copyBtn);
  expect(await screen.findByText(/不支持直接复制图片/)).toBeTruthy();
  expect(within(screen.getByRole("dialog")).queryByText(/不支持直接复制图片/)).toBeNull();
});
it("首次打开使用固定高度占位防跳动，再次打开同一老师直接命中缓存首帧出图",async()=>{
  const {drawImage}=mockCanvasEnv();
  const fields={name:"Miya",specialties:"少儿",certificates:"TEFL",education:"",experience:"",message:"耐心引导"};
  const first=render(
    <ToastProvider>
      <TeacherProfileCard content={{title:"Miya · 老师简介",text:"",teacher:fields}} fields={fields} onClose={()=>{}}/>
    </ToastProvider>,
  );
  expect(screen.getByRole("status").className).toContain("teacher-card-placeholder");
  const img=await screen.findByRole("img",{name:"老师简介卡预览"});
  expect(img.getAttribute("width")).toBe("600");
  expect(Number(img.getAttribute("height"))).toBeGreaterThan(400);
  expect(drawImage).toHaveBeenCalledTimes(2);
  first.unmount();

  render(
    <ToastProvider>
      <TeacherProfileCard content={{title:"Miya · 老师简介",text:"",teacher:fields}} fields={fields} onClose={()=>{}}/>
    </ToastProvider>,
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.getByRole("img",{name:"老师简介卡预览"})).toBeTruthy();
  expect(drawImage).toHaveBeenCalledTimes(2);
});
