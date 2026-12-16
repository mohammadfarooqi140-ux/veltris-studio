import {test,expect} from 'bun:test';
import {bindSailor,expressionClip,stressClip,forward,pack,retarget,solveLimb,face,faceMorphs,
  enhanceClip,expressionsStudy,localTransforms,skeleton,fingers,sides,sub,weightAt} from './index';
import {sailorAnchors} from '../character05/anatomy';
import {makeSailor} from '../character05';
import type {V} from '../animation/runtime';

const s=skeleton({id:'test',anchors:sailorAnchors()});
test('landmark hierarchy and FK recover bind on left and right',()=>{
  const p=forward(s);
  expect(s.joints.length).toBe(69);
  for(const j of s.joints){
    expect(Math.hypot(...sub(p[j.name],s.anchors[j.name]))).toBeLessThan(.00001);
    if(j.parent)expect(s.index.get(j.parent)!).toBeLessThan(s.index.get(j.name)!);
  }
  expect(()=>skeleton({id:'test',anchors:{...s.anchors,elbowR:s.anchors.handR}})).toThrow();
  expect(()=>localTransforms(s,{shinR:{rotation:[-2,0,0]}})).toThrow();
});
test('hinge IK uses pole, respects bounds, reports unreachable goals',()=>{
  for(const d of sides){
    const sign=d==='L'?1:-1;
    for(const [limb,target,pole] of [
      ['arm',[.35*sign,1.1,.3],[.5*sign,.7,-.4]],
      ['leg',[.105*sign,.24,.22],[.13*sign,.5,.84]]
    ] as const){
      const {error,limited,bend}=solveLimb(s,limb,d,[...target],[...pole]);
      expect(error).toBeLessThan(.00001);
      expect(limited).toBe(false);
      expect(limb==='arm'?bend[2]<.20:bend[2]>.22).toBe(true);
    }
  }
  const far=solveLimb(s,'arm','L',[.206,1.426,10],[.206,1.426,11]);
  expect(far.error).toBeGreaterThan(9);
  expect(far.limited&&far.singularPole).toBe(true);
});
test('auto-skin and repaint normalize precisely, rejecting malformed values',()=>{
  const a=bindSailor(makeSailor());
  for(const p of a.rig.skins){
    expect(p.weights.length).toBe(p.joints.length);
    let peak=0;
    for(let i=0;i<p.weights.length;i+=4)peak=Math.max(peak,Math.abs(1-p.weights.slice(i,i+4).reduce((x,y)=>x+y,0)));
    expect(peak).toBeLessThan(1e-8);
  }
  expect(pack(s,[['jaw',.5],['jaw',.5],['head',1]]).weights).toEqual([.5,.5,0,0]);
  expect(()=>pack(s,[['head',-1]])).toThrow();
  expect(()=>pack(s,[['head',Infinity]])).toThrow();
  expect(()=>weightAt(s,{region:'unknown'},[0,0,0])).toThrow();
  const p=a.parts[0];
  const painted=bindSailor(makeSailor(),new Map([[p.id,new Map([[0,[['jaw',1]]]])]]));
  expect(painted.rig.skins[0].joints[0]).toBe(a.index.get('jaw')!);
  expect(faceMorphs(a,expressionsStudy).length).toBeGreaterThan(0);
}, 60000);
test('mid-bend support preserves an elbow diameter under extreme flexion',()=>{
  const joint=s.anchors.elbowL,d=.056;
  const skin=pack(s,weightAt(s,{region:'arm',side:'L'},joint));
  const c=stressClip(s),theta=(t:string)=>c.tracks.find(k=>k.target==='test.'+t)?.keys.find(k=>k.time===.85)?.value[0]??0;
  const bend=theta('elbowL'),fold=theta('armFoldL');
  const radius=(a:number)=>Math.hypot(...[Math.sin,Math.cos].map(fn=>skin.weights.reduce((sum,w,i)=>{
    const n=s.joints[skin.joints[i]].name;
    return sum+w*d*fn(n==='armFoldL'?bend+a:n==='elbowL'?bend:0);
  },0)));
  expect(radius(fold)/d).toBeGreaterThan(.94);
  expect(Math.abs(fold+bend/2)).toBeLessThan(1e-5);
});
test('gaze and fingers have separate controls; compatible retarget preserves bind offsets',()=>{
  const p=face(s,{gaze:[0,1.6,1],open:1,blink:1});
  expect(p.eyeL.rotation![1]).toBeLessThan(0);
  expect(p.eyeR.rotation![1]).toBeGreaterThan(0);
  expect(p.lidL.rotation![0]).toBeGreaterThan(.72);
  expect(()=>face(s,{gaze:[0,1,-1]})).toThrow();
  expect(()=>fingers(s,'R',2)).toThrow();
  const alt=skeleton({id:'tall',anchors:sailorAnchors({height:1.98,stylization:.6})});
  const c=retarget(s,alt,expressionClip(s));
  expect(c.tracks.every(t=>t.target.startsWith('tall.'))).toBe(true);
  const move=c.tracks.find(t=>t.target==='tall.browL'&&t.channel==='position')!;
  expect(move.keys[0].value).toEqual(alt.joints[alt.index.get('browL')!].local);
});
test('grip and posture corrections bake into native keys and preserve user edits',()=>{
  const id='test.elbowR',rotation:V=[-2,0,0];
  const c=enhanceClip(s,{name:'test',id:'p05_delivery',duration:8,loop:false,tracks:[
    {target:id,channel:'rotation',interpolation:'linear',keys:[{time:0,value:rotation}]}]});
  expect(c.tracks.find(t=>t.target==='test.armFoldR')?.keys[0].value).toEqual([1,0,0]);
  expect(c.tracks.some(t=>t.target==='test.indexL')).toBe(true);
  for(const [name,expected] of [['indexL',.09],['indexR',-.09],['thumbL',.18],['thumbR',-.18]] as const){
    const keys=c.tracks.find(t=>t.target==='test.'+name)!.keys;
    expect(keys.filter(k=>k.value[2]===expected).map(k=>k.time)).toEqual([3.14,7.36]);
  }
  expect(enhanceClip(s,c)).toEqual(c);
});
