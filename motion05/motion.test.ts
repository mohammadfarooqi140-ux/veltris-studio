import {test,expect} from 'bun:test';
import {sailorAnchors} from '../character05/anatomy';
import {sampleTrack} from '../animation/runtime';
import {harbour05} from '../world05/contract';
import {bakeMotion,curve,durations,harbourMotion,motionSolver,type Action05} from './index';
import {inspectMotion} from './inspect';
import {actor05,exercise} from './verify';

test('ease curves respect timing and supplied tangent continuity',()=>{
  const keys=[[0,0,0],[1,2,.6],[2,2.5,0]] as const;
  expect(curve(keys,.0)).toBe(0);
  expect(curve(keys,1)).toBe(2);
  expect((curve(keys,1.00001)-curve(keys,.99999))/.00002).toBeCloseTo(.6,3);
  expect(()=>curve([[0,1],[0,1]],0)).toThrow();
});
test('editor operation is deterministic and bounded',()=>{
  expect(()=>bakeMotion(actor05,'run',{fps:300})).toThrow();
  expect(()=>bakeMotion(actor05,'run',{precision:1})).toThrow();
  expect(()=>bakeMotion(actor05,'fall' as Action05)).toThrow();
  expect(()=>bakeMotion(actor05,'deck')).toThrow();
  const f=motionSolver(actor05,'delivery');
  const channels=f(4.3).channels;
  f(6.9);f(.05);
  expect(f(4.3).channels).toEqual(channels);
  expect(()=>f(NaN)).toThrow();
  expect(()=>motionSolver(actor05,'walk',{surface:()=>Infinity})(0)).toThrow();
});
test('crate travels only during the grip window and all hierarchy ids are explicit',()=>{
  const {commands,clip}=harbourMotion(actor05);
  const ids=commands.map(o=>o.args.id);
  expect(new Set(ids).size).toBe(ids.length);
  const p=harbour05.cargo;
  expect(ids).toContain(p.id);expect(ids).toContain(p.table);expect(ids).toContain(harbour05.action.camera);
  const track=clip.tracks.find(t=>t.target===p.id)!;
  expect(sampleTrack(track,0)).toEqual([...p.from]);
  expect(sampleTrack(track,3.32).every((x,i)=>Math.abs(x-p.from[i])<.0004)).toBe(true);
  expect(sampleTrack(track,5.2)[1]).toBeGreaterThan(1);
  expect(sampleTrack(track,7.14).every((x,i)=>Math.abs(x-p.to[i])<.0004)).toBe(true);
  expect(sampleTrack(track,8)).toEqual([...p.to]);
},30000);
test('landmark retarget to different stride proportions on shallow uneven ground',()=>{
  const second={id:'mate',anchors:sailorAnchors({height:1.68,legRatio:1.045,shoulderWidth:.95})};
  const options={surface:(x:number,z:number)=>.03*z+.01*x};
  const clip=bakeMotion(second,'walk',options),r=inspectMotion(second,'walk',clip,options);
  expect(clip.tracks.every(k=>k.target==='mate'||k.target.startsWith('mate.'))).toBe(true);
  expect(r.invalid).toEqual([]);expect(r.footMaxMm).toBeLessThan(1.5);
},45000);
for(const action of Object.keys(durations) as Action05[]){
  test('native 60Hz keys, 120Hz FK including interframes: '+action,()=>{
    const {clip,readings:r}=exercise(action);
    expect(r.keys).toBeLessThan(11000);
    expect(r.invalid).toEqual([]);
    expect(r.footContacts).toBeGreaterThan(100);
    expect(r.footMaxMm).toBeLessThan(1.5);
    expect(r.floorIntrusionMm).toBeLessThan(1.5);
    expect(r.stairIntrusionMm).toBeLessThan(1.5);
    expect(r.seamRad).toBeLessThan(.001);
    expect(r.deltaRad120).toBeLessThan(.20);
    if(action==='delivery'){
      expect(r.handContacts).toBeGreaterThan(900);
      expect(r.palmMaxMm).toBeLessThan(1);
      expect(r.tableIntrusionMm).toBeLessThan(.2);
      expect(r.kneeTableClearanceMm!).toBeGreaterThan(10);
    }
    for(const t of clip.tracks){
      expect(t.keys.every((k,i,a)=>k.time>=0&&k.time<=clip.duration&&(!i||k.time>a[i-1].time)
        &&k.value.length===3&&k.value.every(Number.isFinite))).toBe(true)
    }
  },45000)
}
