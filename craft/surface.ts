/** Periodic layered PBR tiles. Source is the versioned recipe, not a pathname.
 * Only the base master + bounded VST1 preview are stored inline. The other maps
 * are regenerated and digest-checked to avoid unaccounted native history bytes. */
import {createHash} from 'node:crypto';
import {png} from '../app/render';
import {encodeBaseColor,toLinear,type Bake,type MasterBase,type Material,type Tile} from '../materials/index.mjs';
import {valid,bounded,identifier,label,integer,num,fields} from './common';
type Kind='brass'|'copper'|'iron'|'wood'|'fabric'|'stone'|'paint';
type Mode='wear'|'dirt'|'scratch'|'grain'|'patina';
export type Layer={kind:Mode;amount:number;color?:string;scale?:number;seed?:number};
export type Surface={id:string;name?:string;kind:Kind;color?:string;seed?:number;size?:128|256|512|1024;
   wear?:number;dirt?:number;scratches?:number;grain?:number;patina?:number;roughness?:number;metallic?:number;
   relief?:number;repeat?:[number,number];layers?:Layer[]};
const palette:Record<Kind,[Material['preset'],string,number,number,number]>={
  brass:['metal','#d29d48',.36,.89,.21],copper:['metal','#b36137',.38,.9,.33],
  iron:['metal','#4c5960',.51,.81,.18],paint:['aged_plaster','#287686',.49,.12,.08],
  wood:['wood','#83512f',.62,0,0],stone:['limestone','#b1a391',.82,0,0],fabric:['fabric','#396584',.87,0,0]
};
const colors:Record<Mode,string>={wear:'#f5d095',dirt:'#392d22',scratch:'#fff1d0',grain:'#432d22',patina:'#408f83'};
const hex=(s:string)=>{valid(typeof s==='string'&&/^#[a-f\d]{6}$/i.test(s),'expected #RRGGBB');return s};
const rgb=(s:string)=>[1,3,5].map(i=>parseInt(s.slice(i,i+2),16));
const unit=(n:number,name:string)=>num(n,0,1,name);
const radians=2*Math.PI;
const bias=(t:number)=>t*t*(3-2*t);
const byte=(t:number)=>Math.round(255*bounded(t));
function hash(x:number,y:number,seed:number){
  let a=Math.imul(x,0x732d6b35)^Math.imul(y,0x60bee2bf)^Math.imul(seed,0x9e3779b1);
  a=Math.imul(a^(a>>>16),0x7feb352d);a=Math.imul(a^(a>>>15),0x846ca68b);
  return ((a^(a>>>16))>>>0)/4294967296;
}
function noise(u:number,v:number,s:number,seed:number,sy=s){
  const x=u*s,y=v*sy,i=Math.floor(x),j=Math.floor(y),fu=bias(x-i),fv=bias(y-j);
  const x0=(i%s+s)%s,y0=(j%sy+sy)%sy,x1=(x0+1)%s,y1=(y0+1)%sy;
  return ((1-fu)*hash(x0,y0,seed)+fu*hash(x1,y0,seed))*(1-fv)+
    ((1-fu)*hash(x0,y1,seed)+fu*hash(x1,y1,seed))*fv;
}
function configure(r:Surface){
  fields(r,'id name kind color seed size wear dirt scratches grain patina roughness metallic relief repeat layers');
  const id=identifier(r.id),name=label(r.name??id),kind=r.kind;
  valid(typeof kind==='string'&&Object.hasOwn(palette,kind),'invalid surface kind');
  const [preset,tint,rough,metal,rust]=palette[kind],size=r.size??128;
  valid([128,256,512,1024].includes(size),'choose resolution 128, 256, 512 or 1024');
  const color=hex(r.color??tint),seed=integer(r.seed??2909,-2147483648,2147483647,'seed');
  const roughness=unit(r.roughness??rough,'roughness'),metallic=unit(r.metallic??metal,'metallic');
  const relief=num(r.relief??1,0,5,'surface relief'),repeat=r.repeat??[1,1];
  valid(Array.isArray(repeat)&&repeat.length===2&&repeat.every(n=>n>=.001&&n<=128&&Number.isFinite(n)),'invalid repeat');
  const layers:Layer[]=[
    {kind:'grain',amount:r.grain??(kind==='wood'?.59:.24),color:kind==='wood'?'#351804':'#514840'},
    {kind:'patina',amount:r.patina??rust,color:kind==='iron'?'#9b4e2a':colors.patina},
    {kind:'dirt',amount:r.dirt??.19},
    {kind:'wear',amount:r.wear??.24,color:kind==='iron'||kind==='stone'?'#c1c4c3':colors.wear},
    {kind:'scratch',amount:r.scratches??(kind==='fabric'||kind==='stone'?.03:.19)}
  ];
  valid(Array.isArray(r.layers??[])&&(r.layers??[]).length<=8,'at most eight custom layers');
  layers.push(...(r.layers??[]));
  const stack=layers.map((l,i)=>{
    fields(l,'kind amount color seed scale');
    valid(typeof l.kind==='string'&&Object.hasOwn(colors,l.kind),'unknown layer kind');
    return {kind:l.kind,amount:unit(l.amount,'layer opacity'),seed:integer(l.seed??((seed+i*71)|0),-2147483648,2147483647,'layer seed'),
      scale:integer(l.scale??1,1,8,'layer scale'),rgb:rgb(hex(l.color??colors[l.kind]))};
  }).filter(l=>l.amount>0);
  return {id,name,preset,color,kind,size,seed,roughness,metallic,relief,repeat,stack};
}
// A bounded, content-addressed cache is shared by compilation, multi-angle
// inspection and both export profiles in a local process. Never expose its buffers.
const surfaceCache=new Map<string,Bake>();
let cacheBytes=0,hits=0,misses=0;
const cap=8*1024*1024;
export function surfaceCacheStats(){return {hits,misses,entries:surfaceCache.size,bytes:cacheBytes,cap}}
export function clearSurfaceCache(){hits=misses=cacheBytes=0;surfaceCache.clear()}
function tile(config:ReturnType<typeof configure>):Bake{
  // Recipe ordering is normalized by configure. Names and IDs do not alter pixels.
  const {id,name,repeat,...options}=config;
  const key=JSON.stringify(options);
  const entry=surfaceCache.get(key);
  if(entry){
    surfaceCache.delete(key);surfaceCache.set(key,entry);hits++;
    return structuredClone(entry);
  }
  const pixels=generate(config),bytes=16*config.size*config.size;
  misses++;
  if(bytes<=cap){
    while(cacheBytes+bytes>cap){
      const first=surfaceCache.keys().next().value!;
      cacheBytes-=4*surfaceCache.get(first)!.height.byteLength;
      surfaceCache.delete(first);
    }
    surfaceCache.set(key,structuredClone(pixels));cacheBytes+=bytes;
  }
  return pixels;
}
function generate(config:ReturnType<typeof configure>):Bake{
  const {kind,seed,roughness,metallic,relief,size:n,stack}=config;
  const base=rgb(config.color),heightField=new Float32Array(n*n);
  const raw=()=>new Uint8Array(n*n*4),base_color=raw(),normal=raw(),orm=raw(),height=raw();
  const freq=Math.min(48,n/8);
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const u=(x+.5)/n,v=(y+.5)/n,j=y*n+x,i=j*4;
    const broad=noise(u,v,5,seed),micro=noise(u,v,freq,seed+12),fleck=hash(x,y,seed+21);
    let h=.48+.055*(micro-.5)+.006*(fleck-.5);
    let r=roughness+.18*(micro-.5)+.036*(fleck-.5),m=metallic;
    let gain=.96+.10*(broad-.5)+.05*(micro-.5)+.018*(fleck-.5);
    if(kind==='fabric'){
      const a=Math.cos(radians*freq*u),b=Math.cos(radians*freq*v);
      const yarn=(a+b+.48*a*b)*.5;
      h+=.148*yarn;gain+=.165*yarn;
    }else if(kind==='stone'){
      h+=.23*(broad-.5)-.085*bounded((fleck-.92)*16);
      gain+=.19*(broad-.5)+.18*(fleck-.5);
    }else if(kind==='wood'){
      h+=.062*(noise(u,v,5,seed+9,48)-.5);
    }else{
      const brush=noise(u,v,3,seed+7,freq*2)-.5;
      h+=.01*brush;gain+=.092*brush;r+=.07*brush;
    }
    let red=base[0]*gain,green=base[1]*gain,blue=base[2]*gain;
    for(const layer of stack){
      const {scale:s,seed:k,amount,kind:op}=layer;
      const cloud=noise(u,v,7*s,k);
      let a=0;
      switch(op){
        case 'wear':{
          // Exposure on a UV island rim, not a topology-derived curvature claim.
          const border=Math.max(0,1-30*s*Math.min(u,v,1-u,1-v));
          a=amount*border*(.4+.6*cloud);r-=.3*a;m+=a*(1-m)*.66;h-=.026*a;break;
        }
        case 'patina':
          a=amount*bounded((.78*cloud+.22*micro-.48)*5);
          r+=.3*a;m*=1-.93*a;h+=.06*a;break;
        case 'grain':{
          const phase=radians*(v*7*s+1.17*cloud+.09*micro);
          const g=kind==='wood'?(.52+.45*Math.sin(phase)+.07*Math.cos(3*phase)):
            .57*cloud+.43*fleck;
          a=amount*bounded(g)*.52;r+=.09*a;h-=.059*a;break;
        }
        case 'scratch':{
          const lane=noise(u+.12*v,v+u,4*s,k,freq*2*s);
          a=amount*bounded((lane-.781)*7)*bounded((cloud-.3)*4);
          h-=.24*a;r-=.31*a;m+=a*(1-m)*.42;break;
        }
        case 'dirt':
          a=amount*bounded((.56*cloud+.44*micro-.38)*2.4+Math.max(0,.5-h));
          h+=.02*a;r+=.26*a;m*=1-.97*a;break;
      }
      red+=(layer.rgb[0]-red)*a;green+=(layer.rgb[1]-green)*a;blue+=(layer.rgb[2]-blue)*a;
    }
    base_color[i]=byte(red/255);base_color[i+1]=byte(green/255);base_color[i+2]=byte(blue/255);
    heightField[j]=bounded(.5+(h-.5)*relief);
    height[i]=height[i+1]=height[i+2]=byte(heightField[j]);
    orm[i+1]=byte(Math.max(.045,r));orm[i+2]=byte(m);
    orm[i+3]=height[i+3]=normal[i+3]=base_color[i+3]=255;
  }
  const at=(x:number,y:number)=>heightField[(x+n)%n+n*((y+n)%n)];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=(y*n+x)*4;
    const left=at(x-1,y),right=at(x+1,y),up=at(x,y+1),down=at(x,y-1);
    // Native V runs upward, glTF V downward. Store OpenGL +Y in GLB's UV basis.
    const sx=(left-right)*n*.012,sy=(up-down)*n*.012,length=Math.hypot(sx,sy,1);
    normal[i]=byte(.5+.5*sx/length);normal[i+1]=byte(.5+.5*sy/length);normal[i+2]=byte(.5+.5/length);
    const valley=(left+right+up+down+at(x-4,y)+at(x+4,y)+at(x,y-4)+at(x,y+4))*.125-at(x,y);
    orm[i]=byte(1-2.1*Math.max(0,valley)); // local height occlusion approximation
  }
  return {base_color,orm,height,normal};
}
export const hashBytes=(data:Uint8Array)=>createHash('sha256').update(data).digest('hex');
export function asPNG(data:Uint8Array,n:number){
  const flipped=new Uint8Array(data.length);
  for(let row=0;row<n;row++)flipped.set(data.subarray(row*4*n,(row+1)*4*n),4*n*(n-1-row));
  return png(n,n,flipped);
}
function preview(maps:Bake,n:number,color:string):Tile{
  const size=128,data=new Uint8Array(size*size*4),stride=n/size,base=rgb(color);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const out=4*(y*size+x);
    for(let c=0;c<3;c++){
      let acc=0;
      for(let dy=0;dy<stride;dy++)for(let dx=0;dx<stride;dx++){
        acc+=maps.base_color[4*(n*(y*stride+dy)+(x*stride+dx))+c];
      }
      data[out+c]=byte(acc/(stride*stride*Math.max(1,base[c])));
    }data[out+3]=255;
  }return {width:size,height:size,data};
}
function digests(maps:Bake){
  return {base_color:hashBytes(maps.base_color),normal:hashBytes(maps.normal),orm:hashBytes(maps.orm),height:hashBytes(maps.height)};
}
export function bakeSurface(input:Surface){
  const config=configure(input),{size:n,id,name,metallic,roughness,color,preset,repeat}=config;
  const maps=tile(config),bytes=asPNG(maps.base_color,n),sha256=digests(maps);
  valid(bytes.length<=4*1024*1024,'base master exceeds 4 MiB; reduce size');
  const master_base:MasterBase={mime:'image/png',width:n,height:n,data:bytes.toString('base64')};
  const recipe={type:'craft.surface',version:1,source:structuredClone(input),sha256,master:hashBytes(bytes)};
  const material:Material&{recipe:typeof recipe}={id,name,roughness,metallic,preset,texture_scale:[...repeat],ior:1.5,
    normal_strength:1,emissive:[0,0,0],base_color:[...toLinear(color),1],maps:{},master_base,
    embedded_base:encodeBaseColor(preview(maps,n,color)),recipe};
  return {material,maps,report:{id,resolution:n,layers:config.stack.length,basePNGBytes:bytes.length,sha256,
    limits:'UV rim wear and local height occlusion. Base persisted; versioned recipe regenerates normal, ORM and height. Height is not glTF displacement.'}};
}
export const material=(input:Surface)=>bakeSurface(input).material;
export function isCraft(value:unknown):boolean{
  return (value as {recipe?:{type?:string}}|null)?.recipe?.type==='craft.surface';
}
export function channels(value:unknown,master:Uint8Array){
  const m=value as ReturnType<typeof material>;
  const r=m.recipe;
  valid(r?.type==='craft.surface'&&r.version===1&&r.source?.id===m.id&&r.master===hashBytes(master),
    'master or recipe mismatch, rebake '+m.id);
  const config=configure(r.source);
  valid(config.size===m.master_base?.width&&config.size===m.master_base?.height,'master dimensions changed');
  const maps=tile(config),hashes=digests(maps);
  for(const k of Object.keys(hashes) as (keyof typeof hashes)[])
    valid(hashes[k]===r.sha256?.[k],'surface channel digest mismatch '+m.id+'.'+k);
  valid(toLinear(config.color).every((v,i)=>Math.abs(v-m.base_color[i])<1e-6)&&
    Math.abs(m.roughness-config.roughness)<1e-7&&Math.abs(m.metallic-config.metallic)<1e-7,
    'scalar surface edits require craft_material rebake: '+m.id);
  return {maps,size:config.size};
}
