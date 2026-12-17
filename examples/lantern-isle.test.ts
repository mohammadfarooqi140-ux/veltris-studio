import { describe, expect, test } from "bun:test";
import { buildLanternIsle, finishLanternPreview, LANTERN_ISLE_IDS } from "./lantern-isle";
import { deflateSync, inflateSync } from "node:zlib";
import type { Args } from "../app/contracts";

async function scene(seed?:number) {
 let result:Args[]=[];
 const ids=await buildLanternIsle({async call(op,args){
   expect(op).toBe("transaction");
   result=args.commands as Args[];
 }},seed);
 return {ids, result};
}
describe("Lantern Isle authored recipe",()=>{
 test("repeatability, seed variation and named edit targets",async()=>{
   const a=await scene(), b=await scene(), c=await scene(134);
   expect(a).toEqual(b);
   expect(a.result).not.toEqual(c.result);
   for(const key of Object.keys(LANTERN_ISLE_IDS) as (keyof typeof LANTERN_ISLE_IDS)[]) {
     expect(a.ids[key]).toBe(LANTERN_ISLE_IDS[key]);
     expect(a.result.find(q=>(q.args as Args).id===a.ids[key])).toBeDefined();
   }
   const ids=a.result.map(q=>(q.args as Args).id);
   expect(new Set(ids).size).toBe(ids.length);
   expect(a.result.find(q=>(q.args as Args).id==="lantern-isle-world")?.args).toMatchObject({metadata:{seed:42719}});
   expect(a.result.filter(q=>(q.args as Args).material_id===a.ids.roofMaterialId)).toHaveLength(1);
 });
 test("finite, nondegenerate indexed geometry with valid object and material references",async()=>{
   const {result}=await scene();
   const seen=new Set<unknown>();
   let faces=0;
   for(const item of result){
     const a=item.args as Args;
     if(a.parent_id) expect(seen.has(a.parent_id)).toBe(true);
     if(a.material_id) expect(seen.has(a.material_id)).toBe(true);
     if(item.op==="create_mesh"){
       const vs=a.vertices as number[][],fs=a.faces as number[][];
       faces+=fs.length;
       expect(vs.every(v=>v.length===3&&v.every(Number.isFinite))).toBe(true);
       for(const f of fs){
         expect(f.length).toBe(3);
         expect(f.every(i=>Number.isInteger(i)&&i>=0&&i<vs.length)).toBe(true);
         const [p,q,r]=f.map(i=>vs[i]!) as [number[],number[],number[]];
         const u=q.map((v,i)=>v-p[i]!),v=r.map((v,i)=>v-p[i]!);
         expect(Math.hypot(u[1]!*v[2]!-u[2]!*v[1]!,u[2]!*v[0]!-u[0]!*v[2]!,u[0]!*v[1]!-u[1]!*v[0]!)).toBeGreaterThan(1e-9);
       }
     }
     seen.add(a.id);
   }
   expect(faces).toBeGreaterThan(2500);
   expect(faces).toBeLessThan(9000);
 });
 test("PNG finish copies opaque subject unchanged and fills transparent backdrop deterministically",()=>{
   const c=(tag:string,data:Buffer)=>{const chunk=Buffer.alloc(data.length+12);chunk.writeUInt32BE(data.length);chunk.write(tag,4);data.copy(chunk,8);return chunk;};
   const header=Buffer.alloc(13);header.writeUInt32BE(2);header.writeUInt32BE(1,4);header[8]=8;header[9]=6;
   const frame=Buffer.concat([
     Buffer.from([137,80,78,71,13,10,26,10]),c("IHDR",header),
     c("IDAT",deflateSync(new Uint8Array([0,11,88,192,255,0,0,0,0]))),c("IEND",Buffer.alloc(0)),
   ]);
   const result=Buffer.from(finishLanternPreview(frame));
   expect(Buffer.from(finishLanternPreview(frame))).toEqual(result);
   const at=result.indexOf("IDAT");const row=inflateSync(result.subarray(at+4,at+4+result.readUInt32BE(at-4)));
   expect([...row.subarray(0,5)]).toEqual([0,11,88,192,255]);
   expect(row[8]).toBe(255);
   expect(row[5]).toBeGreaterThan(0);
 });
});

