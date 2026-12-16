// Offline authoring helper: real geometric displacement, not a shader offset.
// The output is a native editable quad cage. No runtime JS dependency in a scene.
import {sample} from './texture.mjs';
import {bakeMaterial} from './bake.mjs';

const count=n=>Number.isInteger(n)&&n>=2&&n<=128;
const finite=(n,min,max)=>Number.isFinite(n)&&n>=min&&n<=max;
export function displacedPatch(tile,{columns=32,rows=24,width=1.6,height=1,depth=.035,
    zero=.5,folds=0,sag=0,pinned=false}={}){
  if(!count(columns)||!count(rows)||(columns+1)*(rows+1)>8192)
    throw RangeError('Displaced patch exceeds 8192 cage vertices or 128 cells per side');
  if(!finite(width,.01,1000)||!finite(height,.01,1000)||!finite(depth,-height,height)||
     !finite(zero,0,1)||!finite(folds,0,.3*height)||!finite(sag,0,.35*height)||typeof pinned!=='boolean')
    throw RangeError('Displaced patch dimensions or amplitude outside limits');
  const vertices=[],uvs=[],faces=[],stride=columns+1;
  for(let j=0;j<=rows;j++) for(let i=0;i<=columns;i++){
    const u=i/columns,v=j/rows,arc=4*u*(1-u),t=1-v;
    const d=depth*(sample(tile,u,v)[0]-zero);
    const phase=2*Math.PI*(u*4.25+.18*Math.sin(v*Math.PI)*(u-.5));
    // Shallow secondary folds radiate from the supports as the cloth slackens.
    const flutes=.75*Math.sin(phase)+.19*Math.sin(2*phase-.7)+.06*Math.sin(3*phase);
    const z=(pinned?Math.min(1,t*4+arc):1)*(d+folds*(.46+.54*v)*flutes);
    vertices.push([(u-.5)*width,(v-.5)*height-sag*arc*(.72+.28*v),z]);
    uvs.push(u,v);
    if(i<columns&&j<rows) {
      const k=j*stride+i;
      faces.push([k,k+1,k+1+stride,k+stride]);
    }
  }
  return {vertices,faces,uvs};
}

// One reversible stack: 48x16 cage -> optional smooth level -> UV authoring.
// Unit local dimensions. Supply a material id and an enclosing transaction.
export function foldedClothCommands({id='study.cloth',materialId,seed=721,detail=1}={}){
  if(![id,materialId].every(x=>typeof x==='string'&&/^[\w:.-]{1,120}$/.test(x))||
    !Number.isInteger(seed)||seed<0||seed>0x7fffffff||![0,1,2].includes(detail))
    throw TypeError('Expected local IDs, integer seed, detail 0, 1 or 2');
  const n=128;
  const surface=displacedPatch({width:n,height:n,data:bakeMaterial('fabric',n,seed).height},
    {columns:48,rows:16,depth:.016,folds:.058,sag:.12,pinned:true});
  const commands=[{op:'create_mesh',args:{id,name:'Gathered linen study',material_id:materialId,
      position:[0,-1.04,.03],metadata:{recipe:'corded-linen',seed,version:1},...surface}}];
  if(detail>0)commands.push({op:'subdivide_surface',args:{id,method:'catmull_clark',levels:detail}},
                           {op:'project_uv',args:{id,projection:'xy'}});
  return commands;
}
