import type {Material,Tile,EmbeddedBase} from './index.mjs';
export type MasterBase={mime:'image/png'|'image/jpeg'|'image/webp';width:number;height:number;data:string};
export function masterBytes(master:MasterBase):Uint8Array;
export function preserveImage(file:Blob):Promise<MasterBase>;
export function importSurfaceImage(file:Blob):Promise<{master_base:MasterBase,embedded_base:EmbeddedBase}>;
export function weatheredLimestone(id?:string,seed?:number):Material & {master_base:MasterBase;embedded_base:EmbeddedBase};
export function bakeOriginal(tile:Tile):MasterBase;
