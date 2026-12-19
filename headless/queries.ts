import metadata from '../package.json' with {type:'json'};
import type {Args,Command,Entity,Reply} from '../app/contracts';
import type {Broker} from '../app/broker';
import {ensure,failure,only,record,Fault} from '../app/guard';
import {describe,type Registry} from './catalog';

export const responseLimit=65536;
export const protocol='veltris.headless/1';
export function integer(v:unknown,max:number,name:string,min=0){
  ensure(typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max,name+' must be '+min+'..'+max);
  return v;
}
function text(v:unknown,key='id',max=180){
  ensure(typeof v==='string'&&v.length<=max&&!!v.trim()&&!/[\u0000-\u001f\u007f]/.test(v),'Invalid '+key);
  return v;
}
function page<T>(rows:T[],a:Args){
  const offset=integer(a.offset??0,1000000,'offset'), limit=integer(a.limit??16,40,'limit',1);
  const items=rows.slice(offset,offset+limit);
  return {total:rows.length,offset,next_offset:offset+items.length<rows.length?offset+items.length:null,items};
}
function normalize(s:string){
  return s.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase();
}
function matches(filter:unknown){
  const q=filter===undefined?'':normalize(text(filter,'filter'));
  return (s:string)=>!q||normalize(s).includes(q);
}
type Row=Omit<Entity,'metadata'>;
type NativePage={revision:number;scene_id:string;objects:Row[];total:number;next_offset:number|null};
type Index={revision:number;scene_id:string;rows:Row[];byId:Map<string,Row>};

/** Bounded reply encoding shared by Engine and the light CLI path. */
export function encodeReply(r:Reply):string{
  const out=JSON.stringify(r);
  if(Buffer.byteLength(out)<=responseLimit)return out;
  return JSON.stringify(failure(new Fault('result_limit','Reply could not be bounded; check session_status before retrying edits.'),r.id));
}
/** Pure discovery: no Broker, native worker or scene needed (Alpha.6).
 * Queries.execute and the CLI fast path share these so both answer alike. */
export function capabilitiesResult(operations:Registry,a:Args){
  only(a,['offset','limit','filter','kind']);
  const accepts=matches(a.filter);
  ensure(a.kind===undefined||['read','edit','file','job','session'].includes(String(a.kind)),'Unknown kind');
  const rows=Object.entries(operations).map(([op,{kind,about}])=>({op,kind,about}))
    .filter(c=>(a.kind===undefined||c.kind===a.kind)&&accepts(c.op+' '+c.about))
    .sort((l,r)=>l.op.localeCompare(r.op,'en'));
  return {protocol,...page(rows,a)};
}
export function describeResult(operations:Registry,a:Args){
  only(a,['op']);const name=text(a.op,'op');
  ensure(Object.hasOwn(operations,name),'Unknown operation '+name,'unknown_operation');
  return describe(name,operations[name]);
}
export async function checked<T>(broker:Broker,cmd:Command){
  const r=await broker.run(cmd);
  if(!r.ok)throw new Fault(r.error?.code??'failed',r.error?.message??'Command failed');
  return r.result as T;
}
export class Queries{
  private index?:Index;
  constructor(private broker:Broker,private operations:Registry){}
  invalidate(){this.index=undefined;}
  private async getIndex(cmd:Command){
    // Pin both scene and revision; no floating cursor after a concurrent edit.
    if(this.index){
      const info=await checked<{revision:number}>(this.broker,{...cmd,op:'ping',args:{}});
      if(this.index.revision===info.revision)return this.index;
    }
    const rows:Row[]=[];
    let revision=cmd.expected_revision,scene_id:string|undefined,offset=0;
    for(;;){
      const next=await checked<NativePage>(this.broker,{...cmd,op:'query_catalog',args:{limit:256,offset},expected_revision:revision});
      ensure(Array.isArray(next.objects)&&next.objects.length<=256,'Invalid object catalog','protocol');
      if(scene_id===undefined){scene_id=next.scene_id; revision=next.revision;}
      ensure(next.revision===revision&&next.scene_id===scene_id,'Scene changed while paging','revision_conflict');
      rows.push(...next.objects);
      if(next.next_offset==null)break;
      ensure(next.next_offset>offset&&next.next_offset<=1000000,'Invalid object cursor','protocol');
      offset=next.next_offset;
    }
    return this.index={scene_id:scene_id!,revision:revision!,rows,byId:new Map(rows.map(o=>[o.id,o]))};
  }
  private async search(cmd:Command){
    const a=cmd.args;
    only(a,['filter','kind','parent_id','mesh_id','material_id','visible','query','offset','limit']);
    for(const k of ['kind','mesh_id','material_id','parent_id'])if(a[k]!==undefined&&!(k==='parent_id'&&a[k]===null))text(a[k],k);
    ensure(a.visible===undefined||typeof a.visible==='boolean','Expected visible boolean');
    const terms=a.query===undefined?[]:normalize(text(a.query,'query')).split(/\s+/);
    const filter=matches(a.filter);
    const {scene_id,revision,rows,byId}=await this.getIndex(cmd);
    const found=rows.filter(row=>{
      for(const k of ['kind','parent_id','mesh_id','material_id','visible'] as const)if(a[k]!==undefined&&row[k]!==a[k])return false;
      if(!filter(row.id+' '+row.name))return false;
      if(!terms.length)return true;
      let path=[row.id,row.name,row.material_id,row.mesh_id,row.kind].join(' ');
      let current=row;
      for(let depth=0;depth<128&&current.parent_id;depth++){
        const p=byId.get(current.parent_id);
        if(!p)break;
        path+=' '+p.id+' '+p.name;
        current=p;
      }
      const data=normalize(path);
      return terms.every(t=>data.includes(t));
    });
    return {revision,scene_id,...page(found,a)};
  }
  private async links(cmd:Command){
    const a=cmd.args;
    only(a,['id','relation','offset','limit']);
    const id=text(a.id);
    const relation=a.relation===undefined?'':text(a.relation);
    ensure(!relation||['parent','ancestor','child','same_mesh','same_material'].includes(relation),'Unknown relation');
    const {scene_id,revision,rows,byId}=await this.getIndex(cmd);
    const row=byId.get(id);
    ensure(row,'Object not found: '+id,'not_found');
    const hits:{relation:string;id:string;name:string}[]=[];
    const add=(kind:string,o:Row)=>{if(!relation||relation===kind)hits.push({relation:kind,id:o.id,name:o.name});};
    let ancestor=row;
    for(let n=0;ancestor.parent_id&&n<128;n++){
      const p=byId.get(ancestor.parent_id);
      if(!p)break;
      add(n?'ancestor':'parent',p); ancestor=p;
    }
    for(const o of rows){
      if(o.id===id)continue;
      if(o.parent_id===id)add('child',o);
      if(row.mesh_id&&o.mesh_id===row.mesh_id)add('same_mesh',o);
      if(row.material_id&&o.material_id===row.material_id)add('same_material',o);
    }
    return {revision,scene_id,id,mesh_id:row.mesh_id,material_id:row.material_id,...page(hits,a)};
  }
  async execute(cmd:Command):Promise<Reply|undefined>{
    const {op,args:a,id,expected_revision}=cmd;
    const ok=(result:unknown):Reply=>({id,ok:true,result});
    if(['capabilities','projects','describe','version'].includes(op))ensure(expected_revision===undefined,'Not a revisioned command');
    switch(op){
      case 'version':{
        only(a,[]);
        const native=await checked(this.broker,{id,op:'ping',args:{}});
        return ok({product:'Veltris Studio',release:metadata.version,tag:'v'+metadata.version,
          project:6,compatibility:'project is the headless compatibility level, not the product version',protocol,native,bun:Bun.version,platform:process.platform,
          operation_count:Object.keys(this.operations).length,max_line_bytes:8388608,max_response_bytes:responseLimit,
          isolation:'local trusted workspace; no network listener',gpu:'none (CPU route)',profile:this.broker.status().compute.mode});
      }
      case 'capabilities':return ok(capabilitiesResult(this.operations,a));
      case 'describe':return ok(describeResult(this.operations,a));
      case 'projects':{
        only(a,['offset','limit','filter']); const accepts=matches(a.filter);
        return ok(page(this.broker.files.list().filter(p=>accepts(p.name)),a));
      }
      case 'find_objects': return ok(await this.search(cmd));
      case 'object_links': return ok(await this.links(cmd));
      case 'mesh_page':{
        only(a,['id','offset','limit','source','field']);
        const field=text(a.field,'field');
        const source=a.source??false;
        ensure(typeof source==='boolean','source must be boolean');
        ensure(['vertices','faces'].includes(field)||source&&['normals','uvs','modifiers'].includes(field),'Unsupported field; use source:true for uvs, normals or modifiers');
        const {revision}=await checked<{revision:number}>(this.broker,{...cmd,op:'ping',args:{}});
        const mesh=await checked<Args>(this.broker,{...cmd,op:'query_mesh',args:{id:text(a.id),source},expected_revision:revision});
        const entries=mesh[field];
        ensure(record(mesh)&&Array.isArray(entries),'Mesh field unavailable','not_found');
        return ok({id:a.id,revision,source,field,...page(entries,a)});
      }
      default:return undefined;
    }
  }
}
