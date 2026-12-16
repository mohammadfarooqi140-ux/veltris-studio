import {availableParallelism,cpus,freemem,totalmem,platform,release,arch} from "node:os";
import {statfsSync} from "node:fs";
import {MB,check,inRange,only,record} from "./profiles";

const memoryMB=(n:number)=>Math.round(n/MB);
const cpuTicks=()=>{
  let total=0,idle=0;
  for (const {times:t} of cpus()) {
    total+=t.user+t.nice+t.sys+t.idle+t.irq;
    idle+=t.idle;
  }
  return {total,idle};
};
function disk(path:string) {
  try { const d=statfsSync(path); return Math.floor(d.bavail*d.bsize/MB); } catch { return null; }
}
const percent=(n:number)=>Math.max(0,Math.min(100,Math.round(n*1000)/10));
export class Monitor {
  readonly hardware={cpu:cpus()[0]?.model.trim()||"unknown",cores:availableParallelism(),
    totalMB:memoryMB(totalmem()),os:[platform(),release(),arch()].join(" "),bun:Bun.version,
    gpuMemoryMB:null,workerTransport:"local stdio",remoteWorkers:0};
  private last=performance.now();
  private ticks=cpuTicks();
  private processTick=process.cpuUsage();
  private systemPct:number|null=null;
  private processPct:number|null=null;
  private peak=0;
  private free:number|null;
  private diskAt=performance.now();
  constructor(private diskPath:string) { this.free=disk(this.diskPath); }
  read() {
    const now=performance.now();
    if(now-this.last>=500) {
      const t=cpuTicks(),p=process.cpuUsage(),dt=t.total-this.ticks.total;
      this.systemPct=dt>0?percent(1-(t.idle-this.ticks.idle)/dt):null;
      this.processPct=percent((p.user+p.system-this.processTick.user-this.processTick.system)/
        ((now-this.last)*1000*this.hardware.cores));
      this.ticks=t;this.processTick=p;this.last=now;
    }
    if(now-this.diskAt>=10000){this.free=disk(this.diskPath);this.diskAt=now;}
    const rssMB=memoryMB(process.memoryUsage().rss);
    this.peak=Math.max(this.peak,rssMB);
    return {availableMB:memoryMB(freemem()),rssMB,peakSampledMB:this.peak,diskFreeMB:this.free,
      processCPU:this.processPct,cpuPercent:this.systemPct,
      totalMB:this.hardware.totalMB,cores:this.hardware.cores};
  }
}
export type Sample={
  fps?:number;frameMs?:number;triangles?:number;objects?:number;textureBytes?:number;
  geometryBytes?:number;renderer?:string;backend?:string;interacting?:boolean;
  maxTextureSize?:number;drawCalls?:number;gpuBudgetMB?:number;
};
export function sampleOf(v:unknown):Sample {
  record(v);only(v,["fps","frameMs","triangles","objects","textureBytes","geometryBytes",
    "renderer","backend","interacting","drawCalls","maxTextureSize","gpuBudgetMB"]);
  for(const [k,n] of Object.entries(v)) {
    check(k==="renderer"||k==="backend" ? typeof n==="string" && n.length<=256
      : k==="interacting" ? typeof n==="boolean"
      : inRange(n,0,2**44,false),"Invalid sample: "+k);
  }
  return {...v} as Sample;
}
