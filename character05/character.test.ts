import {test,expect} from 'bun:test';
import {makeSailor,resolveBody,type Part,type SailorOptions} from './index';
import {cross,sub,dot} from './surfaces';
import type {Vector as V} from '../app/contracts';
const limb=(part:Part,n:number):V=>part.positions.slice(n*3,n*3+3) as V;
const bind=makeSailor();
function verify(part:Part){
  const map=new Map<string,[number,number]>();
  let vol=0;
  for(const f of part.faces){
    const [a,b,c]=f.map(index=>limb(part,index));
    const normal=cross(sub(b,a),sub(c,a));
    if(!(dot(normal,normal)>1e-22))throw Error('Degenerate: '+part.id+':'+f);
    vol+=dot(normal,a);
    for(let i=0;i<3;i++){
      const p=f[i],q=f[(i+1)%3],k=Math.min(p,q)+'/'+Math.max(p,q);
      const [n,w]=map.get(k)??[0,0];
      map.set(k,[n+1,w+(p<q?1:-1)]);
    }
  }
  expect(vol).toBeGreaterThan(0);
  expect([...map.values()].every(([n,w])=>n===2&&w===0)).toBe(true);
  expect(part.uvs.length*3).toBe(part.positions.length*2);
  expect(part.uvs.every(v=>v>=0&&v<=1)).toBe(true);
}
test('native surfaces are closed, nondegenerate, outward and consistently wound',()=>{
  for(const p of bind.parts)verify(p);
  expect(bind.parts.length).toBeLessThanOrEqual(64);
  expect(bind.parts.reduce((n,p)=>n+p.positions.length/3,0)).toBeLessThan(22000);
  expect(bind.commands.length).toBeLessThanOrEqual(256);
},30000);
test('left +X default; planted soles, palmar grip and finger tip anchors',()=>{
  for(const d of ['L','R'] as const){
    const sole=bind.parts.find(p=>p.side===d&&p.id.endsWith('sole'+d))!;
    expect(Math.min(...sole.positions.filter((_,i)=>i%3===1))).toEqual(0);
    expect(bind.anchors['hand'+d][0]*(d==='L'?1:-1)).toBeGreaterThan(.2);
    for(const key of ['thumb','index','middle','ring','pinky']){
      const p=bind.parts.find(p=>p.region===key&&p.side===d)!;
      const tip=bind.anchors[key+'Tip'+d];
      let distance=Infinity;
      for(let i=0;i<p.positions.length/3;i++){distance=Math.min(distance,Math.hypot(...sub(limb(p,i),tip)))}
      expect(distance).toBeLessThan(.005);
    }
  }
});
test('stable identity, muscles, stylization, costume and headless repeatability',()=>{
  expect(JSON.stringify(makeSailor().commands)).toEqual(JSON.stringify(bind.commands));
  const params:SailorOptions={height:1.89,build:.6,identity:.86,stylization:.7,shoulderWidth:1.04,legRatio:.98,
    muscles:{forearm:.75,pectorals:.66,deltoid:.7,calf:.45,quadriceps:.8}};
  const v=makeSailor(params);
  expect(v.parts.map(p=>p.id)).toEqual(bind.parts.map(p=>p.id));
  for(let i=0;i<v.parts.length;i++){
    expect(v.parts[i].positions.length).toEqual(bind.parts[i].positions.length);
    expect(JSON.stringify(v.parts[i].faces)===JSON.stringify(bind.parts[i].faces)).toBe(true);
    verify(v.parts[i]);
  }
  const alt=makeSailor({facialHair:'none',footwear:'bare'});
  expect(alt.parts.length).toEqual(bind.parts.length-1);
  for(const p of alt.parts)verify(p);
  const elbow=makeSailor({muscles:{forearm:.9}});
  expect(Object.keys(elbow.anchors)).toEqual(Object.keys(bind.anchors));
  expect(elbow.parts.filter((p,i)=>JSON.stringify(p.positions)!==JSON.stringify(bind.parts[i].positions)).map(p=>p.id))
    .toEqual(['sailor.geo.forearmL','sailor.geo.forearmR']);
},30000);
test('invalid character inputs fail before command generation',()=>{
  for(const o of [{height:0},{legRatio:NaN},{identity:Infinity},{id:'../x'},{origin:[1,2]},{yaw:20},{muscles:{calf:-2}},{footwear:'x'}])
    expect(()=>resolveBody(o as SailorOptions)).toThrow();
});
