import type {Args,Scene,Entity,Vector} from './contracts';
import {importSurfaceImage,makeMaterial,presets,toLinear,toSRGB} from '../materials/index.mjs';
import {bar,block,button,click,describe,el,esc,field,fmt,hint,number,option,select,trap,uid,value} from './ui';

export type Action=(op:string,args?:Args,after?:string)=>Promise<unknown>;
export type Tab='inspect'|'model'|'surface';
const axes=(name:string,key:string,n:Vector,unit=1)=>
  '<small>'+name+'</small><div class="axes">'+n.map((x,i)=>'<label><em>'+'XYZ'[i]+'</em><input aria-label="'+name+' '+'XYZ'[i]+'" type="number" step="any" id="'+key+i+'" value="'+Number((x*unit).toFixed(5))+'"></label>').join('')+'</div>';
const readAxes=(key:string,orig?:Vector,unit=1)=>[0,1,2].map(i=>{
  const x=number(key+i);
  return orig&&x===Number((orig[i]*unit).toFixed(5))?orig[i]:x/unit;
}) as Vector;
const title=(s:string)=>s.replaceAll('_',' ').replace(/^./,v=>v.toUpperCase());
const html=(s:string)=>{el('properties').innerHTML=s;};

export function inspect(scene:Scene,selection:string|null,tab:Tab,action:Action,choose:(id:string)=>void,add:()=>void,look:(id:string)=>void){
  const o=scene.objects.find(x=>x.id===selection);
  if(!o) {
    const cameras=scene.objects.filter(x=>x.kind==='camera');
    html(block('Scene overview','<h2>'+esc(scene.name)+'</h2>'+
      bar('Objects',fmt(scene.objects.length))+bar('Mesh assets',fmt(scene.meshes.length))+bar('Surfaces',scene.materials.length)+bar('Revision',scene.revision))+
      (cameras.length?block('Saved views',cameras.map((x,i)=>button('cam'+i,x.name,'secondary wide')).join('<div style="height:6px"></div>')):'')+
      block('Selection',hint('Select a model in the viewport or the scene tree to edit its shape, transform and materials.')+button('newObject','Add object','primary wide'))+
      block('Navigate',bar('Orbit','Left drag')+bar('Pan','Right drag')+bar('Zoom','Wheel')+bar('Frame selection','F')+bar('Frame scene','Home')));
    cameras.forEach((x,i)=>click('cam'+i,()=>look(x.id)));
    click('newObject',add);return;
  }
  if(o.mesh_id&&tab==='surface')return surface(scene,o,action);
  if(o.mesh_id&&tab==='model')return model(scene,o,action);
  const t=o.transform,id=o.id,m=o.metadata||{};
  const geo=scene.meshes.find(x=>x.id===o.mesh_id);
  const targets=(o.kind==='light'||o.kind==='camera');
  const target=(Array.isArray(m.target)?m.target:[0,0,0]) as Vector;
  html(block(o.kind,field('Name','name',o.name)+'<div class="hint clip" title="'+esc(id)+'">'+esc(id)+'</div>'+
      '<div class="inline"><label><input type="checkbox" id="visible" '+(o.visible?'checked':'')+'> Visible</label><label><input type="checkbox" id="locked" '+(o.locked?'checked':'')+'> Locked</label></div>')+
    block('Transform',axes('Position (m)','position',t.position)+axes('Rotation (degrees)','rotation',t.rotation,180/Math.PI)+axes('Scale','scale',t.scale)+
      (targets?axes('Target (m)','target',target):'')+
      (o.kind==='camera'?field('Field of view','fov',m.fov??50,'number'):o.kind==='light'?field('Intensity','intensity',m.intensity??1,'number','step="0.1"'):'')+
      button('apply','Apply changes','primary wide')+(o.kind==='camera'?'<div class="inline">'+button('look','Use this view')+'</div>':''))+
    (geo?block('Geometry',bar('Vertices',fmt(geo.positions.length/3))+bar('Triangles',fmt(geo.indices.length/3))+bar('Linked objects',scene.objects.filter(x=>x.mesh_id===o.mesh_id).length)):'')+
    block('Actions','<div class="inline">'+button('duplicate','Duplicate')+(geo?button('instance','Instance'):'')+'</div>'+button('delete','Remove object','delete wide')));
  click('apply',()=>{
    const fields:Args={id,name:value('name'),visible:el<HTMLInputElement>('visible').checked,locked:el<HTMLInputElement>('locked').checked,
      transform:{position:readAxes('position',t.position),rotation:readAxes('rotation',t.rotation,180/Math.PI),scale:readAxes('scale',t.scale)}};
    if(targets)fields.metadata={target:readAxes('target',target),...(o.kind==='camera'?{fov:number('fov')}:{intensity:number('intensity')})};
    return action('update_object',o.locked?{id,locked:fields.locked}:fields);
  });
  if(o.kind==='camera')click('look',()=>look(id));
  const duplicate=async(instance:boolean)=>{const new_id=uid(instance?'linked':'copy');
    await action(instance?'create_instance':'duplicate_object',{id,new_id,position:[t.position[0]+1,t.position[1],t.position[2]]},new_id);
  };
  click('duplicate',()=>duplicate(false));
  if(geo)click('instance',()=>duplicate(true));
  click('delete',()=>{if(confirm('Remove '+o.name+'?'))return action('delete_object',{id});});
}

function model(scene:Scene,o:Entity,action:Action) {
  const {id}=o,mesh=scene.meshes.find(x=>x.id===o.mesh_id)!;
  const ops=[
    ['extrude_faces','Extrude face'],['inset_faces','Inset face'],['bevel_edges','Bevel convex edges'],
    ['subdivide_surface','Subdivide'],['mirror_mesh','Mirror along X'],['array_mesh','Array along X'],
    ['repair_mesh','Repair'],['triangulate','Triangulate']
  ];
  const stack=mesh.modifiers??[];
  html(block('Mesh',bar('Faces',mesh.face_count??mesh.indices.length/3)+bar('Vertices',mesh.positions.length/3)+
      '<div class="inline">'+button('topology','Inspect geometry')+'</div>')+
    block('Add modifier',select('Operation','operator',ops.map(([key,name])=>option(key,name)).join(''))+
      '<div id="params"></div><label class="inline"><input type="checkbox" id="linkEdits"> Edit linked instances</label>'+button('modify','Add modifier','primary wide'))+
    block('Stack',stack.length?stack.map((s,i)=>'<div class="bar"><b>'+esc(title(s.op))+'</b><div>'+button('toggle'+i,s.enabled?'Off':'On','')+button('drop'+i,'Remove','delete')+'</div></div>').join(''):hint('New modifiers preserve the source mesh. Disable or remove them here.')));
  const refresh=()=>{
    const key=value('operator');
    const inputs:Record<string,string>={
      extrude_faces:field('Face index (from 0)','face',0,'number')+field('Distance (m)','amount',0.3,'number','step="0.05"'),
      inset_faces:field('Face index (from 0)','face',0,'number')+field('Factor','amount',0.2,'number','step="0.05"'),
      bevel_edges:field('Width (m)','amount',0.04,'number','step="0.01"'),
      subdivide_surface:field('Levels','amount',1,'number')+select('Method','method',option('catmull_clark','Catmull Clark')+option('linear','Linear')),
      array_mesh:field('Count','amount',3,'number')+field('Spacing X (m)','offset',1.25,'number','step="0.25"'),
      mirror_mesh:field('Pivot X (m)','offset',0,'number')
    };
    el('params').innerHTML=inputs[key]||'';
  };
  el('operator').onchange=refresh;refresh();
  click('topology',async()=>describe('Geometry report',await action('inspect_geometry',{id})));
  click('modify',()=>{
    const op=value('operator'),args:Args={id,linked:el<HTMLInputElement>('linkEdits').checked};
    switch(op) {
      case 'extrude_faces':Object.assign(args,{faces:[number('face')],distance:number('amount')});break;
      case 'inset_faces':Object.assign(args,{faces:[number('face')],factor:number('amount')});break;
      case 'bevel_edges':args.width=number('amount');break;
      case 'subdivide_surface':Object.assign(args,{levels:number('amount'),method:value('method')});break;
      case 'array_mesh':Object.assign(args,{count:number('amount'),offset:[number('offset'),0,0]});break;
      case 'mirror_mesh':Object.assign(args,{axis:'x',offset:number('offset'),duplicate:true});break;
    }
    return action(op,args);
  });
  stack.forEach((s,index)=>{
    click('toggle'+index,()=>action('set_modifier',{id,index,enabled:!s.enabled}));
    click('drop'+index,()=>action('remove_modifier',{id,index}));
  });
  const property=el('properties');
  property.insertAdjacentHTML('beforeend',block('Sculpt and UV',
    hint('Local mesh-space tools. The master is preserved through undo and editable modifiers.')+
    select('Brush','sculptBrush', ['inflate','flatten','smooth','crease','grab'].map(k=>option(k,title(k))).join(''))+
    axes('Brush centre','brushCentre',[0,0,0])+field('Radius (m)','brushRadius',0.35,'number','min="0.001" step="0.02"')+
    field('Strength','brushStrength',0.2,'number','step="0.05" min="0" max="1"')+
    select('Symmetry','brushMirror', ['','x','y','z'].map(k=>option(k,k?k.toUpperCase():'Off')).join(''))+
    '<div class="inline">'+button('sculptDo','Apply brush','secondary')+'</div>'+
    select('Projection','uvProjection', ['xy','xz','yz','cylindrical','spherical'].map(k=>option(k,title(k))).join(''))+
    '<div class="inline">'+button('uvProject','Project editable UVs','secondary')+'</div>'));
  click('sculptDo',()=>{
    const brush=value('sculptBrush'),symmetry=value('brushMirror');
    return action('sculpt_brush',{id,brush,center:readAxes('brushCentre'),radius:number('brushRadius'),
      strength:number('brushStrength'),...(brush==='grab'?{delta:[0,0.12,0]}:{}),
      ...(symmetry?{symmetry}:{}),...(brush==='flatten'||brush==='crease'?{normal:[0,1,0]}:{})});
  });
  click('uvProject',()=>action('project_uv',{id,projection:value('uvProjection')}));
}

function surface(scene:Scene,o:Entity,action:Action){
  const {id}=o, m=scene.materials.find(m=>m.id===o.material_id);
  html(block('Assigned material',select('Scene materials','material',option('','Choose material',!m)+scene.materials.map(a=>option(a.id,a.name,a.id===m?.id)).join(''))+
    button('assign','Assign to selection','secondary wide'))+
    (m?block('Surface properties',field('Color','colour',toSRGB(m.base_color),'color')+
      '<div class="cols">'+field('Roughness','rough',m.roughness,'number','step="0.05"')+field('Metallic','metal',m.metallic,'number','step="0.05"')+'</div>'+
      field('Opacity','opacity',m.base_color[3],'number','step="0.05"')+
      hint('Shared by '+scene.objects.filter(a=>a.material_id===m.id).length+' object(s). Make a copy to change only this object.')+
      '<div class="inline">'+button('applyMat','Update','primary')+button('copyMat','Make a copy')+'</div>'):'')+
    (m?block('Base texture',hint(m.embedded_base?'Embedded image assigned.':'Optional local PNG, JPEG or WebP. Up to 4 MiB original; stores original and bounded 128 px preview.')+
      '<input id="texture" type="file" hidden accept="image/png,image/jpeg,image/webp">'+button('chooseTexture',m.embedded_base?'Replace image':'Import image','secondary wide')+
      (m.embedded_base?button('removeTexture','Clear image','delete wide'):'')+
      hint('Applies to this shared material. Import sets the tint to white; edit it above. Textures require material preview on a compatible GPU.')):'')+
    block('Library',hint('Apply a new, editable material to this object.')+'<div class="palette">'+presets.map(p=>'<button id="mat_'+p.id+'" class="secondary" title="'+esc(p.name)+'"><span style="background:'+p.swatch+'"></span>'+esc(title(p.id))+'</button>').join('')+'</div>'));
  const apply=(material:{id:string})=>action('transaction',{commands:[{op:'upsert_material',args:material},{op:'assign_material',args:{id,material_id:material.id}}]});
  click('assign',()=>action('assign_material',{id,material_id:value('material')}));
  if(m){
    const image=el<HTMLInputElement>('texture');
    click('chooseTexture',()=>image.click());
    image.onchange=trap(async()=>{
      const file=image.files?.[0];image.value='';if(!file)return;
      const {embedded_base,master_base}=await importSurfaceImage(file);
      if(!image.isConnected)throw new Error('Selection changed. Reselect the material before importing.');
      await action('modify_material',{id:m.id,embedded_base,master_base,base_color:[1,1,1,m.base_color[3]]});
    });
    if(m.embedded_base)click('removeTexture',()=>action('modify_material',{id:m.id,embedded_base:null,master_base:null}));
    const values=()=>{
      const tint=value('colour');
      const colour=tint.toUpperCase()===toSRGB(m.base_color).toUpperCase()?m.base_color.slice(0,3):toLinear(tint);
      return {base_color:[...colour,number('opacity')],roughness:number('rough'),metallic:number('metal')};
    };
    click('applyMat',()=>action('modify_material',{id:m.id,...values()}));
    click('copyMat',()=>apply({...m,...values(),id:uid('surface'),name:m.name+' copy'} as typeof m));
  }
  for(const p of presets)click('mat_'+p.id,()=>apply(makeMaterial(p.id,uid(p.id))));
}
