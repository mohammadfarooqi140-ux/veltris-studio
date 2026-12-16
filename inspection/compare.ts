// Measured differences only. Interpreting artistic intent is left to the operator.
import {decodePng} from './png'
import type {InspectionMetadata} from './index'

export type CompareOptions={mask?:'alpha'|'luma'|'auto';threshold?:number}
type Image=ReturnType<typeof decodePng>
function maskMode({pixels:p}:Image,options:CompareOptions){
  if(options.mask&&options.mask!=='auto')return options.mask
  let binary=true
  for(let i=0;i<p.length;i+=4){
    if(p[i+3]!==255)return 'alpha'
    if(p[i]!==p[i+1]||p[i]!==p[i+2]||(p[i]>0&&p[i]<255))binary=false
  }
  return binary?'luma':'none'
}
function measure(img:Image,options:CompareOptions){
  const {width:w,height:h,pixels:p}=img,mode=maskMode(img,options),threshold=options.threshold??128
  let x0=w,y0=h,x1=-1,y1=-1,area=0,mx=0,my=0,maxY=0,sumY=0,sqY=0
  const bins=new Uint32Array(512),mask=new Uint8Array(w*h),rgb=[0,0,0]
  for(let i=0,k=0;i<p.length;i+=4,k++){
    const x=k%w,y=Math.floor(k/w),r=p[i],g=p[i+1],b=p[i+2],l=.2126*r+.7152*g+.0722*b
    if(mode==='alpha'&&p[i+3]<threshold||mode==='luma'&&l<threshold)continue
    bins[((r>>5)<<6)+((g>>5)<<3)+(b>>5)]++
    rgb[0]+=r;rgb[1]+=g;rgb[2]+=b;sumY+=l;sqY+=l*l;maxY=Math.max(maxY,l)
    area++;mx+=x+.5;my+=y+.5;mask[k]=1
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y)
  }
  const stats={mask:mode,pixels:area,bounds:area?[x0,y0,x1,y1]:null,
    centroid:area?[mx/area,my/area]:null,aspect:area?(x1-x0+1)/(y1-y0+1):null,
    meanRGB:area?rgb.map(v=>v/area):null,meanLuma:area?sumY/area:null,maxLuma:area?maxY:null,
    contrast:area?Math.sqrt(Math.max(0,sqY/area-(sumY/area)**2)):null}
  return {bins,mask,stats}
}
export function compareImages(reference:Uint8Array,candidate:Uint8Array,options:CompareOptions={}){
  if(options.mask!==undefined&&!['alpha','luma','auto'].includes(options.mask))throw Error('Invalid silhouette mask')
  if(options.threshold!==undefined&&(!Number.isInteger(options.threshold)||options.threshold<1||options.threshold>255))throw Error('Threshold range 1..255')
  const left=decodePng(reference),right=decodePng(candidate)
  if(left.width!==right.width||left.height!==right.height)throw Error('Align reference and candidate PNG dimensions before comparison')
  const a=measure(left,options),b=measure(right,options),n=a.mask.length
  const masked=a.stats.mask!=='none'&&b.stats.mask!=='none'
  let common=0,union=0,sum=0,abs=0,overlap=0
  for(let i=0;i<n;i++){
    common+=a.mask[i]&b.mask[i];union+=a.mask[i]|b.mask[i]
    for(let c=0;c<4;c++){
      const k=i*4,alpha=c===3
      const delta=left.pixels[k+c]*(alpha?1:left.pixels[k+3]/255)-right.pixels[k+c]*(alpha?1:right.pixels[k+3]/255)
      sum+=delta**2;abs+=Math.abs(delta)
    }
  }
  if(a.stats.pixels&&b.stats.pixels)for(let j=0;j<512;j++)overlap+=Math.min(a.bins[j]/a.stats.pixels,b.bins[j]/b.stats.pixels)
  const lhs=a.stats,rhs=b.stats
  return {
    width:left.width,height:left.height,reference:lhs,candidate:rhs,
    rmse:Math.sqrt(sum/(n*4))/255,mae:abs/(n*4*255),
    histogramIntersection:a.stats.pixels&&b.stats.pixels?Math.min(1,overlap):null,
    silhouetteIoU:masked&&union?common/union:null,
    relativeArea:masked&&lhs.pixels?rhs.pixels/lhs.pixels:null,
    relativeAspect:masked&&lhs.aspect&&rhs.aspect?rhs.aspect/lhs.aspect:null,
    centroidDelta:masked&&lhs.centroid&&rhs.centroid?[rhs.centroid[0]-lhs.centroid[0],rhs.centroid[1]-lhs.centroid[1]]:null,
    scope:'sRGB byte metrics, premultiplied RGBA error; auto silhouette only for alpha or binary masks. Not semantic similarity.'
  }
}
function distance(a:number[],b:number[]){return Math.hypot(...a.map((v,i)=>v-b[i]))}
function angle(a:number[],b:number[]){
  return Math.acos(Math.min(1,Math.max(-1,a[8]*b[8]+a[9]*b[9]+a[10]*b[10])))*180/Math.PI
}
type Subject=InspectionMetadata['objects'][number]
const center=(x:Subject)=>x.bounds.min.map((v,i)=>(v+x.bounds.max[i])*.5)
const size=(x:Subject)=>x.bounds.min.map((v,i)=>x.bounds.max[i]-v)
/** Stable-ID structural comparison across separately captured packages. */
export function compareInspections(a:InspectionMetadata,b:InspectionMetadata){
  const byId=new Map(a.objects.map(x=>[x.id,x])),after=new Map(b.objects.map(x=>[x.id,x]))
  const mats=new Map(b.materials.map(m=>[m.id,m]))
  const byView=new Map(b.views.map(x=>[x.view,x]))
  return {
    sceneChanged:a.sceneId!==b.sceneId,from:a.revision,to:b.revision,
    removed:a.objects.filter(x=>!after.has(x.id)).map(x=>x.id),added:b.objects.filter(x=>!byId.has(x.id)).map(x=>x.id),
    objects:a.objects.flatMap(o=>{
      const q=after.get(o.id);if(!q)return []
      const d=distance(center(o),center(q)),scale=distance(size(o),size(q))
      const parentChanged=o.parentId!==q.parentId,meshChanged=o.meshId!==q.meshId,materialChanged=o.materialId!==q.materialId
      if(!d&&!scale&&!parentChanged&&!materialChanged&&!meshChanged&&q.faces===o.faces)return []
      return [{id:o.id,parentChanged,meshChanged,materialChanged,centerShift:d,extentDelta:scale,faceDelta:q.faces-o.faces}]
    }),
    materials:a.materials.flatMap<{id:string;removed:boolean;baseDelta:number|null;roughnessDelta:number|null;metallicDelta:number|null}>(m=>{
      const q=mats.get(m.id)
      if(!q)return [{id:m.id,removed:true,baseDelta:null,roughnessDelta:null,metallicDelta:null}]
      const baseDelta=distance(m.baseColor,q.baseColor),roughnessDelta=(q.roughness??.69)-(m.roughness??.69),metallicDelta=(q.metallic??0)-(m.metallic??0)
      return baseDelta||roughnessDelta||metallicDelta||m.preset!==q.preset?[{id:m.id,removed:false,baseDelta,roughnessDelta,metallicDelta}]:[]
    }),
    views:a.views.flatMap(v=>{
      const r=byView.get(v.view);if(!r)return []
      const other=new Map(r.coverage.map(c=>[c.id,c])),ca=v.camera,cb=r.camera
      return [{view:v.view,camera:{translation:distance(ca.position,cb.position),axisDegrees:angle(ca.matrixWorld,cb.matrixWorld),
        projectionDelta:distance(ca.projectionMatrix,cb.projectionMatrix),matrixDelta:distance(ca.matrixWorld,cb.matrixWorld)},
        coverage:v.coverage.flatMap(p=>{
          const q=other.get(p.id);if(!q)return []
          const areaDelta=q.pixels/(b.width*b.height)-p.pixels/(a.width*a.height)
          if(!areaDelta&&JSON.stringify(p.bounds)===JSON.stringify(q.bounds))return []
          return [{id:p.id,areaDelta,fromBounds:p.bounds,toBounds:q.bounds}]
        })}]
    }),
    scope:'Shared names/IDs and bounds, not mesh topology equivalence. Use aligned PNGs for image appearance.'
  }
}
