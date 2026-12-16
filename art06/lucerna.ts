/**
 * LUCERNA 74 — original short-throw reading lamp.
 * All points are millimetres here, native command distances are SI.
 * One replaceable part per envelope; each turned part retains a native
 * geometry04 recipe. No prelit images, baked shadows, or hero-view geometry.
 */
import {Euler,Quaternion,Vector3} from 'three'
import {strict as assert} from 'node:assert'
import {attributes,compileGeometry,seamAudit,type Edit,type Turning} from '../geometry04'
import {material,type Surface} from '../materials04'
import type {Pair} from '../modeling/basis'
import type {Args,Vector} from '../app/contracts'
type P=Vector
const mm=(v:P)=>v.map(x=>.001*x) as P
const delta=(a:P,b:P)=>new Vector3(...b).sub(new Vector3(...a))
const add=(a:P,b:P)=>a.map((x,i)=>x+b[i]) as P
const unit=(v:P)=>new Vector3(...v).normalize().toArray()
const Y:P=[0,1,0],Z:P=[0,0,1],nz:P=[0,0,-1]
const place=(p:P,axis:P,h:number)=>new Vector3(...p).addScaledVector(new Vector3(...axis).normalize(),h).toArray()
function angles(axis:P):P {
  const q=new Quaternion().setFromUnitVectors(new Vector3(...Z),new Vector3(...axis).normalize())
  const {x,y,z}=new Euler().setFromQuaternion(q,'XYZ')
  return [x,y,z]
}
export function lucerna():Edit[]{
  const cmds:Edit[]=[]
  const emit=(op:string,args:Args)=>cmds.push({op,args})
  const surface=(s:Surface)=>emit('create_material',material({wear:0,dust:0,relief:.08,normal_strength:.24,scratches:.045,...s}) as unknown as Args)
  surface({id:'vermilion',name:'Lacquer | persimmon',kind:'enamel',color:'#df4822',roughness:.285,optics:{clearcoat:.55,clearcoatRoughness:.21}})
  surface({id:'atlantic',name:'Lacquer | petrol blue',kind:'enamel',color:'#124452',roughness:.31})
  surface({id:'ivory',name:'Porcelain reflector',kind:'enamel',color:'#fff1cd',roughness:.60,optics:{clearcoat:.07,clearcoatRoughness:.5}})
  surface({id:'brass',name:'Satin brass',kind:'brass',color:'#e9b96b',roughness:.29,metallic:.93,optics:{anisotropy:.3}})
  surface({id:'bright',name:'Polished chamfer',kind:'brass',color:'#ffdb94',roughness:.18})
  surface({id:'dark',name:'Vulcanized rubber',kind:'rubber',color:'#18252b',roughness:.66})
  surface({id:'steel',name:'Anodised shell',kind:'steel',color:'#405363',roughness:.35})
  emit('create_material',{id:'opal',name:'Opal glass | warm pilot',base_color:[.69,.48,.24,1],emissive:[1,.69,.38],metallic:0,roughness:.38,ior:1.49})
  type Settings={loop?:boolean,n?:number,knurl?:[number,number],crease?:number}
  function lathe(id:string,mat:string,pos:P,axis:P,profile:Pair[],{loop,n=40,knurl,crease=.74}:Settings={}){
    const geometry04:Turning={shape:'turn',closed:!!loop,sides:n,shade:{creaseAngle:crease},profile:profile.map(([r,z])=>[r*.001,z*.001])}
    if(knurl)geometry04.flutes={count:knurl[0],depth:knurl[1]*.001}
    const mesh=compileGeometry(geometry04), audit=seamAudit(mesh)
    assert(!audit.boundary&&!audit.reversed&&!audit.nonmanifold&&!audit.duplicate&&!audit.collapsed,id+' topology')
    emit('create_mesh',{id,name:id.replaceAll('.',' '),position:mm(pos),rotation:angles(axis),material_id:mat,metadata:{geometry04},...attributes(mesh)})
  }
  function rod(id:string,mat:string,start:P,end:P,r:number,segments=24){
    const axis=delta(start,end),h=axis.length(),b=Math.min(.5,h*.23,r*.25)
    lathe(id,mat,start,axis.normalize().toArray(),[[r-b,0],[r,b],[r,h-b],[r-b,h]],{n:segments})
  }
  function wheel(id:string,mat:string,p:P,axis:P,r:number,h:number,w:number,n=48){
    const b=Math.min(.75,h*.31,w*.35)
    lathe(id,mat,p,axis,[[r-b,0],[r,b],[r,h-b],[r-b,h],[r-w,h],[r-w,0]],{n,loop:true})
  }
  // One weighted foot with a rubber pad, a rolled metal rim and ceramic switch.
  const origin:P=[-34,0,0],at=(h:number)=>place(origin,Y,h)
  lathe('foot.rubber','dark',origin,Y,[[62,0],[64,.75],[64,3],[62,4]],{n:68})
  lathe('foot.cast','atlantic',origin,Y,[[65,3],[68,3.6],[70,5],[71,7],[71,10],[70,13],[68,16],[64,18.5],[58,20.4],[47,21.5],[35,22],[15,22]],{n:72})
  wheel('foot.inlay','brass',at(7.25),Y,71.35,2.5,1.4,72)
  const switchP:P=[-3,20,24],sw=(h:number)=>place(switchP,Y,h)
  lathe('switch.boss','brass',switchP,Y,[[12,0],[12,2],[11,3],[8,4],[7,5]])
  lathe('switch.dimmer','vermilion',sw(4),Y,[[8.7,0],[9.3,.9],[9.3,7],[8.9,8],[8,8.45]],{n:72,knurl:[16,.55]})
  rod('switch.cap','bright',sw(12.4),sw(13.1),6)
  rod('switch.dot','dark',add(sw(13),[3.6,0,1]),add(sw(13.3),[3.6,0,1]),.98,12)
  for(let i=0;i<9;i++){
    const a=-.5+3.2*i/8,d:P=[15*Math.cos(a),0,15*Math.sin(a)]
    const p=add(switchP,d)
    rod('switch.dial.'+i,'bright',p,add(p,[0,i===8?2.7:2.1,0]),i===8?1.3:.75,10)
  }
  const post:P=[-64,21,0],elbow:P=[-91,226,0],hub:P=[51,296,0]
  lathe('column.seat','brass',post,Y,[[17,0],[17,3],[16,5],[12,6],[10,9],[10,21],[9,23]])
  wheel('column.collar','atlantic',place(post,Y,9),Y,10.4,9,1.5)
  const low=place(post,Y,22)
  rod('column.upright','brass',low,elbow,6.6,36)
  const d=unit(delta(low,elbow).toArray())
  rod('column.grip','atlantic',place(low,d,11),place(low,d,84),7.1)
  for(const i of [10,84])wheel('column.trim.'+i,'bright',place(low,d,i),d,7.34,2.5,1)
  // Double rigid arms terminate in common through-shafts.
  const link=unit(delta(elbow,hub).toArray()),cross:P=[-link[1],link[0],0]
  for(const side of [-1,1]){
    const suffix=side>0?'upper':'lower',a=place(elbow,cross,side*7),b=place(hub,cross,side*7)
    rod('arm.'+suffix,'brass',a,b,3.3)
    for(const [j,p] of [place(a,link,10),place(b,link,-21)].entries())
      rod('ferrule.'+suffix+'.'+j,'atlantic',p,place(p,link,11),4.1)
  }
  for(const [index,p] of [elbow,hub].entries()){
    const pivot=index?'tilt':'elbow',r=index?15:17
    rod(pivot+'.block','atlantic',place(p,nz,13),place(p,Z,13),r,48)
    for(const side of [Z,nz]){
      const k=pivot+(side===Z?'.near':'.far')
      wheel(k+'.bearing','bright',place(p,side,12.7),side,r-1.3,2.2,2.9)
      rod(k+'.pin','brass',place(p,side,12.8),place(p,side,16.6),8.5)
      lathe(k+'.knob','vermilion',place(p,side,16.3),side,[[7,0],[7.5,.7],[7.5,3.9],[7,4.6],[5.3,5.1]],{knurl:[14,.4],n:56})
      rod(k+'.screw','bright',place(p,side,21.3),place(p,side,22.4),3.6)
    }
  }
  const axis=unit([-.415,.769,-.48]), base=place(hub,axis,-112), point=(h:number)=>place(base,axis,h)
  // Annular skin and separately editable warm reflector. Profile winds
  // from rolled lip to neck along the exterior and returns inside.
  lathe('shade.enamel','vermilion',base,axis,[
    [78,0],[79,.7],[79.5,2],[79,3.6],[77,9],[73,20],[67.5,32],[61,43],
    [53.5,53],[45,62],[35,69],[24,74],[16,76],[14,76],[14,73],
    [23,71.5],[33.4,66.5],[43.5,59.8],[51.4,51.2],[59,41.5],
    [65.3,30.8],[71,18.7],[75,7.5],[76,.9],[76.8,0]
  ],{loop:true,n:80,crease:.64})
  lathe('shade.lining','ivory',base,axis,[
    [75.8,.8],[74.9,7.5],[70.9,18.7],[65.2,30.8],[58.9,41.5],
    [51.3,51.2],[43.4,59.8],[33.3,66.5],[22.9,71.5],[13.9,73],[13.9,71.8],
    [22.7,70.3],[32.8,65.3],[42.6,58.7],[50.4,50.3],[58,40.7],
    [64.2,30.1],[69.9,18.1],[73.8,7.1],[74.6,.8]
  ],{loop:true,n:64})
  wheel('shade.rolled.lip','brass',point(.25),axis,79.74,2.3,3.1,80)
  lathe('shade.collar','brass',point(72),axis,[[12,0],[19,1.5],[19,4],[17.5,5],[16,6.2],[16,8.2]])
  rod('shade.ceramic','dark',point(79),point(97),12.5)
  // Open grill above the reflector: actual gaps, no opacity mask.
  const basis=new Quaternion().setFromUnitVectors(new Vector3(...Z),new Vector3(...axis))
  for(let i=0;i<16;i++){
    const a=Math.PI*2*i/16
    const offset=new Vector3(14.4*Math.cos(a),14.4*Math.sin(a),0).applyQuaternion(basis).toArray()
    rod('shade.baffle.'+i,'brass',add(point(79),offset),add(point(94),offset),1.5,10)
  }
  wheel('shade.holder','atlantic',point(93.6),axis,16.5,4.4,5)
  rod('shade.pintle','brass',point(96),point(108),8.8)
  lathe('bulb.socket','steel',point(46),axis,[[13.3,0],[14,1],[14,18],[13,21],[12.5,28]])
  for(let i=0;i<3;i++)wheel('bulb.thread.'+i,'brass',point(46+i*3.6),axis,14.7,2.5,1.4)
  // Warm opaque opal emitter: self-radiance, no full-room indirect solve.
  const globe:Pair[]=[]
  for(let i=0;i<=18;i++){
    const a=-1.52+i*2.66/18
    globe.push([31*Math.cos(a),14+33*Math.sin(a)])
  }
  globe.push([11.8,45.5],[11.8,48])
  lathe('bulb.globe','opal',base,axis,globe,{n:56})
  for(const [id,position,target,fov] of [
    ['hero',[.311,.268,.717],[.036,.154,.015],30.5],
    ['side',[-.45,.291,.645],[.009,.156,.005],30],
    ['pivot',[.13,.26,.28],[.045,.271,0],23]
  ] as const)emit('create_camera',{id,position,target,near:.001,far:20,fov})
  return cmds
}
