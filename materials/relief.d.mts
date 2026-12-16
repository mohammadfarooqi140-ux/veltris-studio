import type {Tile,RGB} from './index.mjs';
type PatchOptions={columns?:number;rows?:number;width?:number;height?:number;depth?:number;
    zero?:number;folds?:number;sag?:number;pinned?:boolean};
export function displacedPatch(tile:Tile,options?:PatchOptions):{vertices:RGB[];faces:number[][];uvs:number[]};
export function foldedClothCommands(options:{id?:string;materialId:string;seed?:number;detail?:0|1|2}):{op:string;args:Record<string,unknown>}[];
