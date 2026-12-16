export * from './masters.mjs';
export type Preset='wood'|'limestone'|'aged_plaster'|'metal'|'terracotta'|'fabric'|'glass'|'water';
export type RGB=[number,number,number];
export type RGBA=[number,number,number,number];
export type MapSource='base_color'|'normal'|'ao'|'orm'|'height'|'roughness'|'metallic'|'emissive'|'opacity';
export type Material={
 id:string; name:string; base_color:RGBA; roughness:number; metallic:number;
 master_base?:import('./masters.mjs').MasterBase|null; embedded_base?:EmbeddedBase|null; normal_strength:number; ior:number; preset:Preset; emissive:RGB;
 texture_scale:[number,number]; maps:Partial<Record<MapSource,string>>
};
export type Bake={base_color:Uint8Array;normal:Uint8Array;orm:Uint8Array;height:Uint8Array};
export const presets: ReadonlyArray<Readonly<{id:Preset; name:string; swatch:string}>>;
export function makeMaterial(preset:string,id?:string,overrides?:Partial<Material>): Material;
export function validateMaterial(material:Material):Material;
export function toLinear(hex:string):RGB;
export function toSRGB(color:ArrayLike<number>):string;
export function bakeMaterial(preset:Preset,size?:number,seed?:number):Bake;
export function bakeMaterial(preset:string,size?:number,seed?:number):Bake|null;
export type Tile={width:number;height:number;data:Uint8Array};
export function readImage(blob:Blob,maximumSize?:number):Promise<Tile>;
export function sample(tile:Tile,u:number,v:number):RGBA;
export function mipChain(tile:Tile,mode?:'normal'|'srgb'|'linear'):Generator<Tile>;
export function encodeTile(tile:Tile):Uint8Array;
export function decodeTile(source:Uint8Array):Tile;
export function projectUV(point:RGB,normal:RGB,projection?:'box'|'xz'|'xy'|'cylindrical'|'spherical',scale?:number):[number,number];
export class TexturePool {
  constructor(limitBytes?:number);
  readonly used:number; readonly count:number;
  get(preset:string,size?:number,seed?:number):Bake;
  stream(preset:string,size?:number,seed?:number,signal?:AbortSignal):AsyncGenerator<{size:number;maps:Bake}>;
  invalidate(preset?:string):void;
}
export type EmbeddedBase={codec:'vst1';data:string};
export function importBaseColor(file:Blob):Promise<EmbeddedBase>;
export function encodeBaseColor(tile:Tile):EmbeddedBase;
export function decodeBaseColor(record:unknown):Tile|null;
