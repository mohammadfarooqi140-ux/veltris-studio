/** Wire types shared with native scene and clients. Geometry is Y-up, metres, XYZ radians. */
export type Args = Record<string, unknown>;
export type Command = {id: string | number; op: string; args: Args; expected_revision?:number};
export type Reply<T = unknown> = {
  id: string | number | null;
  ok: boolean;
  result?: T;
  error?: {code:string; message:string; details?:unknown};
  meta?: {ms:number; seq:number; project:string|null; dirty:boolean};
};
export type Vector = [number,number,number];
export type Transform = {position:Vector; rotation:Vector; scale:Vector};
export type Entity = {
  id:string; name:string; kind:string; parent_id:string|null; visible:boolean; locked:boolean;
  transform: Transform; material_id:string|null; mesh_id:string|null; metadata:Args;
};
export type Material = {
  id:string; name:string; base_color:[number,number,number,number];
  roughness:number; metallic:number; preset?:string; embedded_base?:unknown; master_base?:unknown;
};
export type Scene = {
  schema_version:number; id:string; name:string; revision:number; objects:Entity[];
  meshes:{id:string;positions:number[];indices:number[];normals:number[];uvs:number[];face_count?:number;metadata?:Args;modifiers?:{op:string;args:Args;enabled:boolean}[]}[];
  materials:Material[]; metadata:Args;
};
/** Provider boundary: implementors issue only these commands, never script text. */
export interface CommandClient {
  send<T>(request: Command, signal?: AbortSignal): Promise<Reply<T>>;
}
export class StudioClient implements CommandClient {
  constructor(private token:string, private host='') {}
  async request<T>(path:string, body?:unknown, signal?:AbortSignal):Promise<T> {
    const response=await fetch(this.host+'/api/'+path,{
      method:body===undefined?'GET':'POST',
      headers:{'X-Veltris-Token':this.token,'Content-Type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body), signal, cache:'no-store',redirect:'error'
    });
    const reply=await response.json();
    if(!response.ok) throw new Error(reply.error?.message??('HTTP '+response.status));
    return reply as T;
  }
  send<T>(request:Command,signal?:AbortSignal) {
    return this.request<Reply<T>>('command',request,signal);
  }
}
