import type {Scene} from './contracts';

type Clip={id:string;name:string;duration:number};
type Options={
  frame:(source:Scene,time:number,clip:string|undefined,profile:string)=>Scene;
  prepare?:(source:Scene,profile:string,signal:AbortSignal)=>Promise<void>;
  request:(scene:Scene)=>void;
  profile:()=>string;
  cpu:()=>boolean;
};
export class StudioTimeline{
  private source?:Scene;
  private clips:Clip[]=[];
  private raf=0;
  private time=0;
  private span=8;
  private epoch=0;
  private latest=-Infinity;
  private visibleClip?:string;
  private playing=false;
  private prep?:AbortController;
  private seconds:HTMLInputElement;
  private selection:HTMLSelectElement;
  private toggle:HTMLButtonElement;
  private meter:HTMLOutputElement;
  constructor(private host:HTMLElement,private opts:Options){
    host.innerHTML='<button id="timelinePlay" type="button">Play</button><label for="timelineClip">Clip</label><select id="timelineClip"></select><label class="sr-only" for="timelineSeek">Time</label><input id="timelineSeek" type="range" min="0" max="8" value="0" step="0.0333333333333333"><output id="timelineTime">0.00 s</output><button id="timelineReset" type="button" title="Return to the editable master pose">Reset</button>';
    this.toggle=host.querySelector('#timelinePlay')!;
    this.selection=host.querySelector('#timelineClip')!;
    this.seconds=host.querySelector('#timelineSeek')!;
    this.meter=host.querySelector('#timelineTime')!;
    this.toggle.onclick=()=>this.playing||this.prep?this.pause(false):void this.play();
    this.seconds.oninput=()=>{this.pause(false);this.time=Number(this.seconds.value);this.update();};
    this.selection.onchange=()=>{this.pause(false);this.visibleClip=this.selection.value||undefined;this.setSpan();this.time=0;this.update();};
    (host.querySelector('#timelineReset') as HTMLButtonElement).onclick=()=>this.pause(true);
    this.host.hidden=true;
  }
  set(source:Scene){
    if(this.source===source)return;
    this.pause(false);this.source=source; this.time=0;
    const a=source.metadata.animation as {clips?:Clip[];active?:string}|undefined;
    this.clips=(a?.clips??[]).filter(c=>c.duration>0).map(c=>({id:c.id,name:c.name,duration:c.duration}));
    this.visibleClip=this.clips.some(c=>c.id===a?.active)?a?.active:this.clips[0]?.id;
    this.selection.replaceChildren(...(this.clips.length?this.clips.map(c=>new Option(c.name,c.id)): [new Option('Harbour wind and water','')]));
    this.selection.value=this.visibleClip??'';
    this.setSpan();
    this.host.hidden=!this.clips.length&&!source.objects.some(o=>o.id==='weather.harbour');
    this.label();
  }
  private setSpan(){this.span=this.clips.find(c=>c.id===this.visibleClip)?.duration??8;this.seconds.max=String(this.span);}
  private label(){this.seconds.value=String(this.time);this.meter.value=this.time.toFixed(2)+' s';}
  private update(){
    if(!this.source||this.host.hidden)return;
    try{
      this.opts.request(this.opts.frame(this.source,this.time,this.visibleClip,this.opts.profile()));
      this.label();
    }catch(e){
      this.pause(false); this.meter.value='Preview unavailable'; this.meter.title=String(e);
    }
  }
  private async play(){
    if(!this.source||this.host.hidden)return;
    const controller=new AbortController();this.prep=controller;this.toggle.textContent='Cancel';this.meter.value='Preparing…';
    try{await this.opts.prepare?.(this.source,this.opts.profile(),controller.signal);}catch(e){if(!controller.signal.aborted){this.pause(false);this.meter.value='Preview unavailable';this.meter.title=String(e);}return;}
    if(this.prep!==controller||controller.signal.aborted)return;this.prep=undefined;
    if(this.time>=this.span-0.03)this.time=0;
    this.playing=true;this.toggle.textContent='Pause';
    this.epoch=performance.now()-this.time*1e3;this.latest=-Infinity;
    this.raf=requestAnimationFrame(this.tick);
  }
  private tick=(now:number)=>{
    if(!this.playing)return;
    const profile=this.opts.profile();
    const hz=this.opts.cpu()?5:profile==='Eco'?10:profile==='Maximum'?24:15;
    if(now-this.latest>=1000/hz){
      this.time=Math.min(this.span,(now-this.epoch)/1e3);
      this.latest=now;this.update();
    }
    if(this.time>=this.span){this.pause(false);return;}
    if(this.playing)this.raf=requestAnimationFrame(this.tick);
  };
  pause(reset:boolean){
    this.prep?.abort();this.prep=undefined;
    cancelAnimationFrame(this.raf);this.playing=false;this.toggle.textContent='Play';
    if(reset){this.time=0;this.label();if(this.source)this.opts.request(this.source);}
  }
}
