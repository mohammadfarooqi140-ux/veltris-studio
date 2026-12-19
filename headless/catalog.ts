/**
 * Closed CLI vocabulary. Every exposed operation has an access class and named
 * arguments; execution is still validated by Broker and the native engine.
 */
import {ensure} from '../app/guard';
export type Kind='read'|'edit'|'file'|'job'|'session';
export type Spec={kind:Kind; about:string; args:Record<string,string>};
export type Registry=Record<string,Spec>;
const base:Registry=Object.create(null);
function add(kind:Kind,ops:string,about:string,args:Spec['args']={}){
  for(const op of ops.split(' ')) {
    ensure(!Object.hasOwn(base,op),'Duplicate command '+op);
    base[op]={kind,about,args};
  }
}
const read=(ops:string,note:string,args?:Spec['args'])=>add('read',ops,note,args);
const edit=(ops:string,note:string,args?:Spec['args'])=>add('edit',ops,note,args);
const page={'offset?':'integer >= 0','limit?':'integer 1..40; default 16'};
const id={id:'object id'};
const filter={'filter?':'substring','kind?':'object kind'};
const name={name:'new plain basename, 1..80 characters'};
read('version','Protocol, product, native core and scene versions; installed operation count.');
read('capabilities','Page through operations by substring and access class.',{...page,'filter?':'substring','kind?':'read | edit | file | job | session'});
read('describe','Discover one command and its named arguments.',{op:'command name'});
read('projects','Page through named editable project files, newest first.',{...page,'filter?':'substring'});
read('find_objects','Filter objects by hierarchy, references and all semantic tokens. Returns local transforms.',{
 ...page,...filter,'parent_id?':'id or null for roots','mesh_id?':'mesh id','material_id?':'material id','visible?':'boolean','query?':'words across object, ancestor names and asset ids'
});
read('object_links','Page through ancestors, children and users of shared resources.',{...id,...page,'relation?':'parent | ancestor | child | same_mesh | same_material'});
read('mesh_page','Page through one local polygon mesh, without serializing it to the caller.',{...page,...id,field:'vertices | faces | uvs | normals | modifiers','source?':'boolean (default false); uvs, normals and modifiers require source:true'});
read('result_page','Read a base64 chunk of a large reply retained in this process.',{token:'result token','offset?':'byte offset','limit?':'bytes 1..32768'});
read('candidate_preview','Preview live model/craft command token without committing.',{token:'current-process candidate token'});
edit('candidate_apply','Commit live model/craft command token in one native edit transaction.',{token:'current-process candidate token','name?':'transaction name'});
read('ping','Probe the native worker and active scene revision.');
read('stats validate_scene','Check scene, counts, unique triangles, history and estimated bytes.');
read('open_project recover_project','Open protected source or its backup outside an active session. Use session_create with source to edit a copy.',{name:'existing basename'});
read('query_scene','Detailed evaluated snapshot (large replies returned by token). Prefer find_objects.');
read('query_catalog','Compact native object page: no mesh buffers or image bytes.',{...filter,'offset?':'integer >= 0','limit?':'integer 1..256'});
read('query_object','Read one full object, including metadata.',id);
read('query_mesh','Read one source or evaluated mesh. Supply id OR mesh_id.',{'id?':'object id','mesh_id?':'mesh id','source?':'boolean'});
read('query_dependencies','Direct parent, children, mesh, material and other instances.',id);
read('inspect_geometry','Check evaluated object topology.',id);
read('generate_preview','Derived LOD proxy only. Omit expected_revision to allow caching.',{...id,'max_triangles?':'integer >= 12','mode?':'profile'});
const view={'view?':'front | top | right | perspective','mode?':'material | solid | wireframe','camera_id?':'camera object id','width?':'integer 64..2048','height?':'integer 64..2048'};
read('render_view','CPU PNG, up to 2 megapixels. Optional playback in seconds.',{...view,'time?':'number 0..600','clip_id?':'clip id with time'});
read('render_region','CPU static regional PNG preview.',{...view,region:'{center:[x,y,z],radius:number,detailRadius?:number}'});
read('preview_transaction','Dry run 1..256 native edits; no commit. Returns compact scene overview.',{commands:'array of {op,args}'});
read('ai_context','P02 semantic aliases, scene counts and proposal tools.',{'query?':'text','offset?':'integer >= 0','limit?':'integer 1..80'});
read('ai_propose','Stage reviewed intent at expected_revision. Does not commit.',{intent:'text 1..440','commands?':'array of {op,args}','steps?':'text[]','focus_id?':'object id','camera_id?':'camera id','mode?':'profile','iterations?':'integer 0..4'});
read('ai_review','Fetch a live proposal for inspection.',{proposal_id:'proposal id'});
add('job','ai_cancel','Cancel a live proposal.',{proposal_id:'proposal id'});
edit('ai_apply','Consume a live approved proposal with matching snapshot.',{proposal_id:'proposal id',digest:'reviewed SHA256',approve:'literal true'});
add('file','save_project','Save a new editable project in projects/. Never replaces an existing file.',name);
add('file','export_asset','Legacy static GLB snapshot in exports/.',{...name,'format?':'glb'});
add('file','export_living_glb','GLB with supported hierarchy, surface and motion data.',{...name,'profile?':'game | archive','region?':'regional options (static only)'});
edit('transaction batch','Atomic native edit group. One revision, one checkpoint.',{commands:'array of 1..10000 native {op,args} edits','name?':'text 1..96'});
edit('undo redo','Move through persistent working-copy history.');
edit('rename_scene','Change scene label and optionally logical id.',{name:'scene name','id?':'scene id'});
edit('update_metadata','Set the bounded creation record.',{key:'studio_creation',value:'object <= 32768 bytes'});
edit('import_obj','Parse inline OBJ polygon data without material or external file loading.',{source:'OBJ text','name?':'text','id?':'object id'});
const tr={'position?':'vec3 metres','rotation?':'vec3 XYZ radians','scale?':'vec3','transform?':'{position?,rotation?,scale?}'};
const common={'id?':'object id','name?':'text','parent_id?':'object id or null','material_id?':'material id or null','mesh_id?':'mesh id','kind?':'object kind','visible?':'boolean','locked?':'boolean','metadata?':'object',...tr};
const camera={'fov?':'number','near?':'number','far?':'number','target?':'vec3'};
const light={'type?':'light type','color?':'vec3','intensity?':'number','target?':'vec3'};
const attrs={'uvs?':'vec2[]','normals?':'vec3[]','modifiers?':'array of {op,args,enabled?}'};
const mesh={'vertices?':'vec3[]','faces?':'index[][]','positions?':'flat XYZ array','indices?':'flat triangle index array','mesh?':'mesh record',...attrs};
edit('create_object','Create a group, or reference a mesh by mesh_id.',common);
edit('create_camera','Create a camera with local transform.',{...common,...camera});
edit('create_light','Create a light.',{...common,...light});
edit('create_primitive','Create editable parametric geometry.',{...common,...attrs,primitive:'box | cube | plane | sphere | cylinder | cone | torus','size?':'number or vec3','radius?':'number','height?':'number','minor_radius?':'number','segments?':'integer','rings?':'integer'});
edit('create_curve','Create a swept capped tube.',{...common,...attrs,points:'vec3[]','radius?':'number','samples?':'integer','segments?':'integer'});
edit('create_mesh','Create a polygon object with vertices + faces or positions + indices.',{...common,...mesh});
edit('create_extrusion','Extrude an [x,z] profile along Y with ear-clipped caps; concave profiles and holes supported. Parameters stay editable via set_generator.',{...common,...attrs,profile:'[x,z][] simple polygon','holes?':'[x,z][][]','height?':'number metres, sign is direction','depth?':'alias for height','base_y?':'number','top_scale?':'number taper','twist_deg?':'number','steps?':'integer rings'});
edit('create_gear','Parametric involute spur/helical gear, axis Y. Parameters stay editable via set_generator.',{...common,...attrs,'module?':'number metres','teeth?':'integer 6..64','thickness?':'number metres','bore_diameter?':'number metres','pressure_angle_deg?':'number 5..35','backlash?':'fraction 0..<0.5','helix_angle_deg?':'number -45..45'});
edit('create_bolt','Hex-head bolt with helical thread, axis Y, tip at origin. Parameters stay editable via set_generator.',{...common,...attrs,'diameter?':'number metres','pitch?':'number metres','length?':'number metres shaft','thread_length?':'number metres','head_height?':'number','across_flats?':'number','segments?':'integer multiple of 6','handedness?':'right | left'});
edit('create_nut','Hex nut with helical internal thread, axis Y. Parameters stay editable via set_generator.',{...common,...attrs,'diameter?':'number metres','pitch?':'number metres','height?':'number metres','across_flats?':'number','clearance?':'number metres','segments?':'integer multiple of 6','handedness?':'right | left'});
edit('upsert_mesh','Create or replace shared geometry via vertices + faces or positions + indices.',{'id?':'mesh id',...mesh});
edit('delete_mesh','Delete unreferenced mesh.',{id:'mesh id'});
edit('delete_object','Delete object; descendants require explicit cascade.',{...id,'cascade?':'boolean'});
edit('transform_object','Set local transform fields, not deltas.',{...id,...tr});
const {'id?':_,...changes}=common;
edit('update_object','Change object properties. Camera and light arguments depend on object kind.',{...id,...changes,...camera,...light});
const {'mesh_id?':__,...copyFields}=changes;
edit('duplicate_object','Copy an object with independent mesh.',{...id,'new_id?':'object id',...copyFields});
edit('create_instance','Create a mesh instance sharing geometry.',{...id,'new_id?':'object id',...copyFields});
const material={'name?':'text','base_color?':'vec4 linear RGBA 0..1','metallic?':'number 0..1','roughness?':'number 0..1','preset?':'text','embedded_base?':'tile object','master_base?':'master object'};
edit('create_material upsert_material','Create or update a PBR surface.',{'id?':'material id',...material});
edit('modify_material','Change material for all users.',{id:'material id',...material});
edit('delete_material','Delete an unreferenced material.',{id:'material id'});
edit('assign_material','Change the target object surface.',{...id,material_id:'material id or null'});
const target={...id,'linked?':'boolean, false detaches shared source'};
const shape=(op:string,note:string,args:Spec['args']={})=>edit(op,note,{...target,...args});
shape('bake_modifiers','Commit evaluated mesh, removing the editable stack.');
shape('set_generator','Modify generator parameters.',{args:'object of generator fields (primitive, curve, extrusion, gear, bolt, nut)'});
shape('add_modifier','Append reversible mesh operator.',{op:'operator name',args:'operator arguments excluding id and linked','enabled?':'boolean'});
shape('set_modifier','Update a stack entry.',{index:'integer >= 0','args?':'operator arguments','enabled?':'boolean'});
shape('remove_modifier','Remove a stack entry.',{index:'integer >= 0'});
shape('loop_cut','Cut quad strip.',{edge:'[index,index]'});
shape('extrude_faces','Extrude a coherent region, by distance or offset.',{faces:'index[]','distance?':'number','offset?':'vec3'});
shape('inset_faces','Inset faces by factor or absolute distance, optional recess depth.',{faces:'index[]','factor?':'number 0..1','distance?':'number metres','depth?':'number, positive recesses'});
shape('bevel_edges','Bevel closed-manifold edges: all non-flat, explicit edges, or angle_deg selection; round/flat profile segments.',{width:'number metres','segments?':'integer 1..16','profile?':'round | flat','edges?':'[index,index][]','angle_deg?':'number 0..180'});
shape('chamfer_edges','Single flat chamfer cut, same selection options as bevel_edges.',{width:'number metres','edges?':'[index,index][]','angle_deg?':'number 0..180'});
shape('shell_mesh','Hollow a solid to a wall thickness; open_faces rims an opening.',{thickness:'number metres','direction?':'inward | outward','open_faces?':'index[]'});
shape('subdivide_surface','Catmull-Clark or linear refinement; crease_edges stay sharp.',{'levels?':'integer','method?':'catmull_clark | linear','crease_edges?':'[index,index][]'});
shape('mirror_mesh','Reflect over plane.',{axis:'x | y | z','offset?':'number','duplicate?':'boolean'});
shape('array_mesh','Linear (one/two directions) or radial repetition merged into one mesh, including original.',{'mode?':'linear | radial',count:'integer','offset?':'vec3','count2?':'integer','offset2?':'vec3','axis?':'x | y | z','center?':'vec3','angle?':'radians arc','radius?':'number'});
shape('move_vertices','Offset selected vertices.',{vertices:'index[]',offset:'vec3'});
shape('edit_selection','Transform selection.',{'vertices?':'index[]','edges?':'[index,index][]','faces?':'index[]','grow?':'integer','pivot?':'vec3','scale?':'vec3','rotation?':'vec3','offset?':'vec3'});
shape('sculpt_brush','One local dab. Grab needs delta, flatten needs normal.',{brush:'grab | smooth | inflate | crease | flatten',center:'vec3',radius:'number',strength:'number 0..1','delta?':'vec3','normal?':'vec3','mask?':'index[]','weights?':'number[]','symmetry?':'none | x | y | z'});
const tex={'offset?':'vec2','pivot?':'vec2','scale?':'vec2','rotation?':'number radians'};
shape('project_uv','Write per-vertex UVs after topology edits.',{projection:'xy | xz | yz | spherical | cylindrical',...tex});
shape('transform_uv','Transform whole UV map or subset.',{'vertices?':'index[]','island?':'vertex index',...tex});
shape('repair_mesh','Quantized weld and cleanup.',{'epsilon?':'number'});
shape('triangulate','Replace polygons by triangles.');
shape('apply_boolean','Native box CSG, not arbitrary mesh CSG.',{operation:'union | intersection | difference',cutter:'local box mesh object'});
edit('set_animation','Install native rig and clip records.',{animation:'{version:1,active,rigs,clips}'});
edit('set_animation_clip','Replace clip or select existing clip_id.',{'clip?':'{id,name,duration,loop,tracks}','clip_id?':'clip id'});
edit('set_animation_key','Insert or replace a key in an existing track.',{clip_id:'clip id',target:'object id',channel:'position | rotation | scale | target',time:'number seconds',value:'vec3'});
edit('clear_animation','Remove native animation record.');
const profile={'mode?':'Eco | Balanced | Maximum | Distributed | Custom','settings?':'Custom profile settings','name?':'local Custom profile'};
const task={...profile,kind:'mesh_stats | bake_checker','size?':'integer 16..4096','positions?':'number[] for mesh_stats','indices?':'integer[] for mesh_stats','priority?':'normal | background | interactive','retries?':'integer 0..2'};
read('compute_status','Inspect CPU, mode, pressure, cache and scheduler.');
read('compute_plan','Inspect current or prospective effective limits.',profile);
add('job','set_computation_mode','Change process-local profile. Distributed uses local workers only.',{mode:profile['mode?'],'settings?':'Custom profile settings','name?':'local Custom profile'});
add('job','load_profile','Apply existing local Custom profile.',{name:'profile name'});
read('worker_discover','Check explicit opt-in bounded local worker.',profile);
read('compute_strategy','Estimate resources for a closed worker job.',task);
add('job','submit_job','Queue a local task; keep process alive until complete.',task);
read('job_status job_result','Read progress or collect output in this process.',{id:'job id'});
add('job','cancel_job','Cancel queued or running local task.',{id:'job id'});
/** Domain implementations keep concise dispatcher descriptions. Fill out the
 * nested option vocabulary here without granting access to unregistered routes. */
const schemas:Record<string,Spec['args']>={
 model_compile:{id:'object id',name:'display name',recipe:'{shape:loft,sections,options?,modifiers?} or {shape:sweep,path,radius,options?,modifiers?}','placement?':'{material_id?,parent_id?,transform?}'},
 model_pattern:{id:'source object id',prefix:'instance id prefix',pattern:'{kind:radial,count,radius,...} | {kind:linear,count,step,...} | {kind:scatter,count,seed,...}','target?':'surface id for scatter'},
 diagnose_mesh:{id:'object id','maxPairs?':'integer pair budget 0..200000'},
 inspect_views:{folder:'fresh folder basename','views?':'array: front, rear, left, right, top, bottom, perspective, orthographic, isometric, camera, detail','modes?':'array: beauty, silhouette, wireframe, normals, depth, material-id, object-id, face-id, uv, shadow, contact',
   'width?':'integer pixels','height?':'integer pixels','objectIds?':'object ids to isolate','focusIds?':'object ids to frame','transparent?':'boolean','lighting?':'studio | environment','quality?':'draft | final','time?':'seconds 0..600','clip_id?':'clip id with time','cameraId?':'camera object id','turntable?':'integer view count',
   'descendants?':'boolean','azimuth?':'degrees','elevation?':'degrees','orbit?':'boolean','margin?':'fraction','fov?':'degrees','orientationId?':'object id','frameBounds?':'{min:vec3,max:vec3}','projection?':'orthographic | perspective'},
 render_delivery:{folder:'output folder basename','profiles?':'array: draft, geometry, material, final, offline, animation, turntable, source, glb','width?':'integer 64..4096','height?':'integer 64..4096','fps?':'integer 1..60','duration?':'seconds up to 120','animationClip?':'native clip id with animation profile','cameraId?':'camera object id','detailIds?':'object id array','budgetMiB?':'integer 64..4096','diskMiB?':'integer 1..8192'},
 craft_material:{id:'material id',kind:'brass | copper | iron | wood | fabric | stone | paint','name?':'text','color?':'#RRGGBB','seed?':'integer','size?':'128 | 256 | 512 | 1024','layers?':'{kind,amount,color?,scale?,seed?}[]','wear?':'number','dirt?':'number','scratches?':'number','grain?':'number','patina?':'number','roughness?':'number','metallic?':'number','relief?':'number','repeat?':'vec2','replace?':'boolean'},
 craft_mechanism:{id:'clip id',duration:'seconds',parts:'array: spin, rock, slide, sliderCrank, follow or ik parts','name?':'text','fps?':'integer','turns?':'number','phase?':'number','loop?':'boolean','tracks?':'tracks[]','replace?':'boolean'},
 craft_physics:{id:'clip id',duration:'seconds',bodies:'array of {target,radius,position?,velocity?,mass?,bounce?,drag?,buoyancy?,trajectory?}','name?':'text','fps?':'integer','gravity?':'number','wind?':'vec3','floor?':'number','iterations?':'integer','substeps?':'integer','links?':'array of {a,b,length,compliance?}','water?':'{level,amplitude?,frequency?}','replace?':'boolean'},
 craft_character:{id:'root object id','name?':'text','origin?':'vec3','yaw?':'radians','height?':'number 1..2.3 metres','build?':'number 0.72..1.4','head?':'number 0.86..1.14','action?':'walk | run | idle | reach | look | turn','coat?':'#RRGGBB','skin?':'#RRGGBB','hair?':'#RRGGBB','expression?':'neutral | curious | surprised'},
};
export function catalog(...plugins:Registry[]):Registry{
  const out:Registry=Object.assign(Object.create(null),base);
  for(const plugin of plugins)for(const [op,spec] of Object.entries(plugin)){
    ensure(!Object.hasOwn(out,op)&&/^[a-z][a-z0-9_]{0,63}$/.test(op),'Duplicate or invalid extension '+op);
    ensure(['read','edit','file','job','session'].includes(spec.kind)&&spec.about&&spec.args,'Invalid extension '+op);
    out[op]=Object.hasOwn(schemas,op)?{...spec,args:schemas[op]}:spec;
  }
  return out;
}
export function describe(op:string,spec:Spec){
  const fields=Object.entries(spec.args).map(([name,format])=>({name:name.replace(/\?$/,''),required:!name.endsWith('?'),format}));
  const pinned=(spec.kind==='edit'||spec.kind==='session'&&!['session_create','session_resume'].includes(op)||['save_project','export_living_glb','export_asset','ai_propose','candidate_preview','project06_image','project06_exchange'].includes(op));
  const required=fields.filter(f=>f.required);
  return {op,kind:spec.kind,about:spec.about,fields,
    expected_revision:pinned?'required':'optional or not applicable',
    args_schema:{type:'object',additionalProperties:false,required:required.map(f=>f.name),properties:Object.fromEntries(fields.map(f=>[f.name,{description:f.format}]))},
    envelope:{id:1,op,...(pinned?{expected_revision:'<current revision number>'}:{}),args:Object.fromEntries(required.map(x=>[x.name,'<'+x.format+'>']))}};
}
