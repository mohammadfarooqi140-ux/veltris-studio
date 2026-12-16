/** Nacre, a small fictional tide keeper. Fresh parametric meshes, painted VST
 * skins, lateral spine wave and lure animation. No shipping engine knows the
 * specimen's name. All creation goes through the original native edit schema.
 */
import * as T from 'three'
import type {Args,Scene,Vector as V} from '../app/contracts'
import type {Animation,Clip,Rig,Track} from '../animation/runtime'
import {bakeOriginal,encodeBaseColor} from '../materials/index.mjs'
import type {Extra} from '../world/glb'
type Geom=Pick<Scene['meshes'][number],'positions'|'indices'|'uvs'|'normals'>
const {cos,sin,PI,pow}=Math,tau=2*PI
const norm=(v:number)=>Math.min(1,Math.max(0,v))
const blend=(a:number[],b:number[],u:number)=>a.map((v,k)=>v+(b[k]-v)*norm(u))
const round=(x:number)=>Math.round(x*1e7)/1e7
function meshData(g:T.BufferGeometry):Geom{
 const data={positions:Array.from(g.attributes.position.array,round),indices:Array.from(g.index!.array),
   normals:Array.from(g.attributes.normal.array,round),uvs:Array.from(g.attributes.uv.array,round)}
 g.dispose();return data
}
function patch(n:number,m:number,point:(u:number,v:number)=>V){
 const positions:number[]=[],indices:number[]=[],uv:number[]=[]
 for(let y=0;y<=m;y++)for(let x=0;x<=n;x++){
   positions.push(...point(x/n,y/m));uv.push(x/n,y/m)
   const a=y*(n+1)+x
   if(x<n&&y<m)indices.push(a,a+1,a+n+1,a+1,a+n+2,a+n+1)
 }
 const g=new T.BufferGeometry()
 g.setAttribute('position',new T.Float32BufferAttribute(positions,3))
 g.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
 g.setIndex(indices);g.computeVertexNormals()
 const N=g.attributes.normal
 for(let x=0;x<=n;x++){
   const a=x,b=m*(n+1)+x
   const v=new T.Vector3().fromBufferAttribute(N,a).add(new T.Vector3().fromBufferAttribute(N,b)).normalize()
   N.setXYZ(a,v.x,v.y,v.z);N.setXYZ(b,v.x,v.y,v.z)
 }
 return meshData(g)
}
function tile(w:number,h:number,color:(u:number,v:number)=>number[]){
 const data=new Uint8Array(4*w*h)
 for(let y=0;y<h;y++)for(let x=0;x<w;x++)
   data.set([...color((x+.5)/w,(y+.5)/h).map(a=>Math.round(Math.max(0,Math.min(255,a)))),255],4*(y*w+x))
 const t={width:w,height:h,data}
 return {embedded_base:encodeBaseColor(t),master_base:bakeOriginal(t)}
}
function fishSkin(u:number,v:number){
 const y=-cos(v*tau),scales=cos(22*tau*u+1.8*sin(19*tau*v))*sin(19*tau*v)
 const glitter=3.8*scales+5*sin(430*u+871*v)+2.5*cos(387*v-108*u)
 const band=y+.12+.07*cos(u*9)
 let body=blend([25,164,162],[6,26,52],y*.68+.19)
 body=blend(body,[232,236,190],-band*2.3)
 body=blend(body,[8,55,91],.33*pow(.5+.5*cos(11*tau*u+2*y),4))
 body=blend(body,[255,163,60],(.082-Math.abs(band))/.055)
 return body.map(x=>x+glitter)
}
function finSkin(u:number,v:number){
 const y=-cos(v*tau)
 let fin=blend([109,30,29],[251,105,37],u+.22)
 fin=blend(fin,[255,212,101],.58*pow(.5+.5*cos(23*y+4*u),6))
 return blend(fin,[255,225,151],(u-.89)*8)
}
function body(u:number,v:number):V{
 const r=.007+.205*pow(Math.max(0,sin(PI*u)),.57)*(1.32-1.18*u)
 return [-.455+.84*u,.012*sin(6*u)-r*cos(tau*v),.686*r*sin(tau*v)]
}
const root='nacre',axis=[0,.09,.21,.33,.43,.54],head='spine0'
export function nacre(){
 const commands:{op:string;args:Args}[]=[]
 const add=(op:string,args:Args)=>commands.push({op,args})
 const rig:Rig={root,id:'lateral',bones:[],skins:[]}
 const material=(id:string,col:V,roughness=.45,metallic=.1,texture:Args={},emissive:V=[0,0,0])=>
   add('create_material',{id,name:id,base_color:[...col,1],roughness,metallic,...texture,emissive})
 add('rename_scene',{name:'Nacre | deep tide courier'})
 add('create_object',{id:root,name:'Nacre',kind:'group'})
 axis.forEach((x,i)=>{
   const id='spine'+i
   add('create_object',{id,name:'Swim joint '+i,kind:'group',parent_id:i?'spine'+(i-1):root,position:[x-(axis[i-1]??0),0,0]})
   rig.bones.push({id})
 })
 material('brocade',[1,1,1],.36,.15,tile(80,64,fishSkin))
 material('saffron',[1,1,1],.34,.1,tile(40,48,finSkin))
 material('gilt',[.94,.47,.105],.27,.52)
 material('lacquer',[.005,.018,.038],.29,.22)
 material('lumen',[.42,.99,.91],.24,.07,{},[.14,.71,.65])
 material('pearl',[.96,.95,.8],.28,.03,{},[.31,.29,.23])
 material('ember',[.78,.14,.026],.35,.14)
 function piece(id:string,mat:string,geo:Geom,skin=false,parent=head){
   add('create_mesh',{id,name:id,mesh_id:'mesh.'+id,parent_id:skin?root:parent,material_id:mat,...geo})
   if(!skin)return
   const weights:number[]=[],joints:number[]=[]
   for(let i=0;i<geo.positions.length;i+=3){
     const x=geo.positions[i]
     let k=0
     while(k<axis.length-2&&axis[k+1]<x)k++
     const u=norm((x-axis[k])/(axis[k+1]-axis[k]))
     joints.push(k,k+1,0,0);weights.push(1-u,u,0,0)
   }
   rig.skins.push({target:id,weights,joints})
 }
 function ball(id:string,mat:string,at:V,radii:V,angle=0,skin=false,parent=head){
   const g=new T.SphereGeometry(1,16,10)
   g.scale(...radii);g.rotateZ(angle);g.translate(...at);piece(id,mat,meshData(g),skin,parent)
 }
 function cord(id:string,mat:string,points:V[],radius:number,skin=false){
   const path=new T.CatmullRomCurve3(points.map(p=>new T.Vector3(...p)))
   piece(id,mat,meshData(new T.TubeGeometry(path,20,radius,8,false)),skin)
 }
 piece('scales','brocade',patch(56,36,body),true)
 piece('fork','saffron',patch(24,20,(u,v)=>{
   const y=-cos(v*tau)
   return [.308+(.185+.14*y*y)*u,.16*(.09+.91*u)*y-.01,.023*(1.08-u)*sin(tau*v)]
 }),true)
 // Swept crescent and a ventral keel. Roots are inside the skin.
 for(const sign of [1,-1]){
   piece(sign===1?'sail':'keel','saffron',patch(32,12,(u,v)=>{
     const c=-cos(v*tau),x=-.174+.463*u,t=(x+.455)/.84
     const low=body(t,sign>0?.5:0)[1]*.84
     const r=.003+(sign===1?.073:.039)*pow(sin(u*PI),.72)*(1+.15*sin(u*27))
     return [x+.045*(sign*c+1),low+(sign+c)*r,.011*sin(tau*v)]
   }),true)
   const suffix=sign===1?'near':'far'
   const s=(z:number)=>z*sign
   ball('pectoral.'+suffix,'ember',[-.083,-.061,s(.114)],[.127,.042,.023],-.47)
   ball('trim.'+suffix,'gilt',[-.095,-.058,s(.131)],[.093,.008,.009],-.47)
   ball('eye.'+suffix,'lacquer',[-.304,.053,s(.108)],[.068,.068,.042])
   ball('iris.'+suffix,'gilt',[-.31,.055,s(.132)],[.058,.057,.03])
   ball('pupil.'+suffix,'lacquer',[-.32,.058,s(.148)],[.039,.041,.024])
   ball('spark.'+suffix,'pearl',[-.334,.075,s(.169)],[.012,.012,.006])
   cord('gill.'+suffix,'gilt',[[-.207,.097,s(.111)],[-.175,.056,s(.128)],[-.181,.004,s(.134)],[-.211,-.04,s(.127)]],.0035)
   for(let i=0;i<7;i++){
     const t=.48+i*.057
     const p=body(t,.29)
     ball('light.'+suffix+'.'+i,'lumen',[p[0],p[1],s(p[2])],[.008,.007,.007],0,true)
   }
 }
 cord('mouth','lacquer',[[-.416,-.041,-.056],[-.449,-.025,-.026],[-.454,-.022,0],[-.449,-.025,.026],[-.416,-.041,.056]],.004)
 cord('antenna','gilt',[[-.259,.13,0],[-.306,.245,0],[-.425,.271,0],[-.491,.211,0],[-.496,.157,0]],.006)
 ball('socket','gilt',[-.496,.162,0],[.023,.026,.023])
 add('create_object',{id:'beacon',name:'Beacon centre',parent_id:head,position:[-.496,.125,0]})
 ball('lantern','lumen',[0,0,0],[.046,.049,.046],0,false,'beacon')
 ball('pinpoint','pearl',[-.016,.011,.038],[.013,.013,.011],0,false,'beacon')
 add('create_camera',{id:'portrait',name:'Portrait',position:[-.57,.29,1.57],target:[.025,.039,0],fov:29})
 add('create_light',{id:'moon',name:'Moon key',type:'directional',position:[-2,4,2],target:[0,0,0],intensity:2.3,color:[1,.925,.84]})
 function action(id:string,name:string,duration:number,amp:number):Clip{
   const tracks:Track[]=[]
   function track(target:string,channel:Track['channel'],count:number,fn:(t:number)=>V){
     tracks.push({target,channel,interpolation:'linear',keys:Array.from({length:count+1},(_,i)=>({time:i*duration/count,value:fn(i/count)}))})
   }
   for(const [i] of axis.entries())track('spine'+i,'rotation',24,t=>[i===0?.046*sin(tau*t):0,
      (i?.055+i*.053:.052)*amp*sin(tau*t-i*.76),i===0?.031*cos(tau*t):0])
   track('beacon','scale',40,t=>{
     const t0=t*8,k=Math.min(Math.floor(t0),7),f=t0-k
     const a=[1,1.13,1,.94,1,1.06,1,.92,1]
     const s=a[k]*(1-f)+a[k+1]*f;return [s,s,s]
   })
   track(root,'position',24,t=>[.012*cos(tau*t),.019*sin(tau*t),0])
   return {id,name,duration,loop:true,tracks}
 }
 const a:Animation={version:1,active:'hover',rigs:[rig],clips:[action('hover','Drift',2,.67),action('swim','Surge',1.2,1.05)]}
 add('set_animation',{animation:a})
 return commands
}
/** Optional local-space pulse samples for the first exported clip only. */
export function pulse(scene:Scene):Extra{
 const mesh=scene.meshes.find(m=>m.id===scene.objects.find(o=>o.id==='lantern')?.mesh_id)!
 const times=[0,.25,.5,.75,1,1.25,1.5,1.75,2]
 return {morphs:[{target:'lantern',times,deltas:times.map(t=>mesh.positions.map((x,i)=>x*(i%3===1?.11:-.037)*sin(tau*t)))}]}
}
