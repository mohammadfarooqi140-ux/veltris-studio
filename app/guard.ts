import {existsSync,lstatSync,realpathSync, mkdirSync,readdirSync,statSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {timingSafeEqual} from 'node:crypto';
import type {Command,Args,Reply} from './contracts';

export class Fault extends Error {
  constructor(readonly code:string,message:string) {super(message);}
}
/** Canonical error reply. Lives here (Alpha.6) so light entry points such as
 * the CLI --help/capabilities path can format failures without importing the
 * Broker graph; app/broker re-exports it for existing callers. */
export function failure(error:unknown,id:string|number|null=null):Reply {
  const e=error as {code?:string;message?:string};
  return {id,ok:false,error:{code:e.code??'invalid_request',message:e.message??String(error)}};
}
export function ensure(test:unknown, message:string, code='invalid_request'):asserts test {
  if(!test) throw new Fault(code,message);
}
export function record(value:unknown):value is Args {
  return !!value && typeof value==='object' && !Array.isArray(value) && Object.getPrototypeOf(value)===Object.prototype;
}
export function only(args:Args, names:string[]) {
  for(const k of Object.keys(args)) ensure(names.includes(k),'Unexpected field: '+k);
}
function bounded(value:unknown,depth=0) {
  ensure(depth<32,'JSON nesting limit exceeded');
  if(typeof value==='number')ensure(Number.isFinite(value),'Numbers must be finite');
  if(Array.isArray(value))for(const v of value) bounded(v,depth+1);
  else if(record(value))for(const [k,v] of Object.entries(value)) {
    ensure(!['__proto__','constructor','prototype'].includes(k),'Forbidden key');
    bounded(v,depth+1);
  }
}
export function parse(input:unknown):Command {
  ensure(record(input),'Expected JSON command object');
  only(input,['id','op','args','expected_revision']);
  const {id,op,args={},expected_revision}=input;
  ensure(expected_revision===undefined||typeof expected_revision==='number'&&Number.isSafeInteger(expected_revision)&&expected_revision>=0,'Expected nonnegative revision');
  ensure(typeof id==='string'&&id.length>=1&&id.length<=128||typeof id==='number'&&Number.isSafeInteger(id),'Expected id string or integer');
  ensure(typeof op==='string'&&/^[a-z][a-z0-9_]{0,63}$/.test(op),'Expected operation name');
  ensure(record(args),'Expected args object');
  bounded(args);
  return {id,op,args,expected_revision};
}
const editable=new Set(('create_object create_primitive create_mesh create_extrusion create_gear create_bolt create_nut create_light create_camera duplicate_object create_instance delete_object '+
  'transform_object update_object upsert_mesh upsert_material assign_material modify_material '+
  'extrude_faces inset_faces bevel_edges chamfer_edges shell_mesh subdivide_surface apply_boolean mirror_mesh array_mesh move_vertices triangulate repair_mesh '+
  'add_modifier remove_modifier set_modifier set_generator bake_modifiers create_curve loop_cut create_material delete_material delete_mesh rename_scene update_metadata sculpt_brush edit_selection project_uv transform_uv set_animation set_animation_clip set_animation_key clear_animation').split(' '));
export const queries=new Set(['ping','query_scene','query_catalog','query_object','query_mesh','query_dependencies','stats','inspect_geometry','validate_scene','generate_preview','render_view','preview_transaction']);
const aliases:Record<string,string>={batch:'transaction',create_project:'new_scene',open_project:'load_scene',save_project:'save_scene',recover_project:'recover_scene',undo_operation:'undo',redo_operation:'redo'};
export const nativeName=(op:string)=>Object.hasOwn(aliases,op)?aliases[op]:op;
export function authorizeEdit(op:string,args:Args) {
  ensure(editable.has(op),'Not permitted inside edit transaction: '+op,'unknown_operation');
  ensure(!Object.hasOwn(args,'path'),'Edit operations do not take file paths');
}
export function authorizeNative(op:string,args:Args) {
  if(op==='transaction'||op==='preview_transaction') {
    only(args,['commands',...(op==='transaction'?['name']:[])]);
    if(args.name!==undefined)ensure(typeof args.name==='string'&&args.name.trim().length>=1&&args.name.length<=96&&!/[\x00-\x1f\x7f]/.test(args.name),'Invalid transaction name');
    const limit=op==='transaction'?10000:256;
    ensure(Array.isArray(args.commands)&&args.commands.length>0&&args.commands.length<=limit,'Expected 1 to '+limit+' edits');
    for(const c of args.commands) {
      ensure(record(c)&&typeof c.op==='string'&&record(c.args),'Expected transaction edit {op,args}');
      only(c,['op','args']); authorizeEdit(c.op,c.args);
    }
    return;
  }
  if(queries.has(op)||['undo','redo','new_scene'].includes(op)) {
    ensure(!Object.hasOwn(args,'path'),'Unexpected path');
    return;
  }
  authorizeEdit(op,args);
}
export function checkHost(req:Request, host:string) {
  const origin=req.headers.get('origin');
  return req.headers.get('host')===host && (!origin||origin==='http://'+host) &&
     !['cross-site','same-site'].includes(req.headers.get('sec-fetch-site')||'');
}
export function checkToken(req:Request,secret:string) {
  const actual=Buffer.from(req.headers.get('x-veltris-token')??'');
  const expected=Buffer.from(secret);
  return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
export function stem(value:unknown,ext='.veltris.json') {
  ensure(typeof value==='string','Project name is required');
  const s=value.endsWith(ext)?value.slice(0,-ext.length):value;
  ensure(/^[\p{L}\p{N}_-][\p{L}\p{N}_ -]{0,79}$/u.test(s)&&s.trim()===s&&
    !/^(?:CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])$/i.test(s),
    'Use a plain name of 1 to 80 letters, digits, spaces, underscores or dashes.','invalid_path');
  return s;
}
/** Broker permits only project-owned files; no user-selected folders, devices, streams, symlinks or hard links. */
export class Store {
  private root:string;
  constructor(root:string){ this.root=realpathSync(root); }
  private directory(folder:'projects'|'exports') {
    const dir=resolve(this.root,folder);
    if(!existsSync(dir))mkdirSync(dir);
    ensure(!lstatSync(dir).isSymbolicLink()&&realpathSync(dir)===dir&&statSync(dir).isDirectory(),'Project folder must not redirect','invalid_path');
    return dir;
  }
  file(value:unknown,format:'project'|'glb'='project') {
    const dir=this.directory(format==='project'?'projects':'exports');
    const ext=format==='project'?'.veltris.json':'.glb';
    const path=join(dir,stem(value,ext)+ext);
    for(const target of [path,path+'.bak',path+'.tmp']) {
      const st=lstatSync(target,{throwIfNoEntry:false});
      if(st)ensure(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&realpathSync(target).toLowerCase()===target.toLowerCase(),
        'Expected a local regular file','invalid_path');
    }
    return path;
  }
  list() {
    return readdirSync(this.directory('projects')).filter(file=>file.endsWith('.veltris.json')).flatMap(file=>{
      try {
        const path=this.file(file), s=statSync(path);
        return [{name:stem(file),bytes:s.size,modified:Math.floor(s.mtimeMs),backup:existsSync(path+'.bak')}];
      } catch {return [];}
    }).sort((a,b)=>b.modified-a.modified);
  }
}
