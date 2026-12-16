import type {Args} from './contracts';
export type Call=(op:string,args?:Args)=>Promise<unknown>;
export const el=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export const value=(id:string)=>el<HTMLInputElement>(id).value;
export function number(id:string){const n=+value(id);if(value(id).trim()===''||!Number.isFinite(n))throw new Error('A numeric value is required.');return n;}
export const fmt=(n:number)=>Number.isFinite(n)?n.toLocaleString('en-US',{maximumFractionDigits:1}):'N/A';
export const uid=(kind:string)=>kind+'_'+crypto.randomUUID().slice(0,8);
export const esc=(v:unknown)=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
export const data=(id:string,text:unknown)=>{const node=el(id);if(node&&node.textContent!==String(text)) node.textContent=String(text);};
export const field=(label:string,id:string,v:unknown,type='text',extra='')=>'<label class="field">'+esc(label)+'<input type="'+type+'" id="'+id+'" value="'+esc(v)+'" '+extra+'></label>';
export const option=(k:string,label:string,selected=false)=>'<option value="'+esc(k)+'"'+(selected?' selected':'')+'>'+esc(label)+'</option>';
export const select=(label:string,id:string,opts:string)=>'<label class="field">'+esc(label)+'<select id="'+id+'">'+opts+'</select></label>';
export const bar=(key:string,v:unknown)=>'<div class="bar"><span>'+esc(key)+'</span><b>'+esc(v)+'</b></div>';
export const block=(name:string,html:string)=>'<section class="block">'+(name?'<h3>'+esc(name)+'</h3>':'')+html+'</section>';
export const button=(id:string,label:string,cls='secondary')=>'<button class="'+cls+'" id="'+id+'">'+esc(label)+'</button>';
export const hint=(text:string)=>'<p class="hint">'+esc(text)+'</p>';
const paths:Record<string,string>={
 folder:'M3 19V5h7l2 3h9v11zM3 11h18',down:'m6 9 6 6 6-6',right:'m9 6 6 6-6 6',
 save:'M4 4h12l4 4v12H4zM8 4v6h8V4M8 20v-6h8v6',
 undo:'M4 10h10a6 6 0 0 1 0 12M10 4l-6 6 6 6',redo:'M20 10H10a6 6 0 0 0 0 12M14 4l6 6-6 6',
 terminal:'m4 6 6 6-6 6M12 18h9',gauge:'M3 18a10 10 0 1 1 18 0H3M12 15l5-7',
 export:'M4 13v7h16v-7M12 14V3M7 8l5-5 5 5',import:'M4 13v7h16v-7M12 2v12M7 9l5 5 5-5',
 plus:'M5 12h14M12 5v14',close:'M6 6l12 12m-12 0L18 6',check:'m4 13 5 5L20 6',
 search:'M16 9a7 7 0 1 1-14 0 7 7 0 0 1 14 0M14 14l7 7',cursor:'M5 3l15 10-8 1-4 7z',
 move:'M12 2v20M2 12h20M9 5l3-3 3 3m0 14-3 3-3-3M5 9l-3 3 3 3M19 9l3 3-3 3',
 rotate:'M20 10a8 8 0 1 1-2-4l2 4m0-6v6h-6',scale:'M13 3h8v8M10 14 21 3M5 8H3v13h13v-2',
 box:'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10',
 focus:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
 camera:'M2 8h5l2-3h6l2 3h5v11H2zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
 history:'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 6v6l3 2',
 layers:'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
 light:'M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
 eye:'M2 12q10-15 20 0-10 15-20 0zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',hidden:'M3 3l18 18M2 12q4-5 6-5m5-1q4 0 9 6l-3 3M2 12q6 8 13 5',
 help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 5 2l-2 2v1M12 17h.1'
};
export function icon(name:string){return '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="'+(paths[name]||paths.box)+'"/></svg>';}
export function icons(){for(const i of document.querySelectorAll<HTMLElement>('[data-i]'))i.innerHTML=icon(i.dataset.i!);}
let timer:number;
export function notify(message:string,error=false){
  if(error&&el<HTMLDialogElement>('panel').open) {const problem=el('dialogError');problem.hidden=false;problem.textContent=message;return;}
  const n=el('notice');n.textContent=message;n.classList.toggle('error',error);n.hidden=false;
  clearTimeout(timer);timer=window.setTimeout(()=>{n.hidden=true;},error?8000:3200);
}
export function trap(action:()=>unknown){return ()=>{Promise.resolve().then(action).catch(e=>notify(e.message??String(e),true));};}
export function click(id:string,action:()=>unknown){el(id).onclick=trap(action);}
export function panel(title:string,html:string,tag='') {
  const d=el<HTMLDialogElement>('panel');data('panelTitle',title);d.dataset.tag=tag;
  el('content').innerHTML=html+'<p id="dialogError" role="alert" hidden></p>';
  if(!d.open)d.showModal();
  d.scrollTop=0;
}
export function close(){el<HTMLDialogElement>('panel').close();}
export function describe(title:string,result:unknown) {
  panel(title,'<pre id="details"></pre>');data('details',JSON.stringify(result,null,2).slice(0,32000));
}
export function download(name:string,uri:string){
  const a=document.createElement('a');a.download=name;a.href=uri;a.click();
}
