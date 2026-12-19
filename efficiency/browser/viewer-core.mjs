/**
 * Alpha.6 browser prototype core: pure functions, no DOM, no network.
 * Imported by index.html in the browser and by efficiency tests under bun,
 * so the tested code is the shipped code. EXPERIMENTAL.
 */
/** Bounded OBJ reader: v/f lines only, fan triangulation, hard budgets.
 * Anything malformed throws; nothing is fetched or executed. */
export function parseObj(text,{maxVerts=200000,maxTris=400000}={}){
  if(typeof text!=='string'||text.length>16*1024*1024)throw new Error('OBJ text exceeds 16 MiB budget');
  if(!Number.isInteger(maxVerts)||maxVerts<1||!Number.isInteger(maxTris)||maxTris<1)
    throw new Error('OBJ budgets must be positive integers');
  const positions=[],indices=[];
  for(const raw of text.split(/\r?\n/)){
    const line=raw.trim();
    if(line.startsWith('v ')){
      const p=line.slice(2).trim().split(/\s+/).map(Number);
      if(p.length<3||p.slice(0,3).some(x=>!Number.isFinite(x)))throw new Error('malformed OBJ vertex: '+line.slice(0,64));
      positions.push(p[0],p[1],p[2]);
      if(positions.length/3>maxVerts)throw new Error('OBJ vertex budget exceeded');
    }else if(line.startsWith('f ')){
      const refs=line.slice(2).trim().split(/\s+/).map(tok=>{
        const n=Number(tok.split('/')[0]);
        if(!Number.isInteger(n)||n===0)throw new Error('malformed OBJ face: '+line.slice(0,64));
        return n>0?n-1:positions.length/3+n;
      });
      if(refs.length<3)throw new Error('OBJ face needs at least 3 vertices');
      for(const r of refs)if(r<0||r>=positions.length/3)throw new Error('OBJ face index out of range');
      for(let i=1;i+1<refs.length;i++)indices.push(refs[0],refs[i],refs[i+1]);
      if(indices.length/3>maxTris)throw new Error('OBJ triangle budget exceeded');
    }
  }
  if(!indices.length)throw new Error('OBJ contains no faces');
  return {name:'obj',positions,indices};
}
/** Deterministic UV sphere for the demo scene. */
export function demoSphere(segments=48,rings=32,radius=1){
  if(!Number.isInteger(segments)||segments<3||segments>512||!Number.isInteger(rings)||rings<2||rings>512)
    throw new Error('sphere resolution out of bounds');
  if(!Number.isFinite(radius)||radius<=0||radius>1e6)throw new Error('sphere radius out of bounds');
  const positions=[],indices=[];
  for(let r=0;r<=rings;r++){
    const phi=Math.PI*r/rings;
    for(let s=0;s<=segments;s++){
      const th=2*Math.PI*s/segments;
      positions.push(radius*Math.sin(phi)*Math.cos(th),radius*Math.cos(phi),radius*Math.sin(phi)*Math.sin(th));
    }
  }
  for(let r=0;r<rings;r++)for(let s=0;s<segments;s++){
    const a=r*(segments+1)+s,b=a+segments+1;
    indices.push(a,b,a+1,b,b+1,a+1);
  }
  return {name:'demo-sphere',positions,indices};
}
/** Orthographic orbit projection to canvas points; pure and testable. */
export function project(positions,{yaw=0.6,pitch=0.4,scale=180,cx=320,cy=240}={}){
  if(![yaw,pitch,scale,cx,cy].every(Number.isFinite)||scale===0)throw new Error('projection parameters must be finite, scale non-zero');
  if(!positions||positions.length%3)throw new Error('positions length must be a multiple of 3');
  for(const v of positions)if(!Number.isFinite(v))throw new Error('positions must be finite');
  const cyaw=Math.cos(yaw),syaw=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
  const out=new Float64Array(positions.length/3*2);
  for(let i=0;i<positions.length;i+=3){
    const x=positions[i],y=positions[i+1],z=positions[i+2];
    const rx=x*cyaw+z*syaw,rz=-x*syaw+z*cyaw;
    const ry=y*cp-rz*sp;
    out[i/3*2]=cx+rx*scale;out[i/3*2+1]=cy-ry*scale;
  }
  return out;
}
