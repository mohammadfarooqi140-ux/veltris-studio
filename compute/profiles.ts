/** Targets are upper bounds. Preview reductions do not rewrite scene data. */
export const modes = ["Eco","Balanced","Maximum","Distributed","Custom"] as const;
export type Mode = typeof modes[number];
export type Quality = "draft" | "standard" | "high";
export interface Policy {
  maxHeight: number; renderScale: number; fps: number; maxTriangles: number;
  textureSize: number; gpu:"cpu"|"integrated";
  workers:number; backgroundJobs:number; memoryMB:number; cacheMB:number; diskMB:number;
  renderingQuality:Quality; simulationQuality:Quality; allowWorker:boolean; adaptive:boolean;
}
export type Settings = Partial<Policy>;
export const MB = 1048576;
export class ComputeError extends Error {
  constructor(public readonly code:string, message:string) { super(message); this.name="ComputeError"; }
}
export function check(condition:unknown, message:string,code="INVALID_ARGUMENT"):asserts condition {
  if (!condition) throw new ComputeError(code,message);
}
export function record(value:unknown):asserts value is Record<string,unknown> {
  check(!!value && typeof value==="object" && !Array.isArray(value) &&
    (Object.getPrototypeOf(value)===Object.prototype || Object.getPrototypeOf(value)===null),"Expected a JSON object");
}
export function only(o:Record<string,unknown>, fields:readonly string[]) {
  for (const key of Object.keys(o)) check(fields.includes(key),"Unknown parameter: " + key.slice(0,60));
}
export function modeOf(m:unknown):Mode {
  const mode=modes.find(x=>typeof m==="string" && m.toLowerCase()===x.toLowerCase());
  check(mode,"Expected Eco, Balanced, Maximum, Distributed or Custom");
  return mode;
}
export function inRange(v:unknown,min:number,max:number,integer=true):v is number {
  return typeof v==="number" && Number.isFinite(v) && v>=min && v<=max && (!integer || Number.isInteger(v));
}
const ranges:Partial<Record<keyof Policy,readonly [number,number]>> = {
  maxHeight:[180,4320],renderScale:[.25,2],fps:[5,144],maxTriangles:[100,10000000],
  textureSize:[32,4096],workers:[1,16],backgroundJobs:[1,16],memoryMB:[128,32768],
  cacheMB:[0,4096],diskMB:[0,8192],
};
export function settingsOf(input:unknown):Settings {
  record(input);
  const result:Settings={};
  for (const [k,v] of Object.entries(input)) {
    const bounds=Object.hasOwn(ranges,k)?ranges[k as keyof Policy]:undefined;
    const ok=bounds ? inRange(v,bounds[0],bounds[1],k!=="renderScale")
      : k==="gpu" ? v==="cpu" || v==="integrated"
      : k==="allowWorker" || k==="adaptive" ? typeof v==="boolean"
      : k==="simulationQuality" || k==="renderingQuality" ? v==="draft"||v==="standard"||v==="high"
      : false;
    check(ok,"Invalid computation setting: "+k.slice(0,60));
    Object.assign(result,{[k]:v});
  }
  return result;
}
const eco:Policy={maxHeight:720,renderScale:.8,fps:30,textureSize:512,maxTriangles:120000,workers:1,
  backgroundJobs:1,memoryMB:768,cacheMB:48,diskMB:96,gpu:"integrated",renderingQuality:"draft",
  simulationQuality:"draft",adaptive:false,allowWorker:false};
const balanced:Policy={...eco,maxHeight:900,renderScale:1,fps:45,textureSize:1024,maxTriangles:350000,
  workers:2,backgroundJobs:2,memoryMB:1536,cacheMB:128,diskMB:256,renderingQuality:"standard",
  simulationQuality:"standard",adaptive:true};
const presets:Record<Mode,Policy>={
  Eco:eco,Balanced:balanced,
  Maximum:{...balanced,maxHeight:2160,fps:60,textureSize:4096,maxTriangles:1500000,
    workers:8,backgroundJobs:6,memoryMB:4096,cacheMB:384,diskMB:768,renderingQuality:"high",
    simulationQuality:"high",adaptive:false},
  Distributed:{...eco,allowWorker:true,renderingQuality:"standard",textureSize:1024},
  Custom:{...balanced,adaptive:false},
};
export type Pressure="normal"|"elevated"|"critical";
export interface Resources {cores:number;totalMB:number;availableMB:number;diskFreeMB:number|null;rssMB:number}
export function pressure(r:Resources):Pressure {
  if (r.availableMB<Math.max(384,r.totalMB*.045)) return "critical";
  if (r.availableMB<Math.max(1024,r.totalMB*.11)) return "elevated";
  return "normal";
}
/** Budget pressure is immediate. Frame-rate changes otherwise need runs of consistent samples. */
export class Adaptive {
  private bad=0; private good=0;
  private lastChange=-Infinity;
  level=0;
  update(expensive:boolean,healthy:boolean,now:number) {
    this.bad=expensive?this.bad+1:0;
    this.good=!expensive && healthy?this.good+1:0;
    if (now-this.lastChange<2500) return;
    const next=this.bad>=3?Math.min(2,this.level+1):this.good>=8?Math.max(-1,this.level-1):this.level;
    if(next!==this.level){this.level=next;this.lastChange=now;this.bad=this.good=0;}
  }
}
export function policyFor(m:Mode,custom:Settings,r:Resources,level=0):Policy {
  const p={...presets[m],...custom};
  // Separate the number of jobs from hardware CPU count. Reserve a core for navigation.
  p.workers=Math.max(1,Math.min(p.workers,r.cores-1,Math.floor(r.availableMB/192)));
  p.memoryMB=Math.min(p.memoryMB,Math.max(128, Math.floor(r.totalMB*.45)),Math.max(128,Math.floor(r.availableMB*.5)));
  p.cacheMB=Math.min(p.cacheMB,Math.floor(p.memoryMB/3));
  p.diskMB=Math.min(p.diskMB,Math.max(0,Math.floor((r.diskFreeMB??0)-1024)));
  const stress=pressure(r);
  const l=Math.max(stress==="critical"?2:stress==="elevated"?1:-1,p.adaptive?level:0);
  if(l>0) {
    const factor=l===1?.75:.5;
    p.renderScale=Math.max(.25,p.renderScale*factor);
    p.maxHeight=Math.max(180,Math.floor(p.maxHeight*factor));
    p.fps=Math.min(p.fps,l===1?30:20);
    p.textureSize=Math.max(32,Math.floor(p.textureSize/(1<<l)));
    p.maxTriangles=Math.max(100,Math.floor(p.maxTriangles/(1<<l)));
    p.renderingQuality="draft"; p.workers=1;
    p.cacheMB=Math.floor(p.cacheMB/(1<<l));
  } else if(l<0 && m==="Balanced") {
    p.maxHeight=Math.max(1080,p.maxHeight);
    p.maxTriangles=Math.max(600000,p.maxTriangles);
    p.textureSize=Math.max(2048,p.textureSize);
  }
  if(stress==="critical"){p.cacheMB=0; p.diskMB=0;}
  p.backgroundJobs=Math.min(p.workers,p.backgroundJobs);
  return p;
}
