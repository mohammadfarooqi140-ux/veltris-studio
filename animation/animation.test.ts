import {test, expect} from 'bun:test';
import {retargetClip,reweightVertex} from './authoring';
import {animateScene, animationOf, exerciseCommands, sampleTrack, solveTwoLink,
        type Animation, type Track, type V} from './index';
import type {ScenePacket} from '../viewport/contracts';

// Only an in-memory view packet: verify.ts separately exercises native topology,
// validation, transactions, save/open and the real scene packet.
function sample(which:'walk'|'stairs'|'pickup'='walk') {
  const commands=exerciseCommands(which);
  const objects=commands.filter(c=>c.op.startsWith('create_')).map(({args:a})=>({
    id:a.id,kind:a.kind??'mesh',parent_id:a.parent_id,mesh_id:a.mesh_id,
    metadata:a.metadata??{},transform:{position:a.position??[0,0,0],scale:[1,1,1],rotation:a.rotation??[0,0,0]}
  }));
  const meshes=commands.filter(c=>c.op==='create_mesh').map(({args:a})=>({
    id:a.mesh_id,positions:(a.vertices as V[]).flat(),metadata:{}
  }));
  const animation=commands.at(-1)!.args.animation as Animation;
  return {objects,meshes,revision:1,metadata:{animation}} as unknown as ScenePacket;
}
test('retarget compatible rigs relative to bind pose and reject bad joint maps',()=>{
  const s=sample(),a=animationOf(s)!;
  const target=structuredClone(s.objects);
  const map=new Map(a.rigs[0].bones.map(b=>[b.id,'copy.'+b.id]));
  for(const o of target){
    o.id='copy.'+o.id;if(o.parent_id)o.parent_id='copy.'+o.parent_id;
    o.transform.position=o.transform.position.map(v=>v*.84) as V;
  }
  const result=retargetClip(a.clips[0],s.objects,target,map,'smaller',.84);
  expect(result.tracks.find(t=>t.target==='copy.marin.path')!.keys.at(-1)!.value[0]).toBeCloseTo(5.376,6);
  target.find(o=>o.id==='copy.marin.head')!.parent_id='copy.marin.path';
  expect(()=>retargetClip(a.clips[0],s.objects,target,map,'invalid')).toThrow();
});
test('immutable manual skin edit and sparse shape layered underneath skeletal FK',()=>{
  const s=sample(),a=animationOf(s)!;
  const changed=reweightVertex(a,'marin.rig','marin.coat',0,[{bone:'marin.hips',weight:3},{bone:'marin.chest',weight:1}]);
  expect(changed.rigs[0].skins[0].weights.slice(0,4)).toEqual([.75,.25,0,0]);
  expect(a.rigs[0].skins[0].weights.slice(0,4)).toEqual([1,0,0,0]);
  const base=animateScene(s,1),p=base.meshes[0].positions;
  const shapes=[{target:'marin.coat',amount:.5,deltas:[{vertex:0,offset:[.02,0,0] as V}]}];
  const edited=animateScene(s,1,'walk',{shapes});
  expect(edited.meshes[0].positions[0]).toBeCloseTo(p[0]+.01,7);
  expect(animateScene(s,1)).toBe(base);
  shapes[0].deltas[0].vertex=-1;
  expect(()=>animateScene(s,1,'walk',{shapes})).toThrow();
});
const node=(s:ScenePacket,k:string)=>s.objects.find(o=>o.id==='marin.'+k)!.transform;
const sole=(s:ScenePacket,i:number)=>s.meshes.find(m=>m.id==='body.boots')!.positions.slice(180*i,180*i+30);
test('two link IK has a branch for either hinge and projects unreachable targets',()=>{
  for(const direction of [-1,1]){
    const r=solveTwoLink(.21,-.64,.44,.41,direction);
    expect(r.clamped).toBeFalse();
    expect(.44*Math.sin(r.upper)+.41*Math.sin(r.upper+r.lower)).toBeCloseTo(.21,8);
    expect(-.44*Math.cos(r.upper)-.41*Math.cos(r.upper+r.lower)).toBeCloseTo(-.64,8);
    expect(Math.sign(r.lower)).toBe(-direction);
  }
  expect(solveTwoLink(2,1).clamped).toBeTrue();
  expect(()=>solveTwoLink(0,0)).toThrow();
  expect(()=>solveTwoLink(NaN,.2)).toThrow();
});
test('curves clamp to the key range and sample step, smooth and linear intervals',()=>{
  const t:Track={target:'test',channel:'position',interpolation:'step',keys:[
    {time:0,value:[1,2,3]},{time:2,value:[5,2,3]}]};
  expect(sampleTrack(t,-1)).toEqual([1,2,3]);
  expect(sampleTrack(t,1.99)).toEqual([1,2,3]);
  expect(sampleTrack(t,2)).toEqual([5,2,3]);
  t.interpolation='linear';expect(sampleTrack(t,.5)[0]).toBe(2);
  t.interpolation='smooth';expect(sampleTrack(t,.5)[0]).toBe(1.625);
  expect(sampleTrack(t,8)).toEqual([5,2,3]);
});
test('authored exercise clips obey rest hierarchy, influence sums and joint limits',()=>{
  for(const which of ['walk','stairs','pickup'] as const) {
    const s=sample(which),a=animationOf(s)!,r=a.rigs[0],j=new Map(r.bones.map(b=>[b.id,b]));
    expect(r.bones.length).toBe(18);
    expect(r.skins.length).toBe(9);
    let blends=0;
    for(const skin of r.skins) {
      const n=s.meshes.find(m=>m.id===s.objects.find(o=>o.id===skin.target)!.mesh_id)!.positions.length/3;
      expect(skin.weights.length).toBe(n*4);
      for(let i=0;i<n*4;i+=4) {
        const w=skin.weights.slice(i,i+4);
        expect(w.reduce((x,y)=>x+y,0)).toBeCloseTo(1,6);
        if(w[1])blends++;
      }
    }
    expect(blends).toBeGreaterThan(100);
    for(const c of a.clips) for(const t of c.tracks) {
      const b=j.get(t.target);
      if(!b||t.channel!=='rotation')continue;
      const bad=t.keys.find(k=>k.value.some((n,i)=>n<b.min![i]||n>b.max![i]));
      if(bad)throw Error(c.id+' '+t.target+': limit exceeded at '+JSON.stringify(bad));
    }
  }
});
test('walk and run soles stay on planted marks under weighted FK interpolation',()=>{
  const s=sample(),snapshot=JSON.stringify(s);
  for(const run of [false,true]){
    const period=run?.64:1, speed=run?1.8:.8, stance=run?.375:.5;
    let worst=0,minFloorY=100;
    for(let frame=0;frame<=(run?76:240);frame++){
      const t=frame/30,z=animateScene(s,t,run?'run':'walk');
      for(let i=0;i<2;i++){
        const p=(t/period+i*.5)%1;
        const boot=sole(z,i);
        const xExpected=.048+speed*t+period*speed*(stance/2-p);
        for(let j=0;j<10;j++){
          const x=boot[j*3],y=boot[j*3+1];
          minFloorY=Math.min(minFloorY,y);
          if(p<=stance) worst=Math.max(worst,Math.abs(y),Math.abs(x-xExpected-.131*Math.cos(j*Math.PI/5)));
        }
      }
    }
    expect(worst).toBeLessThan(.004);
    expect(minFloorY).toBeGreaterThan(-.003);
  }
  expect(JSON.stringify(s)).toBe(snapshot);
});
test('sampling is cached by revision, does not require sequential playback and blends to rest',()=>{
  const s=sample();
  expect(animateScene(s,.2501,'walk',{fps:12})).toBe(animateScene(s,.25,'walk',{fps:12}));
  expect(animateScene(s,4,'idle').meshes).toEqual(animateScene(s,0,'idle').meshes);
  const point=animateScene(s,4,'walk');
  expect(node(point,'path').position).toEqual([3.2,0,0]);
  const blended=animateScene(s,4,'walk',{next:'idle',mix:.5});
  expect(node(blended,'path').position).toEqual([1.6,0,0]);
  expect(blended.meshes[0].metadata?.dynamic_surface).toBeTrue();
  s.revision++;
  expect(animateScene(s,4,'walk',{next:'idle',mix:.5})).not.toBe(blended);
  expect(()=>animateScene(s,0,'broken')).toThrow();
  expect(()=>animateScene(s,NaN)).toThrow();
  const bad=sample();bad.objects=bad.objects.filter(o=>o.id!=='marin.hips');
  expect(()=>animateScene(bad,1)).toThrow();
});
test('climb all four risers with no stair penetration',()=>{
  const s=sample('stairs');
  let worst=0;
  for(let f=0;f<=120;f++){
    const z=animateScene(s,f/30);
    for(const i of [0,1]){
      const boot=sole(z,i);
      for(let j=0;j<10;j++){
        const x=boot[j*3],y=boot[j*3+1];
        const step=Math.max(0,Math.min(4,1+Math.floor((x-.24)/.4)));
        worst=Math.max(worst,.15*step-y);
      }
    }
  }
  expect(worst).toBeLessThan(.003);
  expect(node(animateScene(s,4),'path').position).toEqual([1.6,.6,0]);
});
test('parcel does not move until the wrist is in place; wrist follows lift',()=>{
  const s=sample('pickup');
  for(let f=0;f<=90;f++){
    const t=f/30,z=animateScene(s,t);
    const [x,y]=node(z,'parcel').position;
    if(t<1.11)expect(y).toBeCloseTo(1.017,6);
    if(t<1.12)continue;
    const a=node(z,'armR').rotation[2],b=node(z,'elbowR').rotation[2];
    expect(.292*Math.sin(a)+.237*Math.sin(a+b)).toBeCloseTo(x,4);
    expect(1.444-.292*Math.cos(a)-.237*Math.cos(a+b)).toBeCloseTo(y+.208,4);
  }
});
