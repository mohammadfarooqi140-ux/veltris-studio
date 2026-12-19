/* Alpha.6 browser prototype glue. External file so the page CSP can stay
 * script-src 'self' with no unsafe-inline. */
import {demoSphere,parseObj,project} from './viewer-core.mjs';
const canvas=document.getElementById('view'),ctx=canvas.getContext('2d');
const statsEl=document.getElementById('stats');
let mesh=demoSphere(),yaw=0.6,pitch=0.4,kernel=null,statsCache={mesh:null,text:''};

async function loadKernel(){
  // Same ABI as efficiency/wasm/mesh-stats.ts; inlined because this page
  // must not import TypeScript. Kept deliberately tiny and identical.
  const bytes=await (await fetch('../wasm/mesh-stats.wasm')).arrayBuffer();
  const {instance}=await WebAssembly.instantiate(bytes,{});
  const ex=instance.exports;
  if(ex.veltris_abi_version()!==1)throw new Error('unsupported wasm ABI');
  return (m)=>{
    const verts=m.positions.length/3,tris=m.indices.length/3;
    const posPtr=1024,idxPtr=posPtr+verts*12,outPtr=Math.ceil((idxPtr+tris*12)/8)*8;
    const needed=outPtr+80,have=ex.memory.buffer.byteLength;
    if(needed>have)ex.memory.grow(Math.ceil((needed-have)/65536));
    new Float32Array(ex.memory.buffer,posPtr,verts*3).set(m.positions);
    new Uint32Array(ex.memory.buffer,idxPtr,tris*3).set(m.indices);
    const rc=ex.veltris_mesh_stats(posPtr,verts,idxPtr,tris,outPtr);
    if(rc!==0)throw new Error('wasm rejected mesh rc '+rc);
    return new Float64Array(ex.memory.buffer,outPtr,10);
  };
}
function draw(){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const pts=project(mesh.positions,{yaw,pitch,scale:180,cx:320,cy:240});
  ctx.strokeStyle='#7fd4ff';ctx.lineWidth=1;ctx.beginPath();
  const stride=Math.max(1,Math.floor(mesh.indices.length/3/4000));
  for(let t=0;t<mesh.indices.length;t+=3*stride){
    const [a,b,c]=[mesh.indices[t],mesh.indices[t+1],mesh.indices[t+2]];
    ctx.moveTo(pts[a*2],pts[a*2+1]);ctx.lineTo(pts[b*2],pts[b*2+1]);
    ctx.lineTo(pts[c*2],pts[c*2+1]);ctx.closePath();
  }
  ctx.stroke();
  if(kernel){
    // Stats depend only on the mesh: recomputing on every pointermove
    // during orbit was the prototype's main waste. Cache per mesh object.
    if(statsCache.mesh!==mesh){
      const o=kernel(mesh);
      statsCache={mesh,text:
        `triangles ${o[9]}  area ${o[6].toFixed(4)}  signed volume ${o[7].toFixed(4)}  degenerate ${o[8]}\n`+
        `bounds [${o[0].toFixed(3)}, ${o[1].toFixed(3)}, ${o[2].toFixed(3)}] .. [${o[3].toFixed(3)}, ${o[4].toFixed(3)}, ${o[5].toFixed(3)}]`};
    }
    statsEl.textContent=statsCache.text;
  }
}
let drag=null;
canvas.addEventListener('pointerdown',e=>{drag={x:e.clientX,y:e.clientY};});
addEventListener('pointerup',()=>{drag=null;});
addEventListener('pointermove',e=>{
  if(!drag)return;
  yaw+=(e.clientX-drag.x)*0.01;pitch+=(e.clientY-drag.y)*0.01;
  drag={x:e.clientX,y:e.clientY};draw();
});
addEventListener('dragover',e=>e.preventDefault());
addEventListener('drop',async e=>{
  e.preventDefault();
  const file=e.dataTransfer.files[0];if(!file)return;
  // Size gate before reading: parseObj's 16 MiB check runs after the whole
  // file is already in memory.
  if(file.size>16*1024*1024){statsEl.textContent='rejected: OBJ file exceeds 16 MiB budget';return;}
  try{mesh=parseObj(await file.text());draw();}
  catch(err){statsEl.textContent='rejected: '+err.message;}
});
loadKernel().then(k=>{kernel=k;draw();}).catch(err=>{
  statsEl.textContent='wasm unavailable ('+err.message+'); wireframe still works';
  draw();
});
