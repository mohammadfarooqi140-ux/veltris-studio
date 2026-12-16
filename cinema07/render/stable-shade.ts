/** Independent opt-in CPU quality path. The old inspector remains the reproducible baseline.
 * Four coverage and depth samples per output pixel; one shading call on coherent interiors.
 * Split samples on normal/material/depth transitions. Linear-light alpha-weighted resolve.
 */
import {Vector3,PerspectiveCamera} from 'three'
import {Visibility,surfacePoint} from '../../inspection/buffer'
import {lighting} from '../../inspection/shade'
import {check,type Hooks} from '../../inspection/setup'
import {toLinear,toSRGB,type Grad,MipSampler} from './mipmap'
const clamp=(a:number)=>Math.min(1,Math.max(0,a))
const rim=new Vector3(.53,.27,-.84).normalize()
function film(x:number){return x<.73?Math.max(0,x):1-.27/(1+(x-.73)/.27)}
/** Reject cross-object differences; fall back to the opposite neighbour. A missing derivative
 * does not invent UV information from the opposite face of a silhouette. */
function neighbour(b:Visibility,i:number,step:number,x:number){
 const p=i+step,m=i-step
 if((step!==1||x<b.width-1)&&b.owner[i]===b.owner[p])return p
 if((step!==1||x>0)&&b.owner[i]===b.owner[m])return m
 return i
}
export function shadeStable(b:Visibility,camera:PerspectiveCamera,light:ReturnType<typeof lighting>,
  opaque:boolean,sampler:MipSampler,hooks:Hooks){
 const {width:w,height:h,owner,depth,normal,uv}=b, {mats,sun}=light
 const width=w/2,height=h/2,out=new Uint8Array(4*width*height)
 const n=new Vector3(),eye=new Vector3(),pos=new Vector3(),temp=new Vector3(),texel=new Vector3()
 const grad:Grad={du:0,dv:0,eu:0,ev:0}
 const irradiance=sun.color.toArray()
 let shadingCalls=0,covered=0,interiors=0,splits=0,ra=0,ga=0,ba=0,al=0
 const idx=[0,1,2,3]
 function accumulate(i:number,count:number){
   const mat=mats[owner[i]-1],x=i%w
   covered+=count;shadingCalls++
   n.fromArray(normal,3*i)
   const right=neighbour(b,i,1,x),down=neighbour(b,i,w,x)
   surfacePoint(b,i,pos);eye.copy(camera.position).sub(pos).normalize()
   // Normal spread broadens only microfacet glints, not all image detail.
   const variance=clamp(1-Math.min(n.dot(temp.fromArray(normal,3*right)),n.dot(temp.fromArray(normal,3*down))))
   let r=Math.min(1,Math.sqrt(mat.roughness**2+.28*variance))
   const m=mat.metallic,repeat=mat.repeat,tile=mat.tile
   if(tile){
     const du=repeat[0],dv=repeat[1],u=uv[2*i]*du,v=uv[2*i+1]*dv
     const footprint=count===4?2:1
     grad.du=(uv[2*right]*du-u)*footprint;grad.dv=(uv[2*right+1]*dv-v)*footprint
     grad.eu=(uv[2*down]*du-u)*footprint;grad.ev=(uv[2*down+1]*dv-v)*footprint
     sampler.sample(tile,u+(count===4?grad.du*.25:0)+(count===4?grad.eu*.25:0),
       v+(count===4?grad.dv*.25:0)+(count===4?grad.ev*.25:0),grad,texel)
   }else texel.setScalar(1)
   if(n.dot(eye)<0)n.negate()
   const nl=clamp(n.dot(sun.direction)),rimLight=clamp(n.dot(rim))
   const nv=Math.max(.015,n.dot(eye))
   temp.copy(eye).add(sun.direction).normalize()
   const nh=clamp(temp.dot(n)),vh=clamp(temp.dot(eye)),a2=r*r*r*r,k=(r+1)*(r+1)*.125
   const D=a2/(Math.PI*(nh*nh*(a2-1)+1)**2),G=1/(4*(nv*(1-k)+k)*(nl*(1-k)+k))
   const F=(1-vh)**5,edgeLight=(1-nv)**3,reflected=temp.copy(eye).negate().reflect(n)
   const broad=.13+.35*clamp(.5+reflected.y*.5)+.82*clamp(.19+reflected.dot(rim))**(3+10*(1-r))
   const studio=broad+Math.exp(-((reflected.y-.32)**2)/(.008+r*r*.27))*(1-.6*r)
   const ambient=.31+.115*n.y+.22*rimLight,direct=nl*sun.intensity*.32
   const alpha=mat.alpha*count
   al+=alpha
   for(let c=0;c<3;c++){
     const base=mat.color[c]*texel.getComponent(c),f0=.04*(1-m)+m*base
     const diffuse=base*(1-m)*(ambient*(1+.055*c)+irradiance[c]*direct)
     const spec=(f0+(1-f0)*F)*D*G*direct*irradiance[c]*2.1
     const env=studio*(f0+(1-f0)*edgeLight*(1-r*.65))*(1+.04*c)
     const value=film(diffuse+spec+env+(mat.emissive[c]??0))*alpha
     if(c===0)ra+=value;else if(c===1)ga+=value;else ba+=value
   }
 }
 for(let y=0,j=0;y<height;y++){
   if(!(y&7))check(hooks)
   const sky=Math.min(1,1.62*y/height),r=Math.round(107+125*sky),g=Math.round(154+65*sky),a=Math.round(194+2*sky)
   for(let x=0;x<width;x++,j+=4){
     const i=2*(y*w+x)
     if(!(owner[i]|owner[i+1]|owner[i+w]|owner[i+w+1])){
       if(opaque){out[j]=r;out[j+1]=g;out[j+2]=a;out[j+3]=255}
       continue
     }
     ra=ga=ba=al=0;idx[0]=i;idx[1]=i+1;idx[2]=i+w;idx[3]=i+w+1
     let match=owner[i]!==0
     for(let k=1;k<4&&match;k++){
       const b=idx[k]
       match=owner[i]===owner[b]&&Math.abs(depth[i]-depth[b])<.002&&
         normal[i*3]*normal[b*3]+normal[3*i+1]*normal[3*b+1]+normal[3*i+2]*normal[3*b+2]>.999
     }
     if(match){accumulate(i,4);interiors++}
     else {splits++;for(const sample of idx)if(owner[sample])accumulate(sample,1)}
     if(opaque){
       const rest=4-al
       ra+=toLinear[r]*rest;ga+=toLinear[g]*rest;ba+=toLinear[a]*rest;al=4
     }
     if(al){
       out[j]=toSRGB[Math.round(4096*clamp(ra/al))]
       out[j+1]=toSRGB[Math.round(4096*clamp(ga/al))]
       out[j+2]=toSRGB[Math.round(4096*clamp(ba/al))]
       out[j+3]=Math.round(al*63.75)
     }
   }
 }
 return {pixels:out,stats:{covered,shadingCalls,interiors,splits,shadingSaved:covered-shadingCalls,
   textureReads:sampler.reads,anisotropic:sampler.anisotropic,minified:sampler.minified}}
}
