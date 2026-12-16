/** Standalone inspection kernels, NOT applied silently to the harbour.
 * A graph of tetrahedron edges is a compressible soft lattice, not FEM.
 * Spray is drag-only particles deposited by trilinear scatter, not CFD. */
import {finite} from '../simulation/mechanics'
import {Net05,strand05} from './net'
import {wind05,swell05} from './fields'
import {body,sweep05} from './contact'
export function materialStudies05(seconds=2,wind=5){
  const frames=Math.ceil(finite(seconds,.1,8)*60)
  finite(wind,0,14)
  const hair=strand05([0,1.66,0],[0,1.38,0],8,0,true)
  const chain=strand05([0,.9,0],[1,.9,0],14,.16)
  const pouch=new Net05([[0,.65,0],[.19,.65,0],[.095,.65,.18],[.095,.82,.1]],[])
  for(let a=0;a<4;a++)for(let b=a+1;b<4;b++)pouch.join(a,b,.001)
  const snapshots=[]
  for(let f=0;f<=frames;f++){
    if(f>0){
      hair.step(1/60,f/60,6,wind,'hair')
      chain.step(1/60,f/60,6,wind,'cord')
      pouch.step(1/60,f/60,6,wind,'soft',0)
    }
    snapshots.push({t:f/60,hair:[...hair.point],chain:[...chain.point],soft:[...pouch.point]})
  }
  return snapshots
}
/** Volume is a local unit cube of scalar density, z-major; returned particles
 * are x,y,z triples. Each particle follows an age-dependent curved trajectory.
 * Integrate optical depth separately if exporting to a volumetric renderer. */
export function spray05(t:number,seed=1908,n=96,side=16){
  finite(t,0,120);finite(n,1,1024);finite(side,4,48);finite(seed,0,4294967295)
  if(![n,side,seed].every(Number.isInteger))throw RangeError('integer spray inputs')
  const random=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
  const density=new Float32Array(side**3),particles:number[]=[]
  for(let i=0;i<n;i++){
    const age=(random()+t*2)%1*.5
    const force=wind05(t-age,-2.5,-.84,1.8)
    const x=.25+.34*random()+force[0]*(age-(1-Math.exp(-age)))*.55
    const y=.1+age*(1.8+random()-4.905*age)+swell05(-2.5,1.8,t)
    const z=.15+.66*random()+.18*force[2]*age
    if(x<=0||x>=1||y<=0||y>=1||z<=0||z>=1)continue
    particles.push(x,y,z)
    const [a,b,c]=[x,y,z].map(v=>v*(side-1))
    const A=Math.floor(a),B=Math.floor(b),C=Math.floor(c)
    for(let k=C;k<=C+1;k++)for(let j=B;j<=B+1;j++)for(let i=A;i<=A+1;i++)
      density[i+side*j+side*side*k]+=(1-Math.abs(i-a))*(1-Math.abs(j-b))*(1-Math.abs(k-c))
  }
  return {particles,density,side}
}
/** Kinematic hand release feeding an independent swept rigid study. */
export function cargoDrop05(){
  let bodies=[body('p05_cargo',[.75,1.08,.48],[.20,.17,.16],6,[.42,0,0]),
    body('p05_counter',[.45,.595,.48],[1.5,.025,.46],0)]
  const frames=[]
  for(let i=0;i<90;i++){
    const q=sweep05(bodies,1/60)
    bodies=q.bodies
    frames.push({time:(i+1)/60,position:[...bodies[0].center],velocity:[...bodies[0].velocity],contacts:q.contacts})
  }
  return frames
}
