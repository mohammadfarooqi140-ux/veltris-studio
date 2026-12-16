// Presentation transport only. Do not serialize Three.js objects into projects.
export type Vec3=[number,number,number]
export interface Transform { position:Vec3; rotation:Vec3; scale:Vec3 }
export type Metadata=Record<string,any>
export interface ViewObject {
  id:string; name:string; kind:string; parent_id?:string|null; transform:Transform
  mesh_id?:string|null; material_id?:string|null; visible?:boolean; locked?:boolean; metadata?:Metadata
}
export interface MeshData {
  id:string; positions:number[]; indices:number[]; normals?:number[]; uvs?:number[]; metadata?:Metadata
}
export interface Surface {
  id:string;name:string; base_color:number[]; roughness?:number; metallic?:number
  embedded_base?:unknown; preset?:string; texture_scale?:number[]; normal_strength?:number; emissive?:number[]; metadata?:Metadata
}
export interface ScenePacket {
  id:string; name:string; revision:number; objects:ViewObject[]; meshes:MeshData[]; materials:Surface[]; metadata?:Metadata
}
export type Mode='wireframe'|'solid'|'material'
export type Projection='perspective'|'orthographic'
export type AxisView='perspective'|'top'|'front'|'right'|'left'|'back'|'bottom'|'camera'
export type Tool='none'|'translate'|'rotate'|'scale'
export type GPU='integrated'|'cpu'
export interface Limits {
  gpu:GPU; maxHeight:number; fps:number; renderScale:number; maxTriangles:number; textureSize:number
  renderingQuality:'draft'|'standard'|'high'; adaptive:boolean
}
export interface Diagnostics {
  backend:string; renderer:string; reason:string; width:number; height:number; objects:number; triangles:number
  drawCalls:number; fps:number; frameMs:number; lastSubmitMs:number; frames:number; geometryBytes:number; textureBytes:number
  profile:string; mode:Mode; projection:Projection; proxies:number; batches:number; instances:number; sceneTriangles:number
  gpu:GPU; idle:boolean; maxFps:number; scale:number; capabilities:Record<string,unknown>
}
export interface ViewportOptions {
  gpu?:GPU; mode?:Mode; profile?:string; policy?:Partial<Limits>
  onSelect?:(id:string|null)=>void
  onTransform?:(id:string,transform:Transform)=>void
  onDiagnostics?:(info:Diagnostics)=>void
  onError?:(message:string)=>void
}
export type AdapterResult={ok:boolean;reason:string}

// No wildcard for "AMD", "Radeon", "R5" or a generic ANGLE label. Older
// switchable systems can expose a discrete R5 M-series under the same brand.
export function checkAdapter(s:string):AdapterResult {
  if (!s) return {ok:false,reason:'Browser did not expose adapter identity'}
  if (/8500|R5\s*M\d|Radeon\s+HD|discrete|dedicated|swiftshader|warp|llvmpipe|microsoft basic|NVIDIA|Intel/i.test(s))
    return {ok:false,reason:'Adapter excluded by integrated-only policy'}
  const pci=s.match(/0x([a-f\d]{4,8})\b/i)
  const r5=/\bAMD\s+Radeon(?:\(TM\))?\s+R5\s+Graphics\b/i.test(s)
  if (!r5 || !pci || Number.parseInt(pci[1],16)!==0x9851)
    return {ok:false,reason:'Unrecognized integrated adapter; WebGL draw disabled'}
  return {ok:true,reason:'Matched Radeon R5 Graphics allowlist; WebGL2 low-power context'}
}

export function limits(profile:string,p:Partial<Limits>={}):Limits {
  const name=profile.toLowerCase()
  const defaults:Limits={gpu:'integrated',maxHeight:720,renderScale:.8,fps:30,textureSize:512,maxTriangles:120000,renderingQuality:'draft',adaptive:false}
  if(name==='balanced') Object.assign(defaults,{maxHeight:900,renderScale:1,fps:45,textureSize:1024,maxTriangles:350000,renderingQuality:'standard',adaptive:true})
  if(name==='maximum') Object.assign(defaults,{maxHeight:2160,renderScale:1,fps:60,textureSize:4096,maxTriangles:1500000,renderingQuality:'high'})
  const number=(k:keyof Limits,min:number,max:number)=>typeof p[k]==='number'&&Number.isFinite(p[k])?
    Math.min(max,Math.max(min,p[k] as number)):defaults[k] as number
  return {
    gpu:p.gpu==='cpu'?'cpu':'integrated',maxHeight:Math.round(number('maxHeight',120,2160)),
    renderScale:number('renderScale',.25,2),fps:Math.round(number('fps',1,120)),
    textureSize:Math.round(number('textureSize',16,4096)),maxTriangles:Math.round(number('maxTriangles',12,3000000)),
    renderingQuality:['draft','standard','high'].includes(String(p.renderingQuality)) ? p.renderingQuality! : defaults.renderingQuality,
    adaptive:typeof p.adaptive==='boolean'?p.adaptive:defaults.adaptive
  }
}
export function resolution(w:number,h:number,p:Limits,adaptive:number,cpu:boolean) {
  const ratio=Math.min(p.renderScale*adaptive,p.maxHeight/Math.max(1,h),3840/Math.max(1,w),
     Math.sqrt((cpu?1280*720:3840*2160)/Math.max(1,w*h)))
  return [Math.max(1,Math.round(w*ratio)),Math.max(1,Math.round(h*ratio))]
}

// A slow frame alone must not cause a visible resolution change. Downshift
// promptly under sustained pressure; require a long good run to upshift.
export class AdaptiveScale {
  factor=1; private slow=0; private fast=0
  observe(interval:number,fps:number){
    const before=this.factor, x=interval*fps/1000
    if(interval<=0 || interval>500) return false
    this.slow=x>1.65?this.slow+1:0
    this.fast=x<1.16?this.fast+1:0
    if(this.slow>=5){this.factor=Math.max(.5,this.factor-.125);this.slow=0}
    if(this.fast>=36){this.factor=Math.min(1,this.factor+.125);this.fast=0}
    return before!==this.factor
  }
}
