import { packet, pose, rad } from './workshop.mjs';
import { tidekeeper } from './tidekeeper.mjs';
import { cala } from './cala.mjs';
import { drift } from './drift.mjs';

// cache only immutable geometry and materials. Sample poses with native transforms.
const cache=new Map();
export const names={camera:'Drift 35',lamp:'Tidekeeper',coast:'Cala'};
export const elbowDegrees = u => -12+35*u;
export function view(name,u) {
  if(name==='camera') {
    const a=rad(-35+56*u);
    return {eye:[.294*Math.sin(a),.119-.033*u,.016+.294*Math.cos(a)],target:[0,.043,.015],fov:24};
  }
  if(name==='lamp')return {eye:[.44,.36,1.22],target:[.01,.242,0],fov:28.5};
  if(name==='coast')return {eye:[7-4*u,6.87-.69*u,18-1.8*u],target:[-.12,3.56,-1],fov:36.8};
  throw Error('Choose camera, lamp or coast.');
}
export function hero(name,u=.1) {
  if(!(u>=0&&u<=1&&Number.isFinite(u)))throw Error('Time must be 0 to 1');
  const lens=view(name,u);
  if(!cache.has(name)){
    const b=({camera:drift,lamp:tidekeeper,coast:cala})[name]();
    b.stage(lens.eye,lens.target,lens.fov,name==='coast'?[18,20,13]:[.47,.84,.6],name==='coast');
    cache.set(name,{scene:packet(name,names[name],b.commands),commands:b.commands});
  }
  const {scene,commands}=cache.get(name);
  const objects=scene.objects.map(o=>{
    if(o.id==='hero_camera')return {...o,transform:pose(lens.eye),metadata:{...o.metadata,target:lens.target}};
    if(o.id==='elbow')return {...o,transform:{...o.transform,rotation:[0,0,rad(elbowDegrees(u))]}};
    return o;
  });
  return {scene:{...scene,objects},...lens,commands:commands.map((c,i)=>{
    if(c.args.id==='hero_camera')return {...c,args:{...c.args,transform:pose(lens.eye),metadata:{...c.args.metadata,target:lens.target}}};
    if(c.args.id==='elbow')return {...c,args:{...c.args,transform:{...c.args.transform,rotation:[0,0,rad(elbowDegrees(u))]}}};
    return c;
  })};
}
