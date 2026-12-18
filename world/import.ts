/**
 * Deliberately narrow static glTF subset, decoded from caller-supplied bytes.
 * No filesystem, fetch, external URI, extension dispatch, arbitrary property
 * pass-through or automatic scene mutation. Validated again by native command API.
 */
import {Euler,Matrix4,Quaternion,Vector3} from 'three';
import type {Edit} from './harbour';
import {valid} from './binary';
import {masterBytes} from '../materials/masters.mjs';

type MeshSource={indices:number[];positions:number[];uvs:number[];normals:number[]};
const number=(v:unknown,lo:number,hi:number)=>{
 valid(typeof v==='number'&&Number.isFinite(v)&&v>=lo&&v<=hi,'Number outside import bounds');
 return v;
};
function integer(v:unknown,lo:number,hi:number){
 const i=number(v,lo,hi);
 valid(Number.isSafeInteger(i),'Expected integer index');
 return i;
}
function vec(value:unknown,fallback:number[],lo=-1e5,hi=1e5){
 if(value===undefined)return fallback;
 valid(Array.isArray(value)&&value.length===fallback.length,'Malformed vector');
 return value.map(x=>number(x,lo,hi));
}
function label(value:unknown,fallback:string){
 return typeof value==='string'&&value.length>0&&value.length<=80&&
   !/[\x00-\x1f\x7f-\x9f]/.test(value)?value:fallback;
}
export function importStaticGlb(payload:Uint8Array,namespace='inlet'){
 valid(/^[a-zA-Z][a-zA-Z0-9_]{0,20}$/.test(namespace),'Bad import namespace');
 valid(payload.length>=40&&payload.length<=8*2**20,'GLB input budget exceeded');
 const src=Buffer.from(payload);
 valid(src.readUInt32LE(0)===0x46546c67&&src.readUInt32LE(4)===2&&src.readUInt32LE(8)===src.length,'Invalid GLB header');
 const length=src.readUInt32LE(12),start=length+28;
 valid(src.toString('ascii',16,20)==='JSON'&&length%4===0&&length<=2**20&&start<src.length,'Invalid JSON chunk');
 valid(src.readUInt32LE(start-4)===0x004e4942&&src.readUInt32LE(start-8)+start===src.length,'Expected one inline binary chunk');
 const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(src.subarray(20,20+length)));
 valid(doc.asset?.version==='2.0'&&doc.buffers?.length===1&&doc.buffers[0].uri===undefined,'Only embedded glTF 2.0 supported');
 const bytes=integer(doc.buffers[0].byteLength,1,src.length-start);
 valid(src.length-start-bytes<4,'Invalid BIN padding');
 for(const k of ['animations','skins'])valid(doc[k]===undefined||(Array.isArray(doc[k])&&!doc[k].length),'Unsupported glTF field: '+k+' (animated/rigged import is not supported)');
 const images=doc.images??[],textures=doc.textures??[],samplers=doc.samplers??[];
 valid([images,textures,samplers].every(a=>Array.isArray(a)&&a.length<=48),'Import texture budget exceeded');
 valid((doc.extensionsRequired??[]).every((x:unknown)=>x==='KHR_lights_punctual')&&(doc.extensionsUsed??[]).every((x:unknown)=>x==='KHR_lights_punctual'),'Unsupported glTF extension');
 for(const k of ['meshes','nodes','accessors','bufferViews','scenes'])valid(Array.isArray(doc[k])&&doc[k].length<=2000,'Invalid GLB collection '+k);
 const materials=doc.materials??[];
 valid(doc.nodes.length<=192&&doc.meshes.length<=192&&Array.isArray(materials)&&materials.length<=48,'Import object budget exceeded');
 const maxAccessorScalars=230000;
 let budget=0;
 function data(index:unknown,shape:'SCALAR'|'VEC2'|'VEC3',width:number){
    const a=doc.accessors[integer(index,0,doc.accessors.length-1)];
    valid(a.type===shape&&!a.sparse&&!a.normalized,'Dense accessors only');
    const view=doc.bufferViews[integer(a.bufferView,0,doc.bufferViews.length-1)];
    const size=integer(view.byteLength,1,bytes),base=integer(view.byteOffset??0,0,bytes-size);
    valid(view.buffer===0&&!view.extensions,'Missing local buffer or compressed data');
    const type=a.componentType;
    valid(shape==='SCALAR'?[5121,5123,5125].includes(type):type===5126,'Unexpected accessor type');
    const unit=type===5121?1:type===5123?2:4,step=integer(view.byteStride??unit*width,unit*width,252);
    const count=integer(a.count,1,60000),offset=integer(a.byteOffset??0,0,size);
    budget+=count*width;
    valid(budget<=maxAccessorScalars,`GLB decoded accessor budget exceeded (${budget} > ${maxAccessorScalars}); split the asset and retry.`);
    valid(offset+step*(count-1)+unit*width<=size&&step%unit===0&&(base+offset)%unit===0,
      'Invalid accessor buffer slice (out of bounds or misaligned)');
    const result:number[]=[];
    for(let i=0;i<count;i++)for(let j=0;j<width;j++){
      const ptr=start+base+offset+i*step+j*unit;
      result.push(type===5126?number(src.readFloatLE(ptr),-1e5,1e5):src.readUIntLE(ptr,unit));
    }
    return result;
 }
 function mesh(index:number):MeshSource{
    const m=doc.meshes[index];
    valid(m.primitives?.length===1&&!m.weights,'One primitive per source mesh required');
    const p=m.primitives[0];
    valid(!p.extensions&&!p.targets&&(p.mode===undefined||p.mode===4)&&Object.keys(p.attributes).every(k=>['POSITION','NORMAL','TEXCOORD_0'].includes(k)),'Only static indexed triangles, normals and UV0 supported');
    const positions=data(p.attributes.POSITION,'VEC3',3),indices=data(p.indices,'SCALAR',1);
    const uvs=p.attributes.TEXCOORD_0===undefined?[]:data(p.attributes.TEXCOORD_0,'VEC2',2);
    const normals=p.attributes.NORMAL===undefined?[]:data(p.attributes.NORMAL,'VEC3',3);
    const verts=positions.length/3;
    valid(indices.length%3===0&&indices.every(i=>i<verts)&&(!uvs.length||uvs.length===verts*2)&&(!normals.length||positions.length===normals.length),'Invalid mesh attribute lengths');
    for(let i=1;i<uvs.length;i+=2)uvs[i]=1-uvs[i];
    return {positions,indices,uvs,normals};
 }
 const commands:Edit[]=[],nodes=new Set<number>(),used=new Set<number>(),warnings:string[]=[];
 // Embedded base-colour images only: bufferView PNG/JPEG/WebP, bytes carried
 // verbatim as a master_base descriptor (validated by the same masterBytes
 // check native material storage and the exporter use). No URI, no decode.
 let textureBytes=0;
 const imageCache=new Map<number,unknown>();
 function imageMaster(index:unknown){
   const i=integer(index,0,images.length-1);
   if(imageCache.has(i))return imageCache.get(i);
   const img=images[i];
   valid(img&&img.uri===undefined&&!img.extensions&&['image/png','image/jpeg','image/webp'].includes(img.mimeType),
     'Only embedded PNG/JPEG/WebP images supported (no external or data URIs)');
   const view=doc.bufferViews[integer(img.bufferView,0,doc.bufferViews.length-1)];
   const size=integer(view.byteLength,12,4*2**20),base=integer(view.byteOffset??0,0,bytes-size);
   valid(view.buffer===0&&!view.extensions,'Image must live in the embedded buffer');
   textureBytes+=size;
   valid(textureBytes<=6*2**20,'Import texture byte budget exceeded');
   const raw=src.subarray(start+base,start+base+size);
   const dims=(()=>{ // header dimensions only; pixels are never decoded here
     if(img.mimeType==='image/png'&&size>=24&&raw.readUInt32BE(0)===0x89504e47&&raw.toString('ascii',12,16)==='IHDR')
       return [raw.readUInt32BE(16),raw.readUInt32BE(20)];
     if(img.mimeType==='image/webp'&&size>=30&&raw.toString('ascii',0,4)==='RIFF'&&raw.toString('ascii',8,12)==='WEBP'){
       const le24=(p:number)=>raw[p]+raw[p+1]*256+raw[p+2]*65536;
       if(raw.toString('ascii',12,16)==='VP8X'&&!(raw[20]&2))return [1+le24(24),1+le24(27)];
       if(raw.toString('ascii',12,16)==='VP8L'&&raw[20]===47){const w=raw.readUInt32LE(21);return [1+(w&16383),1+((w>>>14)&16383)];}
       if(raw.toString('ascii',12,16)==='VP8 '&&raw[23]===157&&raw[24]===1&&raw[25]===42)
         return [raw.readUInt16LE(26)&16383,raw.readUInt16LE(28)&16383];
     }
     if(img.mimeType==='image/jpeg'&&raw[0]===255&&raw[1]===216){
       let p=2;const scan=Math.min(size,256*1024);
       while(p+4<scan&&raw[p]===255){while(p<scan&&raw[p]===255)p++;const type=raw[p++];
         if(p+2>scan||type===217||type===218)break;const n=raw.readUInt16BE(p);
         if(n<2||p+n>size)break;
         if([192,193,194].includes(type)&&n>=8)return [raw.readUInt16BE(p+5),raw.readUInt16BE(p+3)];
         p+=n;}
     }
     return null;
   })();
   valid(dims&&dims.every(d=>d>=1&&d<=4096),'Unsupported or oversized image header (max 4096x4096)');
   const master={mime:img.mimeType,width:dims![0],height:dims![1],data:Buffer.from(raw).toString('base64')};
   try{masterBytes(master);}catch{valid(false,'Embedded image failed master validation');}
   imageCache.set(i,master);return master;
 }
 function baseColorMaster(ref:unknown,materialId:string){
   if(ref===undefined)return undefined;
   const r=ref as {index?:unknown;texCoord?:unknown;extensions?:unknown};
   valid(r&&typeof r==='object'&&!r.extensions&&(r.texCoord===undefined||r.texCoord===0),
     'Only TEXCOORD_0 base-colour textures without texture transforms supported');
   const tex=textures[integer(r.index,0,textures.length-1)];
   valid(tex&&!tex.extensions&&tex.source!==undefined,'Unsupported texture definition');
   if(tex.sampler!==undefined){
     const s=samplers[integer(tex.sampler,0,samplers.length-1)];
     valid(s&&!s.extensions,'Unsupported sampler definition');
     if((s.wrapS!==undefined&&s.wrapS!==10497)||(s.wrapT!==undefined&&s.wrapT!==10497))
       warnings.push(materialId+': sampler wrap mode is not preserved; imported texture repeats.');
   }
   return imageMaster(tex.source);
 }
 for(let j=0;j<materials.length;j++){
    const m=materials[j],p=m.pbrMetallicRoughness??{},id=namespace+'.mat.'+j;
    // doubleSided is accepted: native rendering is already double-sided.
    valid(!m.extensions&&!m.alphaCutoff,'Material extensions and alpha MASK/cutoff are not supported');
    valid(m.alphaMode===undefined||m.alphaMode==='OPAQUE'||m.alphaMode==='BLEND','Unsupported material alpha mode');
    const dropped=[['normalTexture',m.normalTexture],['occlusionTexture',m.occlusionTexture],
      ['emissiveTexture',m.emissiveTexture],['metallicRoughnessTexture',p.metallicRoughnessTexture]]
      .filter(([,v])=>v!==undefined).map(([k])=>k);
    if(dropped.length)warnings.push(id+': '+dropped.join(', ')+' not imported (no native slot); base colour and PBR factors kept.');
    const base_color=vec(p.baseColorFactor,[1,1,1,1],0,1);
    if(m.alphaMode!=='BLEND')base_color[3]=1;
    const emissive=m.emissiveFactor===undefined?undefined:vec(m.emissiveFactor,[0,0,0],0,1);
    const master_base=baseColorMaster(p.baseColorTexture,id);
    if(master_base)warnings.push(id+': base-colour texture imported as master only; in-editor preview may show flat colour until a preview is generated.');
    commands.push({op:'create_material',args:{id,name:label(m.name,id),base_color,
      roughness:number(p.roughnessFactor??1,0,1),metallic:number(p.metallicFactor??1,0,1),
      ...(emissive&&emissive.some(v=>v)?{emissive}:{}),
      ...(master_base?{master_base}:{})}});
 }
 function node(n:unknown,parent:string|undefined,matrix:Matrix4,depth:number){
    const i=integer(n,0,doc.nodes.length-1);
    valid(depth<=32&&!nodes.has(i),'Cycle, multiple parents or depth exceeded');nodes.add(i);
    const o=doc.nodes[i],id=namespace+'.node.'+i;
    valid(!o.matrix&&o.skin===undefined&&!o.weights&&Object.keys(o.extensions??{}).every(x=>x==='KHR_lights_punctual'),'Only TRS nodes supported');
    const position=vec(o.translation,[0,0,0]),scale=vec(o.scale,[1,1,1],1e-5,1e4);
    const quat=new Quaternion().fromArray(vec(o.rotation,[0,0,0,1],-1,1));
    valid(Math.abs(quat.length()-1)<1e-3,'Non-unit quaternion');quat.normalize();
    const e=new Euler().setFromQuaternion(quat,'XYZ'),rotation=[e.x,e.y,e.z];
    const world=matrix.clone().multiply(new Matrix4().compose(new Vector3().fromArray(position),quat,new Vector3().fromArray(scale)));
    const target=new Vector3(0,0,-1).applyMatrix4(world).toArray();
    const args={id,name:label(o.name,id),position,rotation,scale,...(parent?{parent_id:parent}:{})};
    const light=o.extensions?.KHR_lights_punctual?.light;
    valid([light,o.mesh,o.camera].filter(x=>x!==undefined).length<=1,'Nodes combining camera, light and mesh unsupported');
    if(o.mesh!==undefined){
      const j=integer(o.mesh,0,doc.meshes.length-1),mesh_id=namespace+'.mesh.'+j;
      const mi=doc.meshes[j].primitives[0].material;
      const material=mi===undefined?{}:{material_id:namespace+'.mat.'+integer(mi,0,materials.length-1)};
      if(used.has(j))commands.push({op:'create_object',args:{...args,...material,mesh_id,kind:'mesh'}});
      else{used.add(j);commands.push({op:'create_mesh',args:{...args,...material,mesh_id,...mesh(j)}});}
    }else if(o.camera!==undefined){
      const camera=doc.cameras[integer(o.camera,0,doc.cameras.length-1)],p=camera.perspective;
      valid(camera.type==='perspective'&&p.zfar!==undefined,'Finite perspective camera required');
      const near=number(p.znear,.0001,1e6),far=number(p.zfar,near+1e-6,1e7);
      commands.push({op:'create_camera',args:{...args,metadata:{target,near,far,fov:number(p.yfov,.01,3.14)*180/Math.PI}}});
    }else if(light!==undefined){
      const lights=doc.extensions.KHR_lights_punctual.lights,l=lights[integer(light,0,lights.length-1)];
      valid(['point','directional'].includes(l.type)&&!l.range,'Only unranged point or directional lights');
      commands.push({op:'create_light',args:{...args,metadata:{target,type:l.type,color:vec(l.color,[1,1,1],0,1),intensity:number(l.intensity??1,0,1e6)}}});
    }else commands.push({op:'create_object',args:{...args,kind:'group'}});
    valid(o.children===undefined||Array.isArray(o.children),'Invalid node children');
    for(const child of o.children??[])node(child,id,world,depth+1);
 }
 const roots=doc.scenes[integer(doc.scene??0,0,doc.scenes.length-1)].nodes;
 valid(Array.isArray(roots)&&roots.length>0,'No root nodes');
 for(const root of roots)node(root,undefined,new Matrix4(),0);
 const wireBytes=Buffer.byteLength(JSON.stringify({commands}));
 valid(wireBytes<10*2**20&&commands.length<=240&&used.size>0,'Static import transaction exceeds budget or contains no mesh');
 const bounds=(()=>{let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
   for(const c of commands){const pos=c.args.positions as number[]|undefined;if(!pos)continue;
     for(let i=0;i<pos.length;i+=3)for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],pos[i+a]);hi[a]=Math.max(hi[a],pos[i+a]);}}
   return lo[0]===Infinity?null:{min:lo,max:hi,size:hi.map((v,a)=>v-lo[a])};})();
 return {commands,warnings,stats:{nodes:nodes.size,materials:materials.length,meshDefinitions:used.size,
   textures:imageCache.size,textureBytes,wireBytes,bounds}};
}
