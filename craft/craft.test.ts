import {describe,test,expect} from 'bun:test';
import type {Scene,Entity} from '../app/contracts';
import {animationOf,sampleTrack} from '../animation/runtime';
import {masterBytes} from '../materials/masters.mjs';
import {clearSurfaceCache,surfaceCacheStats} from './surface';
import {material,bakeSurface,channels,mechanism,physics,clearPhysicsCache,craftCommands,character} from './index';
function scene(...ids:string[]):Scene{
  return {name:'Empty',schema_version:1,id:'craft',revision:0,objects:ids.map(id=>({id,parent_id:null,transform:{position:[0,2,0],scale:[1,1,1],rotation:[0,0,0]}} as Entity)),meshes:[],materials:[],metadata:{}};
}
describe('Layered channels',()=>{
  test('digest-guarded regeneration with different masks and intentional revision',()=>{
    const source={id:'sheet',kind:'brass',color:'#734c25',layers:[{kind:'patina',amount:.6,seed:43}]} as const;
    clearSurfaceCache();const baked=bakeSurface({...source,layers:[...source.layers]});
    const m=baked.material;
    const re=channels(JSON.parse(JSON.stringify(m)),masterBytes(m.master_base!));
    expect(re.maps.normal).toEqual(baked.maps.normal);
    expect(surfaceCacheStats().hits).toBe(1);
    re.maps.normal.fill(0);
    expect(channels(m,masterBytes(m.master_base!)).maps.normal).toEqual(baked.maps.normal);
    expect(surfaceCacheStats().bytes).toBeLessThanOrEqual(surfaceCacheStats().cap);
    const s=scene();s.materials.push(m);
    expect(()=>craftCommands('craft_material',{id:'sheet',kind:'iron'},s)).toThrow(/replace/);
    const edit=craftCommands('craft_material',{id:'sheet',replace:true,dirt:.91},s);
    expect(edit.commands[0].op).toBe('modify_material');
    const after=edit.commands[0].args as typeof m;
    expect(after.recipe.source.layers).toEqual([...source.layers]);
    expect(after.recipe.source.color).toBe(source.color);
    expect(after.recipe.sha256.orm).not.toEqual(m.recipe.sha256.orm);
    expect(after.recipe.master).not.toEqual(m.recipe.master);
    expect(()=>channels({...m,roughness:.95},masterBytes(m.master_base!))).toThrow(/rebake/);
    expect(()=>channels(m,new Uint8Array(7))).toThrow(/mismatch/);
  },60000);
  test('normal vectors, distinct occlusion and relief, bounded semantic inputs',()=>{
    const {maps}=bakeSurface({id:'cloth',kind:'fabric'});
    let err=0;const levels=new Set<number>(),cavity=new Set<number>();
    for(let i=0;i<maps.normal.length;i+=4){
      const q=maps.normal;
      err=Math.max(err,Math.abs(1-Math.hypot(q[i]/127.5-1,q[i+1]/127.5-1,q[i+2]/127.5-1)));
      levels.add(maps.height[i]);cavity.add(maps.orm[i]);
    }
    expect(err).toBeLessThan(.007);expect(levels.size).toBeGreaterThan(15);expect(cavity.size).toBeGreaterThan(15);
    expect(()=>material({id:'cloth',kind:'fabric',layers:[{kind:'grain',amount:2}]})).toThrow();
    expect(()=>material({id:'clay',kind:'stone',size:4096 as 128})).toThrow();
    expect(()=>material({id:'clay',kind:'stone',layers:Array(30).fill({})})).toThrow();
    expect(()=>material({id:'clay',kind:'stone',path:'/etc'} as any)).toThrow(/unexpected/);
  },60000);
});
describe('Mechanism authoring',()=>{
  test('arbitrary-order DAG, fixed rod length, editable timing and loop closure',()=>{
    const {clip,report}=mechanism({id:'lathe',duration:2.4,turns:2,phase:.2,parts:[
      {kind:'follow',target:'sleeve',goal:'shuttle',offset:[0,0,.3]},
      {kind:'sliderCrank',target:'link',slider:'shuttle',driveBy:'rack',origin:[0,1,0],radius:.11,length:.7,line:.1,side:-1},
      {kind:'spin',target:'rack',driveBy:'handles',ratio:-.5},
      {kind:'spin',target:'handles'}]});
    expect(report.evaluationOrder).toEqual(['handles','rack','link','sleeve']);
    expect(report.samples).toBe(73);
    const get=(target:string,ch:string,t:number)=>sampleTrack(clip.tracks.find(s=>s.target===target&&s.channel===ch)!,t);
    let worst=0;
    for(let i=0;i<=72;i++){
      const t=i/30,a=get('rack','rotation',t)[2],x=get('shuttle','position',t),p=get('sleeve','position',t);
      const u=.11*Math.cos(a),v=1+.11*Math.sin(a);
      worst=Math.max(worst,Math.abs(Math.hypot(u-x[0],v-x[1])-.7),Math.abs(x[0]-p[0]),Math.abs(p[2]-.3));
    }
    expect(worst).toBeLessThan(1e-7);
  });
  test('planar hand maintains authored contact and rejects unreachable goals',()=>{
    const run=(height:number)=>mechanism({id:'grip',duration:1,parts:[
      {kind:'ik',target:'upper',elbow:'lower',origin:[0,1,0],goal:'tool',lengths:[.5,.4]},
      {kind:'slide',target:'tool',axis:'x',base:[.35,height,0],amplitude:.15}]});
    const {clip,report}=run(.58);
    expect(report.maxAnalyticReachError).toBeLessThan(1e-12);
    expect(()=>run(-2)).toThrow(/unreachable/);expect(clip.tracks.length).toBe(3);
  });
  test('invalid DAGs and broken loop seams cannot be committed',()=>{
    expect(()=>mechanism({id:'bad',duration:1,parts:[{kind:'spin',target:'a',driveBy:'b'},{kind:'spin',target:'b',driveBy:'a'}]})).toThrow(/cyclic/);
    expect(()=>mechanism({id:'bad',duration:1,parts:[{kind:'spin',target:'a'},{kind:'spin',target:'a'}]})).toThrow(/duplicate/);
    expect(()=>mechanism({id:'bad',duration:1,parts:[{kind:'spin',target:'a',ratio:.5}]})).toThrow(/loop/);
    expect(()=>mechanism({id:'bad',duration:1,parts:[{kind:'sliderCrank',target:'a',slider:'b',length:.2,radius:.5,origin:[0,0,0]}]})).toThrow(/rod/);
  });
});
describe('Physical contacts',()=>{
  test('moving-anchored rope, deterministic caching, invalidation and cancellation',()=>{
    const s=scene('a','b','c');
    const cfg={id:'rope',duration:2,bodies:[
      {target:'a',mass:0,radius:.05,trajectory:[{time:0,value:[0,2,0] as [number,number,number]},{time:2,value:[.5,2,0] as [number,number,number]}]},
      {target:'b',radius:.05,position:[0,1.4,0] as [number,number,number]},
      {target:'c',radius:.05,position:[0,.8,0] as [number,number,number]}],
      links:[{a:'a',b:'b',length:.6},{a:'b',b:'c',length:.6}]};
    clearPhysicsCache();const first=physics(cfg,s);expect(first.report.cached).toBeFalse();
    expect(first.report.maxLinkError).toBeLessThan(.0002);
    const ref=structuredClone(first.clip);first.clip.tracks[0].keys[0].value[1]=99;
    const cached=physics(cfg,s);expect(cached.report.cached).toBeTrue();expect(cached.clip).toEqual(ref);
    s.revision++;expect(physics(cfg,s).report.cached).toBeFalse();
    expect(()=>physics(cfg,s,AbortSignal.abort())).toThrow();
  });
  test('separation and bounce; buoyant response; over-budget denial',()=>{
    const s=scene('a','b');
    const drop=physics({id:'fall',duration:2,bodies:[{target:'a',radius:.1,bounce:.85},{target:'b',radius:.1,position:[0,1,0]}]},s);
    expect(drop.report.contacts).toBeGreaterThan(0);expect(drop.report.maxPenetration).toBeLessThan(.001);
    const boat=physics({id:'floating',duration:4,water:{level:1,amplitude:.025},bodies:[{target:'b',radius:.22,position:[0,.9,0]}]},s);
    expect(boat.report.submergedSteps).toBeGreaterThan(100);expect(boat.clip.tracks[0].keys.at(-1)!.value[1]).toBeGreaterThan(.92);
    expect(()=>physics({id:'bomb',duration:120,bodies:Array(500).fill({})},s)).toThrow();
  });
});
test('character keeps rig skin counts, normalized weighting and compatible action',()=>{
  const s=scene(),actor=character({id:'screenprint',height:1.59,head:1.02,build:.87,expression:'curious',coat:'#173d4e',action:'look'},s);
  const a=animationOf({metadata:actor.commands.at(-1)!.args})!;
  expect(a.rigs[0].bones.length).toBe(18);expect(a.rigs[0].skins.length).toBe(9);
  expect(a.clips[0].tracks.some(t=>t.target==='screenprint.brow')).toBeTrue();
  expect(a.clips[0].tracks.every(t=>t.target.startsWith('screenprint.'))).toBeTrue();
  for(const skin of a.rigs[0].skins){
    const weights=skin.weights;let bad=0;
    for(let i=0;i<weights.length;i+=4)if(Math.abs(weights[i]+weights[i+1]+weights[i+2]+weights[i+3]-1)>1e-6)bad++;
    expect(bad).toBe(0);
  }
});
