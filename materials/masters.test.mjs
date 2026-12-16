import {test,expect} from 'bun:test';
import {inflateSync} from 'node:zlib';
import {bakeOriginal,preserveImage,masterBytes,weatheredLimestone,validateMaterial,decodeBaseColor} from './index.mjs';
import {ornamentCommands} from './ornaments.mjs';
test('original pixels, lower-left authoring to upper-left PNG, checksum and lossless reimport',async()=>{
 const data=new Uint8Array(513*128*4); for(let i=0;i<data.length;i++)data[i]=i%251;
 const m=bakeOriginal({width:513,height:128,data}),b=masterBytes(m);
 expect(m.mime).toBe('image/png');
 expect(m.width).toBe(513);
 const v=new DataView(b.buffer);
 const packed=b.subarray(41,41+v.getUint32(33));
 const raw=inflateSync(packed);
 expect(raw.length).toBe(128*(513*4+1));
 expect(raw[0]).toBe(0);
 expect(raw.subarray(1,1+513*4).equals(Buffer.from(data.subarray(127*513*4)))).toBe(true);
 expect(raw.subarray(raw.length-513*4).equals(Buffer.from(data.subarray(0,513*4)))).toBe(true);
 const original=await preserveImage(new Blob([b],{type:'image/png'}));
 expect(original.data===m.data).toBe(true);
});
test('procedural stone has separate bounded preview and original; parameter variation, independent copies',()=>{
 const a=weatheredLimestone('stone'),b=weatheredLimestone('other');
 expect(a.master_base.data===b.master_base.data).toBe(true);
 expect(a.master_base.width).toBe(256);expect(decodeBaseColor(a.embedded_base).width).toBe(128);
 expect(a.master_base.data===weatheredLimestone('stone',823).master_base.data).toBe(false);
 b.master_base.width=2;
 expect(a.master_base.width).toBe(256);
 expect(()=>validateMaterial(b)).toThrow();
 expect(validateMaterial(a).name).toContain('limestone');
});
test('photographic data is inert and bounded',async()=>{
 const m=weatheredLimestone().master_base;
 for(const bad of [{mime:'application/javascript'},{width:4097},{data:'data:image/png;base64,'+m.data},{url:'https://example.org'},{height:0},{mime:'image/jpeg'}]){
  expect(()=>masterBytes({...m,...bad})).toThrow();
 }
 await expect(preserveImage(new Blob([new Uint8Array(4194305)],{type:'image/png'}))).rejects.toThrow();
});
test('relief consists of positive-area closed indexed wet-cut carvings and separate editable volutes',()=>{
 const cmds=ornamentCommands();
 expect(cmds.filter(c=>c.op==='create_curve').length).toBe(2);
 for(const {args:{vertices,faces,uvs}} of cmds.filter(c=>c.op==='create_mesh')){
  expect(vertices.length).toBeGreaterThan(200);
  expect(vertices.length).toBe(uvs.length);
  const edges=new Map();
  let minArea=Infinity, volume=0;
  for(const f of faces){
   for(let i=0;i<f.length;i++){
    const a=f[i],b=f[(i+1)%f.length],key=a+':'+b;
    if(edges.has(key))throw Error('duplicate oriented edge');
    edges.set(key,1);
   }
   for(let i=1;i<f.length-1;i++){
    const x=vertices[f[0]],y=vertices[f[i]],z=vertices[f[i+1]];
    const p=y.map((v,j)=>v-x[j]),q=z.map((v,j)=>v-x[j]);
    const n=[0,1,2].map(k=>p[(k+1)%3]*q[(k+2)%3]-p[(k+2)%3]*q[(k+1)%3]);
    minArea=Math.min(minArea,Math.hypot(...n));volume+=x.reduce((s,v,j)=>s+v*n[j],0)/6;
   }
  }
  expect(minArea).toBeGreaterThan(1e-10);expect(volume).toBeGreaterThan(0);
  expect([...edges.keys()].every(k=>edges.has(k.split(':').reverse().join(':')))).toBe(true);
 }
});
