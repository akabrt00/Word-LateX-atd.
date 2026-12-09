import { invoke } from "@tauri-apps/api/core";
import { request, isCurrent, applyHybridEdit, type HybridContext as Context, type Projection as Analysis } from "./hybrid-transaction";
import Cropper from "cropperjs";
import "cropperjs/dist/cropper.css";
import "./hybrid-lab.css";
import { type SourceEdit } from "./document-core";
import { view } from "./editor";
import { labDocument } from "./project";
import { setStatus } from "./core";

type Crop = { x:number; y:number; width:number; height:number };
const node = <T extends HTMLElement>(id:string) => document.getElementById(id) as T;
const fields = ["x","y","width","height"] as const;

export function initHybridLab() {
  const dialog=node<HTMLDialogElement>("hybrid-dialog");
  const picker=node<HTMLSelectElement>("hybrid-list");
  const preview=node<HTMLImageElement>("hybrid-png");
  const message=node("hybrid-message");
  const apply=node<HTMLButtonElement>("hybrid-apply");
  const input=(key:typeof fields[number])=>node<HTMLInputElement>("hybrid-"+key);
  let analysis:Analysis|undefined, snapshot:Context|undefined, cropper:Cropper|undefined;
  let url="", generation=0, busy=false, ready=false, initial:Crop|undefined;
  const selected=()=>analysis?.images[Number(picker.value)];
  const tell=(text:string)=>{message.textContent=text;};
  function revoke(){
    ready=false;initial=undefined;
    cropper?.destroy();cropper=undefined;
    if(url){URL.revokeObjectURL(url);url="";}
    preview.removeAttribute("src");
  }
  function select(){
    revoke();
    const item=selected(), info=analysis;
    apply.disabled=true;
    for(const key of fields){input(key).disabled=true;input(key).value="";}
    if(!item||!info){tell("V otevřené kapitole není podporovaný obrázek.");return;}
    url=URL.createObjectURL(new Blob([Uint8Array.from(info.png)],{type:"image/png"}));
    preview.src=url;
    if (item.reason){tell(item.reason);return;}
    const [l,b,r,t]=item.margins;
    const sx=240/info.widthBp, sy=160/info.heightBp;
    initial={x:l*sx,y:t*sy,width:240-(l+r)*sx,height:160-(b+t)*sy};
    tell("Upravte výřez úchyty nebo rozměry v pixelech.");
    cropper=new Cropper(preview,{
      viewMode:1,dragMode:"crop",zoomable:false,rotatable:false,scalable:false,data:initial,
      ready(){
        ready=true;apply.disabled=false;
        for(const key of fields) input(key).disabled=false;
      },
      crop(e){ for(const key of fields) input(key).value=String(Math.round(e.detail[key]*100)/100); },
    });
  }
  for(const key of fields) input(key).onchange=()=>{
    if (ready&&fields.every(k=>input(k).value!=="")) cropper?.setData({
      x:input("x").valueAsNumber,y:input("y").valueAsNumber,
      width:input("width").valueAsNumber,height:input("height").valueAsNumber
    });
  };
  picker.onchange=select;
  dialog.addEventListener("close",()=>{generation++;busy=false;picker.disabled=false;revoke();});
  node("hybrid-close").onclick=()=>dialog.close();
  async function openCrop(preferred?:number){
    if(dialog.open) return;
    revoke();
    snapshot=labDocument()??undefined;analysis=undefined;
    picker.replaceChildren(); apply.disabled=true;
    tell("Načítám aktuální zdroj…");dialog.show();
    const ticket=++generation;
    const captured=snapshot;
    if(!captured){tell("Otevřete chapter.tex ze schválené testovací kopie.");return;}
    try {
      const start=performance.now();
      const info=await invoke<Analysis>("lab_analyze",{context:request(captured)});
      if(ticket!==generation)return;
      dialog.dataset.ipcMs=String(performance.now()-start);
      dialog.dataset.parseMs=String(info.parseMs);
      if(!isCurrent(captured))throw Error("Konflikt: editor byl mezitím změněn.");
      analysis=info;
      picker.replaceChildren(...info.images.map((img)=>new Option(
        "Obrázek "+(img.id+1)+" · grid.png"+(img.reason?" (jen pro čtení)":""),String(img.id))));
      if(preferred!==undefined && info.images[preferred]) picker.value=String(preferred);
      select();
    } catch(error) {if(ticket===generation)tell(String(error));}
  }
  node("btn-hybrid").onclick=()=>void openCrop();
  document.addEventListener("lab-crop",e=>void openCrop((e as CustomEvent<number>).detail));
  apply.onclick=async()=>{
    const captured=snapshot, info=analysis, image=selected(), base=initial;
    if(!captured||!info||!image||!base||!ready||busy||!cropper)return;
    if(!isCurrent(captured)){tell("Konflikt: změnil se zdroj nebo aktivní dokument.");return;}
    const data=cropper.getData();
    if(fields.every(k=>Math.abs(data[k]-base[k])<0.08)){dialog.close();view.focus();return;}
    const clamp=(n:number,max:number)=>Math.max(0,Math.min(max,Math.round(n*1000)/1000));
    const x=clamp(data.x,240), y=clamp(data.y,160);
    const crop:Crop={x,y,width:clamp(data.x+data.width,240)-x,height:clamp(data.y+data.height,160)-y};
    const ticket=generation;
    busy=true;apply.disabled=true;picker.disabled=true;
    try{
      const edit=await invoke<SourceEdit|null>("lab_crop",{
        context:request(captured),bufferRevision:info.bufferRevision,id:image.id,crop
      });
      if(ticket!==generation||!dialog.open)return;
      if(!isCurrent(captured))throw Error("Konflikt: změnil se zdroj nebo aktivní dokument.");
      if(edit){
        const start=performance.now();
        if(applyHybridEdit(captured,edit)) {
          dialog.dataset.dispatchMs=String(performance.now()-start);
          setStatus("Ořez připraven ve zdroji. Změny uložte a překompilujte.","ok");
        }
      }
      dialog.close();view.focus();
    }catch(e){if(ticket===generation)tell(String(e));}
    finally{if(ticket===generation){busy=false;apply.disabled=!ready;picker.disabled=false;}}
  };
}


