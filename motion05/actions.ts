import type {V} from '../animation/runtime';
import {harbour05 as site} from '../world05/contract';
import {v,vec,xyz,rotate,clamp,ramp,travel,unit,mix,hump,curve} from './curves';
import type {Vector3} from 'three';
export const durations={
  delivery:site.action.duration, idle:4, walk:4, run:3, transition:4, turn:2.5, sit:4, stairs:5, look:4, deck:4
};
export type Action05=keyof typeof durations;
export type PoseOptions={
  surface?:(x:number,z:number)=>number;
  deck?:(seconds:number)=>{position:V;rotation:V};
  /** Station on the deck relative to the vessel's waterline pivot, metres. */
  deckStation?:V;
  /** Position of the vessel's pivot in world space. */
  deckOrigin?:V;
  lookTarget?:V;
};
export const sides=['L','R'] as const;
export type Side=typeof sides[number];
export const sign=(s:Side)=>s==='L'?1:-1;
export type Sole={point:Vector3;yaw:number;planted:boolean};
function locomote(progress:number,n:number,z:number,dz:number,running:number,footOffset:number,ground:(x:number,z:number)=>number){
  const phase=clamp(progress,0,n);
  const q=Math.PI*phase;
  function sole(s:Side):Sole{
    const x=sign(s)*footOffset, i=s==='L'?0:1;
    let u=z,y=ground(x,u),stance=true;
    for(let k=i;k<n;k+=2){
      // Flight overlap is a *physical* air phase, not a stretched planted foot.
      const air=running*.10;
      const a=unit(phase,k===0?k:k-air,k===n-1?k+1:k+1+air);
      if(a<=0)break;
      const target=z+dz*Math.min(k+1,n-1)/(n-1);
      const floor=ground(x,target);
      const basis=ramp(a);
      const arc=hump(a);
      y=mix(y,floor,basis)+arc*(.105+running*.115+Math.abs(floor-y));
      u=mix(u,target,basis);
      if(a<1){stance=false;break}
    }
    return {point:v(x,y,u),yaw:0,planted:stance}
  }
  const drive=ramp(phase,0,.65)*ramp(phase,n,n-.65);
  const zNow=z+dz*travel(phase,n);
  return {L:sole('L'),R:sole('R'),sway:-(.048-running*.026)*Math.sin(q)*drive,
    zNow,swing:Math.cos(q)*drive,drive,bob:drive*(-.014-(.018+running*.02)*Math.cos(2*q))};
}
function sideStep(phase:number,x0:number,x1:number,z:number,offset:number,ground:(x:number,z:number)=>number){
  function foot(s:Side):Sole{
    let x=x0+sign(s)*offset;
    for(let k=s==='L'?0:1;k<6;k+=2){
      const f=clamp(phase-k);
      const target=x0+sign(s)*offset+(x1-x0)*(1+Math.floor(k/2))/3;
      if(f<1){
        const y=mix(ground(x,z),ground(target,z),ramp(f))+.069*hump(f);
        return {point:v(mix(x,target,ramp(f)),y,z),yaw:0,planted:f===0};
      }
      x=target;
    }
    return {point:v(x,ground(x,z),z),yaw:0,planted:true};
  }
  const h=(x1-x0)/3;
  let x=x0;
  for(let k=0;k<3;k++)x+=h*ramp(phase-2*k,.10,1.9);
  return {L:foot('L'),R:foot('R'),x}
}
/** Editable director controls. Position is the pivot on the support plane;
 * hips move relative to it. Foot targets are world-space sole projections. */
export function blocking(action:Action05,t:number,offset:number,options:PoseOptions={}){
  if(!Object.hasOwn(durations,action)||!Number.isFinite(t))throw RangeError('Unknown action or invalid time');
  t=clamp(t,0,durations[action]);
  const ground=options.surface??(()=>site.dock.y);
  const breath=Math.sin(t*Math.PI/2);
  let run=0,swing=0,bob=0,sway=0,crouch=0,lean=.026+.012*breath,headPitch=.008*breath,headYaw=0,twist=0;
  let grip=0,reach=0,carry=0,sit=0,yaw=0,hipZ=0,roll=0;
  let origin=v(),orientation=xyz(),cargo=vec([...site.cargo.from]);
  function plant(x:number,z:number,angle=0):Sole{return {point:v(x,ground(x,z),z),yaw:angle,planted:true}}
  let L=plant(offset,0),R=plant(-offset,0);
  switch(action){
    case 'delivery':{
      const [x0, ,z0]=site.action.actorFrom,[x1,,z1]=site.action.actorTo;
      const p=5*unit(t,.4,2.4);
      const walk=locomote(p,5,z0,z1-z0,0,offset,(x,z)=>ground(x+x0,z));
      L=walk.L;R=walk.R;
      L.point.x+=x0; R.point.x+=x0;
      origin=v(x0,0,walk.zNow);
      sway=walk.sway;bob=walk.bob;swing=walk.swing;
      lean+=.044*walk.drive;twist=-.075*swing;
      reach=ramp(t,2.37,3.26)*ramp(t,7.94,7.23);
      grip=ramp(t,3.26,3.4)*ramp(t,7.23,7.1);
      carry=ramp(t,3.4,4.3)*ramp(t,7.1,6.3);
      const weight=curve([[0,0],[2.22,0],[2.43,-.04],[3.24,1],[3.43,1],[4.24,.23],
        [4.38,.26],[6.24,.26],[7.04,1],[7.21,1],[7.86,-.03],[8,0]],t);
      crouch=.148*weight;
      hipZ=-.062*weight;
      lean+=.54*weight;
      headPitch+=.36*ramp(t,1.94,2.87)*ramp(t,7.8,7.2)-.48*weight;
      headYaw=-.56*ramp(t,7.38,7.92)+.12*ramp(t,3.9,4.5)*ramp(t,6.25,5.7);
      if(t>=2.4){
        const phase=6*unit(t,4.3,6.3);
        const side=sideStep(phase,x0,x1,z1,offset,ground);
        L=side.L;R=side.R;
        origin.x=side.x;
        sway=-.076*Math.sin(Math.PI*phase)*ramp(phase,0,.45)*ramp(phase,6,5.55);
        bob=-.018*hump(phase%1);
        roll=-sway*.34;
      }
      cargo.x=origin.x+.63*sway*carry;
      cargo.y+=carry*(.225+.57*bob)+.007*hump(unit(t,4.15,4.48));
      cargo.z+=-.050*carry+.022*hump(unit(t,3.4,4.3))+.015*hump(unit(t,6.3,7.1));
      break;
    }
    case 'run':case 'walk':case 'transition':{
      const n=action==='walk'?8:10;
      run=action==='run'?1:action==='transition'?ramp(t,1.55,2.45):0;
      const advance=action==='transition'?(t<=1.5?2*t:t<=2.5?2*t+.5*(t-1.5)**2:3*t-2):n*t/durations[action];
      const distance=action==='walk'?3.4:action==='run'?5.36:4.53;
      // Each step has fixed landing coordinates throughout a speed transition.
      const walk=locomote(advance,n,-2,distance,run,offset,ground);
      L=walk.L;R=walk.R;
      origin.z=walk.zNow; sway=walk.sway;bob=walk.bob;swing=walk.swing;
      lean+=walk.drive*(.042+.125*run);twist=-.13*swing;
      break;
    }
    case 'turn':{
      // Rotate by stepping around a common centre. Neither planted sole spins.
      const p=4*unit(t,.20,2.30),angle=Math.PI*.48;
      yaw=angle*travel(p,4);
      function step(s:Side):Sole{
        let a=0;
        for(let k=s==='L'?0:1;k<4;k+=2){
          const u=clamp(p-k);
          a=mix(a,angle*Math.min(1,(k+1)/3),ramp(u));
        }
        const point=rotate(v(sign(s)*offset,0,0),xyz(0,a,0));
        const swing=(Math.floor(p)%2===0)===(s==='L');
        point.y=ground(point.x,point.z)+(swing?.09*hump(p%1):0);
        return {point,yaw:a,planted:!swing||p%1===0}
      }
      L=step('L');R=step('R');sway=-.042*Math.sin(Math.PI*p);
      headYaw=.42*ramp(t,.03,.5)*ramp(t,2.4,1.85);
      twist=.15*ramp(t,.1,.6)*ramp(t,2.25,1.8);
      orientation=xyz(0,yaw,0);
      break;
    }
    case 'stairs':{
      // Tread centres compensate for the long toe box. Lift clear first,
      // traverse second, then settle vertically. Last step brings feet together.
      const {x,z,count,run:depth,rise}=site.stair;
      const first=z-depth+.108,progress=(count+1)*unit(t,.22,4.78);
      function step(s:Side):Sole {
        let y=site.dock.y,u=first,planted=true;
        for(let k=s==='L'?0:1;k<=count;k+=2){
          const f=clamp(progress-k);
          if(f<=0)break;
          const step=Math.min(k+1,count);
          y=mix(y,site.dock.y+rise*step,ramp(f,0,.46))+.074*hump(f);
          u=mix(u,first+step*depth,ramp(f,.35,.93));
          if(f<1){planted=false;break}
        }
        return {point:v(x+sign(s)*offset,y,u),yaw:0,planted}
      }
      L=step('L');R=step('R');
      origin.z=first+depth*count*travel(progress,count+1);
      origin.x=x;
      const f=progress%1;
      origin.y=site.dock.y+rise*clamp(Math.floor(progress)-1+ramp(f,0,.58),0,count);
      sway=-.046*Math.sin(Math.PI*progress); swing=(L.point.z-R.point.z)/(.98*depth);
      lean+=.15*ramp(t,0,.74)*ramp(t,5,4.41); headPitch=.20;bob=-.022*hump(f);
      break;
    }
    case 'sit': {
      const b=site.bench;
      sit=ramp(t,.48,1.67)*ramp(t,3.61,2.41);
      const leanIn=hump(unit(t,.18,1.71))+hump(unit(t,2.17,3.85));
      lean+=.49*leanIn; headPitch=-.40*leanIn;
      origin=v(b.x,0,b.z+.43);hipZ=-.43*sit;
      L=plant(origin.x+offset,origin.z); R=plant(origin.x-offset,origin.z);
      break;
    }
    case 'deck':{
      if(!options.deck||!options.deckStation)throw Error('Provide deck(t) and local deckStation');
      const p=options.deck(t);
      orientation=xyz(...p.rotation);
      origin=vec(options.deckOrigin??[...site.boat.center]).add(vec(p.position))
        .add(rotate(vec(options.deckStation),orientation));
      L={point:origin.clone().add(rotate(v(offset*1.48),orientation)),yaw:0,planted:true};
      R={point:origin.clone().add(rotate(v(-offset*1.48),orientation)),yaw:0,planted:true};
      roll=-p.rotation[2]*.78;lean-=p.rotation[0]*.72;bob=-.021;
      break;
    }
    case 'look':{
      const target=vec(options.lookTarget??[...site.boat.center]);
      const f=ramp(t,.2,1.48)*ramp(t,3.91,2.82);
      const aim=clamp(Math.atan2(target.x,target.z),-1.3,1.3);
      const pitch=clamp(Math.atan2(1.60-target.y,Math.hypot(target.x,target.z)),-.4,.4);
      twist=aim*.38*ramp(t,.42,1.67)*ramp(t,3.98,2.96);
      headYaw=aim*f-twist;headPitch=f*pitch;
      sway=aim*f*.021;break;
    }
    case 'idle':{
      sway=.009*breath;twist=.018*breath;headYaw=-.025*breath;
      break;
    }
  }
  const parameters=[origin.x,origin.y,origin.z,...orientation.toArray(),...L.point.toArray(),...R.point.toArray(),headYaw,headPitch,lean];
  if(!parameters.every(n=>Number.isFinite(n)&&Math.abs(n)<=1e4))throw RangeError('Unbounded stage input');
  return {L,R,origin,orientation,run,swing,bob,sway,crouch,lean,headPitch,headYaw,twist,
    grip,reach,carry,sit,yaw,hipZ,roll,cargo,breath};
}
