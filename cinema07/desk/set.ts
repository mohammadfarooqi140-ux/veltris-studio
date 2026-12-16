import { Surface, type Row } from '../../character05/surfaces'
import { resolveBody, bindNormals, type CharacterCommand } from '../../character05'
import { Forms } from '../../examples/forms.mjs'
import { cameraArgs, lens } from '../camera/lens'
import type { V } from '../../animation/runtime'
import { brassBell, type Press } from './press'

/** Each part remains a separate, editable mesh. The button's local origin is its contact plane. */
export function reception(b:Press=brassBell) {
  const plan:CharacterCommand[]=[]
  const put=(op:string,args:CharacterCommand['args'])=>plan.push({op,args})
  const metal=(name:string,color:V,roughness:number,metallic=0)=>put('upsert_material',{
    id:'desk.cloth.'+name,name:'Pension / '+name,base_color:[...color,1],roughness,metallic})
  metal('brass',[.692,.356,.083],.275,.80)
  metal('rim',[.914,.639,.256],.23,.74)
  metal('base',[.036,.043,.051],.42,.45)
  metal('oak',[.159,.056,.024],.58)
  metal('bottle',[.033,.075,.085],.67)
  metal('stone',[.275,.251,.199],.81)
  metal('sand',[.299,.263,.213],.88)
  metal('rail',[.081,.134,.129],.76)
  const [x,y,z]=b.top
  const tableY=y-.123
  const body=resolveBody({id:'desk'})
  put('create_object',{id:'plunger',position:b.top,kind:'group',name:'Spring traveller'})
  put('create_object',{id:'portico',position:[x,tableY,z],kind:'group',name:'Bell stand'})
  const lathe=(name:string,mat:string,rows:number[][],host='portico')=>{
    const g=new Surface(body,name,mat,'rigid')
    g.loft(rows.map(([h,r])=>[h,r,r] as Row),32)
    const p=g.finish()
    put('create_mesh',{id:p.id,name,mesh_id:p.mesh_id,parent_id:host,vertices:g.v,
      faces:p.faces,uvs:p.uvs,normals:bindNormals(p),material_id:p.material_id})
  }
  lathe('cap','rim',[[-.008,.012],[-.006,.017],[-.004,.018],[-.001,.018],[0,.016]],'plunger')
  lathe('stem','brass',[[-.051,.004],[-.009,.004],[-.006,.008]],'plunger')
  lathe('foot','base',[[0,.066],[.003,.071],[.011,.071],[.014,.069],[.017,.061],[.019,.046]])
  lathe('skirt','rim',[[.007,.0712],[.008,.072],[.01,.0713]])
  lathe('spacer','base',[[.017,.031],[.022,.031],[.025,.022],[.043,.022]])
  lathe('chime','brass',[[.022,.059],[.023,.062],[.027,.063],[.029,.062],[.041,.06],[.052,.055],[.062,.047],
    [.071,.036],[.075,.027],[.077,.019],[.078,.009]])
  lathe('inlay','rim',[[.029,.0618],[.03,.0628],[.032,.0628],[.033,.0612]])
  lathe('socket','base',[[.077,.012],[.079,.012],[.081,.011],[.082,.009]])
  lathe('crown','oak',[[-.058,.119],[-.043,.145],[-.041,.154],[-.03,.166],[-.026,.165],[-.021,.17],[-.005,.17],[0,.166]])
  lathe('band','brass',[[-.029,.166],[-.026,.169],[-.021,.169],[-.02,.166]])
  lathe('apron','bottle',[[-.065,.109],[-.063,.121],[-.056,.124],[-.05,.122]])
  lathe('column','oak',[[-tableY,.135],[-tableY+.009,.146],[-tableY+.019,.146],[-tableY+.029,.121],
    [-tableY+.04,.109],[-tableY+.055,.07],[-tableY+.073,.058],[-tableY+.11,.041],
    [-tableY+.152,.039],[-tableY+.157,.048],[-tableY+.17,.048],[-tableY+.177,.039],
    [-.236,.029],[-.22,.037],[-.21,.036],[-.188,.036],[-.137,.048],[-.077,.082],[-.06,.104]])
  lathe('ferrule','brass',[[-.216,.036],[-.21,.039],[-.186,.039],[-.182,.036]])
  lathe('step','base',[[-tableY+.007,.146],[-tableY+.011,.147],[-tableY+.02,.147],[-tableY+.023,.138]])
  const blocks=(name:string,key:string,g:InstanceType<typeof Forms>)=>{
    const faces=(g.faces as number[][]).flatMap(f=>Array.from({length:f.length-2},(_,j)=>[f[0],f[j+1],f[j+2]]))
    put('create_mesh',{id:'foyer.'+name,name,vertices:g.vertices,faces,uvs:g.uvs,
      mesh_id:'foyer.'+name+'.mesh',material_id:'desk.cloth.'+key})
  }
  blocks('tile','stone',new Forms().box([0,-.061,.15],[5,.122,4.2]))
  blocks('stucco','sand',new Forms().box([0,1.6,-1.27],[6.3,3.5,.13]))
  const panel=new Forms().box([0,.346,-1.186],[6,.7,.065])
  const trim=new Forms().box([0,.725,-1.156],[6,.066,.1]).box([0,.067,-1.132],[6,.134,.1])
  for(let n=-6;n<=6;n++)trim.box([.22+.45*n,.408,-1.135],[.045,.556,.049],.005)
  blocks('wainscot','bottle',panel)
  blocks('mouldings','rail',trim)
  blocks('line','brass',new Forms().box([0,.708,-1.102],[6,.011,.006]))
  const sun={type:'directional',position:[-2.75,4.65,5.28],target:[0,0,0],color:[1,.891,.757],intensity:2.83}
  put('create_light',{id:'key',name:'Vestibule skylight',...sun,metadata:sun})
  const cameras:[string,V,V,number][]=[
    ['full',[1.52,1.24,3.94],[-.123,.869,.123],47],
    ['close',[.94,1.23,.995],[x-.022,y+.025,z-.032],93],
    ['look',[.28,1.697,1.53],[0,1.603,.054],88],
    ['gesture',[.786,1.384,2.25],[-.205,1.317,.19],53]
  ]
  for(const [id,eye,target,mm] of cameras)
    put('create_camera',{...cameraArgs(lens(id,0,eye,target,mm)),name:'Front desk / '+id})
  return plan
}
