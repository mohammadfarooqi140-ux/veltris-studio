import type {CharacterCommand} from '../../character05'
import {Surface} from '../../character05/surfaces'
import {bindNormals,resolveBody} from '../../character05'
import type {V} from '../../animation/runtime'
import {handle, type Blocking07} from './motion'

/** Authored human-scale shipboard signal lamp. The handle centre is the
 * world-space animation pivot. The lantern revolutions stay editable in the
 * frame of the grip; the post is a static object rooted at deck level. */
export const lampGeometry={centre:.139,bottom:-.19,postRadius:.124,bar:.10}
export function buildLamp(b:Blocking07){
  const commands:CharacterCommand[]=[]
  const add=(op:string,args:CharacterCommand['args'])=>commands.push({op,args})
  const s=resolveBody({id:'watch'})
  const mat=(id:string,color:V,roughness:number,metallic:number)=>add('upsert_material',
    {id:'watch.cloth.'+id,name:'Bellwatch / '+id,base_color:[...color,1],roughness,metallic})
  mat('patina',[.116,.071,.037],.39,.7)
  mat('brass',[.652,.328,.085],.31,.74)
  mat('shine',[.922,.56,.14],.30,.52)
  mat('core',[1,.699,.145],.28,.04)
  mat('warm',[1,.274,.033],.33,.02)
  mat('hot',[1,.957,.642],.23,.035)
  mat('wrapped',[.054,.025,.016],.75,0)
  mat('timber',[.135,.057,.026],.68,.02)
  const x=lampGeometry.centre
  const h=b.rest[1]+lampGeometry.bottom
  add('create_object',{id:'signal_lamp',name:'The evening watch / lamp',kind:'group',
    position:b.rest,metadata:{pivot:'vertical grip centre',unit:'m',radius:handle.radius}})
  add('create_object',{id:'signal_post',name:'Brass and oak lamp stand',kind:'group',
    position:[b.rest[0]+x,0,b.rest[2]],metadata:{top:h}})
  const layer=(id:string,m:string)=>new Surface(s,id,m,'rigid')
  function emit(g:Surface,stand=false){
    const p=g.finish()
    add('create_mesh',{id:p.id,name:'Bellwatch / '+g.key,mesh_id:p.mesh_id,
      parent_id:stand?'signal_post':'signal_lamp',material_id:p.material_id,vertices:g.v,
      faces:p.faces,uvs:p.uvs,normals:bindNormals(p),metadata:{role:stand?'support':'lamp'}})
  }
  function turn(g:Surface,x:number,z:number,rows:number[][],segments=16){
    g.loft(rows.map(([y,r])=>[y,r,r,x,z]),segments)
    return g
  }
  const frame=layer('frame','brass'), trim=layer('trim','shine'), shade=layer('shade','patina')
  const light=layer('light','core'),hot=layer('hot','hot'),amber=layer('amber','warm')
  const barrel=layer('grip','wrapped')
  turn(frame,x,0,[[-.19,.071],[-.186,.078],[-.172,.078],[-.163,.069],[-.152,.06],
    [-.128,.058],[-.117,.071],[-.106,.072],[-.102,.063]],20)
  turn(trim,x,0,[[-.178,.079],[-.173,.08],[-.169,.079]],20)
  turn(shade,x,0,[[-.148,.061],[-.144,.061],[-.139,.059]],20)
  turn(amber,x,0,[[-.104,.058],[-.098,.061],[.065,.061],[.07,.058]],20)
  turn(light,x,0,[[-.093,.062],[-.078,.065],[.045,.065],[.057,.062]],20)
  turn(hot,x,0,[[-.052,.0652],[-.047,.067],[.008,.067],[.012,.0652]],20)
  turn(frame,x,0,[[.064,.073],[.073,.077],[.078,.076],[.094,.049],[.099,.049]],20)
  turn(shade,x,0,[[.098,.052],[.106,.05],[.119,.05],[.124,.041],[.13,.026]],18)
  turn(trim,x,0,[[.124,.04],[.129,.041],[.133,.023],[.136,.015],[.145,.012]],16)
  // Ribs, chimneypiece, rim and contrasting small rivet heads.
  for(let j=0;j<6;j++){
    const a=Math.PI*(j+.5)/3, dx=Math.cos(a), dz=Math.sin(a)
    turn(shade,x+.069*dx,.069*dz,[[-.11,.0037],[.069,.0037]],7)
    trim.oval([x+.077*dx,-.179,.077*dz],[.004,.004,.004],7,4)
    trim.oval([x+.075*dx,.07,.075*dz],[.004,.004,.004],7,4)
  }
  turn(frame,x,0,[[-.073,.065],[-.071,.069],[-.068,.067]],18)
  turn(frame,x,0,[[.028,.066],[.03,.069],[.033,.067]],18)
  // Grip barrel and bent arms. Offsets keep knuckles clear of the guard.
  turn(barrel,0,0,[[-.087,handle.radius],[.087,handle.radius]],20)
  for(const side of [-1,1]){
    const y=side*lampGeometry.bar
    const path:V[]=[[0,.082*side,0],[0,.095*side,0],[.009,y,0],[.071,y,0],[.10,side>0?.091:-.111,0]]
    frame.sweep(path,[.009,.009,.009,.007,.008],1,10)
    turn(trim,0,0,[[y-.017,.013],[y-.015,.014],[y+.002,.014],[y+.005,.011]],12)
  }
  for(const g of [frame,trim,shade,barrel,light,hot,amber])emit(g)
  const stand=layer('stand','timber'),base=layer('shoe','patina'),rim=layer('rim','brass')
  turn(base,0,0,[[0,.112],[.012,.114],[.018,.106],[.025,.089],[.057,.077]],16)
  turn(stand,0,0,[[.053,.074],[.085,.079],[.095,.078],[.11,.06],[h-.17,.051],
    [h-.135,.058],[h-.124,.074],[h-.11,.074],[h-.061,.062],[h-.044,.102]],12)
  turn(base,0,0,[[h-.048,.086],[h-.035,.115],[h-.023,.124],[h-.005,.124],[h,.119]],20)
  turn(rim,0,0,[[.077,.079],[.087,.082],[.098,.079]],14)
  turn(rim,0,0,[[h-.021,.125],[h-.014,.125],[h-.01,.124]],20)
  for(let j=0;j<8;j++){
    const a=j*Math.PI/4
    rim.oval([.094*Math.cos(a),.019,.094*Math.sin(a)],[.008,.009,.008],6,4)
  }
  for(const g of [stand,base,rim])emit(g,true)
  return commands
}
