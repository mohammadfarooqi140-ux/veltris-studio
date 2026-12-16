import * as T from 'three'
import {applyTransform,readTransform} from './mesh'
import type {Tool,Transform} from './contracts'
import type {Stage} from './stage'
type Vector=T.Vector2
type Axis='x'|'y'|'z'
type Handle={axis:Axis;g:SVGGElement;line:SVGLineElement;tip:SVGCircleElement;label:SVGTextElement;delta:Vector;units:number}
type Drag={active:Handle;id:string;node:T.Object3D;before:Transform;x:number;y:number;pointer:number;distance:number;delta:Vector;units:number}
const svg=<T extends keyof SVGElementTagNameMap>(tag:T)=>document.createElementNS('http://www.w3.org/2000/svg',tag)
const axes:Axis[]=['x','y','z']
const colors=['#ff7263','#72dba3','#67adff']
const segments=[[0,1],[1,3],[3,2],[2,0],[4,5],[5,7],[7,6],[6,4],[0,4],[1,5],[2,6],[3,7]]
const fixed=(n:number)=>n.toFixed(2)
export class Gizmo {
  private overlay=svg('svg')
  private outline=svg('path')
  private axes:Handle[]=[]
  private drag:Drag|null=null
  private current:string|null=null
  tool:Tool='none'
  constructor(container:HTMLElement,private stage:Stage,private request:()=>void,
    private onCommit:(id:string,t:Transform)=>void){
    this.overlay.style.cssText='pointer-events:none;position:absolute;inset:0;display:block;width:100%;height:100%;overflow:hidden;touch-action:none'
    this.overlay.setAttribute('aria-hidden','true')
    this.outline.setAttribute('stroke','#ffa849');this.outline.setAttribute('stroke-width','1.25')
    this.outline.setAttribute('stroke-opacity','.87');this.outline.setAttribute('fill','none')
    this.overlay.append(this.outline)
    for(let i=0;i<3;i++){
      const g=svg('g'),line=svg('line'),tip=svg('circle'),label=svg('text')
      g.setAttribute('data-axis',axes[i]);g.style.cssText='pointer-events:all;cursor:grab;touch-action:none'
      line.setAttribute('stroke',colors[i]);line.setAttribute('stroke-width','3')
      tip.setAttribute('fill',colors[i]);tip.setAttribute('r','9');tip.setAttribute('stroke','#162438')
      label.textContent=axes[i].toUpperCase()
      label.style.cssText='font:700 10px system-ui;text-anchor:middle;fill:#141f2b;pointer-events:none'
      const handle={axis:axes[i],g,line,tip,label,delta:new T.Vector2(),units:1}
      g.append(line,tip,label);this.axes.push(handle);this.overlay.append(g)
      g.addEventListener('pointerdown',event=>this.start(handle,event))
    }
    this.overlay.addEventListener('pointermove',e=>this.move(e))
    this.overlay.addEventListener('pointerup',e=>{if(this.drag?.pointer===e.pointerId)this.finish(true)})
    this.overlay.addEventListener('pointercancel',()=>this.finish(false))
    this.overlay.addEventListener('lostpointercapture',()=>this.finish(false))
    container.appendChild(this.overlay)
    window.addEventListener('keydown',this.key)
  }
  private key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&this.drag){e.preventDefault();this.finish(false)}}
  private start(active:Handle,e:PointerEvent){
    if(this.drag||!this.current||e.button!==0||this.tool==='none')return
    const node=this.stage.nodes.get(this.current)
    if(!node||this.stage.objects.get(this.current)?.locked)return
    e.stopPropagation();e.preventDefault()
    this.drag={active,node,id:this.current,before:readTransform(node),x:e.clientX,y:e.clientY,pointer:e.pointerId,distance:0,delta:active.delta.clone(),units:active.units}
    this.overlay.setPointerCapture(e.pointerId)
  }
  private move(e:PointerEvent){
    const d=this.drag
    if(!d||e.pointerId!==d.pointer)return
    const a=d.active.axis,i=axes.indexOf(a)
    let scalar=(e.clientX-d.x)*d.delta.x+(e.clientY-d.y)*d.delta.y
    if(e.shiftKey)scalar*=.1
    d.distance=scalar
    const snap=(value:number,step:number)=>e.ctrlKey?Math.round(value/step)*step:value
    if(this.tool==='translate')d.node.position[a]=d.before.position[i]+snap(scalar*d.units,.25)
    if(this.tool==='rotate')d.node.rotation[a]=d.before.rotation[i]+snap(scalar*Math.PI/180,Math.PI/12)
    if(this.tool==='scale')d.node.scale[a]=d.before.scale[i]*Math.max(.01,snap(Math.exp(T.MathUtils.clamp(scalar/115,-4,4)),.1))
    this.request()
  }
  finish(commit=false){
    const d=this.drag
    if(!d)return
    this.drag=null
    if(this.overlay.hasPointerCapture(d.pointer))this.overlay.releasePointerCapture(d.pointer)
    if(commit&&Math.abs(d.distance)>.01)this.onCommit(d.id,readTransform(d.node))
    else {applyTransform(d.node,d.before);this.request()}
  }
  update(id:string|null,camera:T.Camera,w:number,h:number){
    this.current=id
    const node=id?this.stage.nodes.get(id):undefined
    const visible=node&&node.visible
    this.overlay.style.display=visible?'block':'none'
    if(!visible||!node||!id)return
    for(let n=node.parent;n;n=n.parent)if(!n.visible){this.overlay.style.display='none';return}
    const origin=node.getWorldPosition(new T.Vector3())
    const project=(p:T.Vector3)=>{
      const v=p.clone().project(camera)
      return new T.Vector2((v.x+1)*w*.5,(1-v.y)*h*.5)
    }
    const bounds=this.stage.bounds(id)
    const path:string[]=[]
    if(!bounds.isEmpty()){
      const corners=Array.from({length:8},(_,i)=>new T.Vector3(
        i&1?bounds.max.x:bounds.min.x,i&2?bounds.max.y:bounds.min.y,i&4?bounds.max.z:bounds.min.z))
      for(const [a,b] of segments){
        if(corners[a].clone().project(camera).z>1||corners[b].clone().project(camera).z>1)continue
        const v=project(corners[a]),t=project(corners[b])
        path.push('M'+fixed(v.x)+' '+fixed(v.y)+' L'+fixed(t.x)+' '+fixed(t.y))
      }
    }
    this.outline.setAttribute('d',path.join(' '))
    const anchor=project(origin), originDepth=origin.clone().project(camera).z
    const show=this.tool!=='none'&&!this.stage.objects.get(id)?.locked&&Math.abs(originDepth)<1
    for(const handle of this.axes){
      handle.g.style.display=show?'':'none'
      if(!show)continue
      const axis=new T.Vector3()
      axis[handle.axis]=1
      const world=node.parent?.matrixWorld??new T.Matrix4()
      const vector=axis.applyMatrix3(new T.Matrix3().setFromMatrix4(world))
      const step=Math.max(.00001,camera.position.distanceTo(origin)*.001/Math.max(.0001,vector.length()))
      const dp=project(origin.clone().addScaledVector(vector,step)).sub(anchor)
      const len=dp.length()
      if(len<.001){handle.g.style.display='none';continue}
      handle.delta.copy(dp).normalize();handle.units=step/len
      const point=anchor.clone().addScaledVector(handle.delta,68)
      handle.line.setAttribute('x1',fixed(anchor.x));handle.line.setAttribute('y1',fixed(anchor.y))
      handle.line.setAttribute('x2',fixed(point.x));handle.line.setAttribute('y2',fixed(point.y))
      handle.tip.setAttribute('cx',fixed(point.x));handle.tip.setAttribute('cy',fixed(point.y))
      handle.label.setAttribute('x',fixed(point.x));handle.label.setAttribute('y',fixed(point.y+3.5))
    }
  }
  dispose(){this.finish();window.removeEventListener('keydown',this.key);this.overlay.remove()}
}
