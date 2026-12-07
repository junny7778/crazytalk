import { useEffect, useState } from "react";
import { Button, Modal, defaultAvatarSource, tokens, useToast } from "@crazytalk/ui";
import type { ProfileCardContent, TeacherCardFields } from "../../../../packages/shared/src/profileCards";
import { useTeacherMediaSource } from "../lib/demoTeacherMedia";

const labels: {key:keyof TeacherCardFields;label:string}[] = [
  {key:"name",label:"老师姓名"},{key:"specialties",label:"教学专长"},{key:"certificates",label:"资质认证"},
  {key:"education",label:"教育背景"},{key:"experience",label:"教学经验"},{key:"message",label:"教师寄语与教学特色"},
];
const font='"HarmonyOS Sans SC", Inter, sans-serif';
type RenderedCard = { url: string; width: number; height: number };
const CARD_CACHE_LIMIT = 20;
let bannerCache: Promise<HTMLImageElement> | null = null;
const cardCache = new Map<string, RenderedCard>();

export function clearTeacherCardCache() {
  bannerCache = null;
  cardCache.clear();
}

async function loadImage(source:string) {
  const image=new Image();image.crossOrigin="anonymous";image.src=source;await image.decode();return image;
}
function loadBanner() {
  if (!bannerCache) {
    bannerCache = loadImage("/brand/teacher-card-mountains.webp").catch((cause) => {
      bannerCache = null;
      throw cause;
    });
  }
  return bannerCache;
}
function dataUrlToPngBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(",");
  const base64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: "image/png" });
}
async function renderTeacherCardWithSize(fields:TeacherCardFields,photoSource:string | undefined): Promise<RenderedCard> {
  await Promise.all([document.fonts.load(`400 14px ${font}`),document.fonts.load(`500 16px ${font}`),document.fonts.load(`600 24px ${font}`)]);
  await document.fonts.ready;
  const [banner,photo]=await Promise.all([loadBanner(),loadImage(photoSource || defaultAvatarSource(fields.name))]);
  const canvas=document.createElement("canvas");
  const ctx=canvas.getContext("2d")!;
  function wrap(text:string,width:number,size:number,weight:number) {
    ctx.font=`${weight} ${size}px ${font}`;
    const lines:string[]=[];
    for(const paragraph of text.split("\n")) {
      let line="";
      for(const token of paragraph.match(/[A-Za-z0-9]+|\s+|[^A-Za-z0-9\s]/gu) || []) {
        if(line && ctx.measureText(line+token).width>width){lines.push(line.trimEnd());line="";}
        for(const char of token) {
          if(!line && /\s/.test(char)) continue;
          if(line && ctx.measureText(line+char).width>width){lines.push(line);line="";}
          line+=char;
        }
      }
      lines.push(line);
    }
    return lines;
  }
  const nameLines=wrap(fields.name,504,24,600);
  const rows=labels.slice(1,5).filter(({key})=>fields[key].trim()).map(({key,label})=>({label,lines:wrap(fields[key],408,14,400)}));
  const message=fields.message.trim() ? wrap(fields.message,504,14,400) : [];
  const bodyTop=282+nameLines.length*34;
  const rowsHeight=rows.reduce((height,row)=>height+Math.max(26,row.lines.length*24)+16,0);
  const height=bodyTop+rowsHeight+(message.length ? 68+message.length*24+56 : 40);
  canvas.width=1200;canvas.height=Math.ceil(height*2);ctx.scale(2,2);
  ctx.save();ctx.beginPath();ctx.roundRect(16,16,568,height-32,24);
  ctx.shadowColor=tokens.canvasShadow;ctx.shadowBlur=16;ctx.shadowOffsetY=4;
  ctx.fillStyle=tokens.white;ctx.fill();ctx.restore();
  ctx.save();ctx.beginPath();ctx.roundRect(16,16,568,height-32,24);ctx.clip();ctx.fillStyle=tokens.white;ctx.fillRect(16,16,568,height-32);
  const cropHeight=banner.width*170/568;
  ctx.drawImage(banner,0,(banner.height-cropHeight)/2,banner.width,cropHeight,16,16,568,170);
  ctx.restore();
  ctx.save();ctx.beginPath();ctx.arc(112,186,66,0,Math.PI*2);ctx.fillStyle=tokens.white;ctx.fill();ctx.beginPath();ctx.arc(112,186,62,0,Math.PI*2);ctx.clip();
  const side=Math.min(photo.width,photo.height);ctx.drawImage(photo,(photo.width-side)/2,(photo.height-side)/2,side,side,50,124,124,124);
  ctx.restore();ctx.textAlign="left";ctx.textBaseline="top";
  function text(lines:string[],x:number,y:number,size:number,weight:number,lineHeight:number){ctx.font=`${weight} ${size}px ${font}`;ctx.fillStyle=tokens.gray[800];lines.forEach((line,i)=>ctx.fillText(line,x,y+i*lineHeight));}
  text(nameLines,48,266,24,600,34);
  let y=bodyTop;
  for(const row of rows){text([row.label],48,y,16,500,26);text(row.lines,144,y+1,14,400,24);y+=Math.max(26,row.lines.length*24)+16;}
  if(message.length){y+=8;ctx.strokeStyle=tokens.canvasBorder;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(48,y);ctx.lineTo(552,y);ctx.stroke();y+=24;text(["教师寄语与教学特色"],48,y,16,500,26);y+=36;text(message,48,y,14,400,24);y+=message.length*24;}
  ctx.beginPath();ctx.roundRect(16,16,568,height-32,24);ctx.strokeStyle=tokens.canvasBorder;ctx.lineWidth=1;ctx.stroke();
  return { url: canvas.toDataURL("image/png"), width: 600, height: Math.ceil(height) };
}
export async function renderTeacherCard(fields:TeacherCardFields,photoSource:string | undefined) {
  return (await renderTeacherCardWithSize(fields, photoSource)).url;
}

export default function TeacherProfileCard({content,fields,onClose}:{content:ProfileCardContent;fields:TeacherCardFields;onClose:()=>void}) {
  const toast = useToast();
  const photo=useTeacherMediaSource(content.photo || "");
  const readyToRender = !content.photo || Boolean(photo);
  const cacheKey = readyToRender ? JSON.stringify([fields, photo || ""]) : "";
  const [rendered,setRendered]=useState<RenderedCard | null>(() => (cacheKey ? cardCache.get(cacheKey) ?? null : null));
  const [error,setError]=useState("");
  const [copying,setCopying]=useState(false);
  useEffect(()=>{
    let active=true;
    if (!readyToRender) return;
    const hit = cardCache.get(cacheKey);
    if (hit) {
      setRendered(hit);
      setError("");
      return;
    }
    setRendered(null);
    setError("");
    renderTeacherCardWithSize(fields,photo).then(result=>{
      if (cardCache.size >= CARD_CACHE_LIMIT) {
        const oldestKey = cardCache.keys().next().value;
        if (oldestKey !== undefined) cardCache.delete(oldestKey);
      }
      cardCache.set(cacheKey, result);
      if(active)setRendered(result);
    }).catch(()=>{if(active)setError("图片生成失败，请检查头像或图片资源后重新打开。");});
    return ()=>{active=false;};
  },[fields,photo,readyToRender,cacheKey]);
  const image = rendered?.url ?? "";
  async function copyImage() {
    if (!image || copying) return;
    setCopying(true);
    try {
      if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) {
        toast("当前浏览器或非 HTTPS 环境不支持直接复制图片，请右键图片选择“复制图片”。", { tone: "error" });
        return;
      }
      const blob = dataUrlToPngBlob(image);
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      toast("图片已复制到剪贴板");
    } catch {
      toast("复制图片失败，请右键图片选择“复制图片”或检查剪贴板权限。", { tone: "error" });
    } finally {
      setCopying(false);
    }
  }
  return <Modal open title={content.title} width={700} onClose={onClose} footer={<><Button onClick={onClose}>关闭</Button><Button variant="primary" loading={copying} disabled={!image || copying} onClick={copyImage}>复制图片</Button></>}>
    <div className="profile-card-layout">
      <div className="teacher-card-stage">
        {error ? <p role="alert">{error}</p> : rendered ? <img className="teacher-card-image" src={rendered.url} width={rendered.width} height={rendered.height} alt="老师简介卡预览"/> : <div className="teacher-card-placeholder" role="status"><span>正在生成简介卡…</span></div>}
      </div>
    </div>
  </Modal>;
}
