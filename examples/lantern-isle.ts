/**
 * The Lantern Isle — deterministic, API-only native Veltris first scene.
 * Editable geometry, material and lighting; no textures, assets, or pre-rendered image.
 */
import { deflateSync, inflateSync } from "node:zlib";
import type { Args } from "../app/contracts";
type V = [number, number, number];
type Face = [number, number, number];
type Command = { op: string; args: Args };
export const LANTERN_ISLE_SEED = 42719;
export const LANTERN_ISLE_IDS = {
  roofId: "lantern-isle-roof", treeId: "lantern-isle-tree-west", roofMaterialId: "lantern-isle-roof-mat", cameraId: "lantern-isle-camera",
} as const;
const palette = {
  basalt:[0.115,0.137,0.175], slate:[0.186,0.206,0.249], warmRock:[0.274,0.242,0.24], darkRock:[0.088,0.11,0.144],
  earth:[0.31,0.292,0.191], moss:[0.303,0.405,0.216], mossGold:[0.448,0.493,0.244], mossCool:[0.221,0.327,0.203],
  ochre:[0.76,0.618,0.396], plaster:[0.892,0.748,0.504],
  mortar:[0.233,0.202,0.182], brick:[0.428,0.248,0.195], granite:[0.375,0.337,0.298],
  timber:[0.264,0.153,0.102], endGrain:[0.392,0.209,0.128], door:[0.233,0.35,0.322],
  roof:[0.441,0.212,0.163], path:[0.49,0.465,0.361], pathShade:[0.341,0.337,0.266],
  window:[1,0.692,0.276], windowDeep:[0.376,0.23,0.132], iron:[0.105,0.136,0.16],
  pine:[0.164,0.305,0.235], needle:[0.223,0.383,0.275], fresh:[0.316,0.461,0.299],
  bloom:[0.924,0.614,0.289],
} satisfies Record<string,V>;
type Mat = keyof typeof palette;
const id = (name:string) => "lantern-isle-" + name;
const tau = 2 * Math.PI;
function generator(seed:number) {
  let x = seed >>> 0;
  return () => { x = (Math.imul(x,1664525)+1013904223)>>>0; return x/4294967296; };
}
function meshData() { return { vertices: [] as V[], faces: [] as Face[] }; }
type Geometry = ReturnType<typeof meshData>;
function tri(g:Geometry,a:number,b:number,c:number) { g.faces.push([a,b,c]); }
function quad(g:Geometry,a:number,b:number,c:number,d:number) { tri(g,a,b,c);tri(g,a,c,d); }
function point(g:Geometry,v:V) { return g.vertices.push(v)-1; }
function box(g:Geometry,x0:number,y0:number,z0:number,x1:number,y1:number,z1:number) {
  const i=g.vertices.length;g.vertices.push([x0,y0,z0],[x1,y0,z0],[x1,y1,z0],[x0,y1,z0],[x0,y0,z1],[x1,y0,z1],[x1,y1,z1],[x0,y1,z1]);
  for(const q of [[0,3,2,1],[4,5,6,7],[0,4,7,3],[1,2,6,5],[0,1,5,4],[3,7,6,2]] as const) quad(g,i+q[0],i+q[1],i+q[2],i+q[3]);
}
function solidSlab(g:Geometry,v:V[],thickness:number) {
  const i=g.vertices.length;
  g.vertices.push(...v,...v.map(([x,y,z]):V=>[x,y-thickness,z]));
  quad(g,i,i+1,i+2,i+3);quad(g,i+7,i+6,i+5,i+4);
  for(let k=0;k<4;k++) { const j=(k+1)%4;quad(g,i+k,i+k+4,i+j+4,i+j); }
}
function polygonStone(g:Geometry,x:number,z:number,r:number,h:number,aspect:number,base:number,rng:()=>number) {
  const n=6, i=g.vertices.length, angle=tau*rng();
  for(let j=0;j<n;j++) {
    const t=angle+j*tau/n,s=0.82+rng()*.31;
    const xx=x+Math.cos(t)*r*s, zz=z+Math.sin(t)*r*s*aspect;
    g.vertices.push([xx,base,zz],[x+(xx-x)*.85,base+h*(.85+rng()*.14),z+(zz-z)*.85]);
  }
  const top=point(g,[x,base+h+0.012,z]),bottom=point(g,[x,base,z]);
  for(let j=0;j<n;j++){const a=i+2*j,b=i+2*((j+1)%n);quad(g,a,a+1,b+1,b);tri(g,top,b+1,a+1);tri(g,bottom,a,b);}
}
function ringFrustum(g:Geometry,origin:V,rings:[number,number,number][],sides:number,phase:number,rng:()=>number) {
  const i=g.vertices.length;
  const jitter=Array.from({length:sides},()=>.83+rng()*.31);
  for (const [y,r,offset] of rings) for(let p=0;p<sides;p++) {
    const a=phase+p*tau/sides;
    g.vertices.push([origin[0]+offset+r*jitter[p]!*Math.cos(a),origin[1]+y+(r>.2?Math.sin(a*3+phase)*.055:0),origin[2]+r*jitter[p]!*Math.sin(a)]);
  }
  for(let row=0;row<rings.length-1;row++) for(let j=0;j<sides;j++){
    const k=(j+1)%sides,a=i+row*sides,b=a+sides; quad(g,a+j,b+j,b+k,a+k);
  }
  const lo=i,hi=i+(rings.length-1)*sides;
  const first=point(g,[origin[0]+rings[0]![2],origin[1]+rings[0]![0],origin[2]]);
  const last=point(g,[origin[0]+rings.at(-1)![2],origin[1]+rings.at(-1)![0],origin[2]]);
  for(let j=0;j<sides;j++){const k=(j+1)%sides;tri(g,first,lo+j,lo+k);tri(g,last,hi+k,hi+j);}
}
export async function buildLanternIsle(client:{call(op:string,args:Args):Promise<unknown>}, seed=LANTERN_ISLE_SEED) {
  if(!Number.isInteger(seed)||seed<0||seed>0xffffffff) throw new Error("Lantern Isle seed must be an unsigned 32-bit integer.");
  const rng=generator(seed);
  const commands:Command[]=[];
  function command(op:string,args:Args){commands.push({op,args});}
  function group(slug:string,name:string,parent?:string,position?:V) {
    command("create_object",{id:id(slug),name,kind:"group",...(parent?{parent_id:id(parent)}:{}),...(position?{position}:{}),...(slug==="world"?{metadata:{example:"lantern-isle",seed}}:{})});
  }
  function mesh(slug:string,name:string,mat:Mat,g:Geometry,parent:string) {
    command("create_mesh",{id:id(slug),name,parent_id:id(parent),material_id:id(mat+"-mat"),...g});
  }
  function model(slug:string,name:string,mat:Mat,parent:string,draw:(g:Geometry)=>void){
    const g=meshData();draw(g);mesh(slug,name,mat,g,parent);
  }
  for(const [key,c] of Object.entries(palette)) command("create_material",{
    id:id(key+"-mat"),name:"Lantern Isle / "+key,base_color:[...c,1],roughness:key==="window"?.32:.81,metallic:key==="iron"?.18:0,
    ...(key==="window"?{emissive:[.19,.077,.013]}:{}),
  });
  group("world","The Lantern Isle");
  group("island","Floating island","world");
  group("cottage","Lantern keeper’s cottage","world",[-.28,-.003,-.68]);
  group("pathway","Winding stepping-stone path","world");

  // Circumference is shared by the moss cap and its connected tapered rock strata.
  const n=24, angles=Array.from({length:n},(_,j)=>j*tau/n);
  const radii=angles.map((a)=>1+.07*Math.sin(3*a+.4)+.045*Math.cos(7*a)+.07*(rng()-.5));
  const rings:V[][]=[];
  const layers=[[-.015,1,0,0],[-.38,.985,-.015,.025],[-1.12,.89,.02,-.07],[-1.97,.65,-.16,.03],[-2.86,.43,-.37,.09],[-3.64,.19,-.47,.08],[-3.9,.055,-.69,.14]];
  for(const [y,s,dx,dz] of layers) rings.push(angles.map((a,j):V=>[
    dx+4.0*s*radii[j]!*Math.cos(a), y-.10*s*Math.sin(a*5)+(.075*(rng()-.5))*s,dz+3.0*s*radii[j]!*Math.sin(a),
  ]));
  const cl="island";
  const rocks:Mat[]=["earth","basalt","slate","warmRock","darkRock"];
  const bins=rocks.map(meshData);
  for(let k=0;k<rings.length-1;k++) for(let j=0;j<n;j++){
    const m=(j+1)%n, hi=rings[k]!,lo=rings[k+1]!;
    const bin=k===0?0:1+((Math.floor(j/2)+k*2+(rng()>.72?1:0))%4);
    const g=bins[bin]!,a=point(g,hi[j]!),b=point(g,hi[m]!),c=point(g,lo[m]!),d=point(g,lo[j]!);
    if((j+k)%2===0)quad(g,a,b,c,d);else{tri(g,a,b,d);tri(g,b,c,d);}
  }
  for(let j=0;j<n;j++){const g=bins[4]!;tri(g,point(g,[-.69,-3.94,.14]),point(g,rings[6]![j]!),point(g,rings[6]![(j+1)%n]!));}
  bins.forEach((g,i)=>mesh("rock-band-"+i,["Peaty rim","Basalt facets","Slate facets","Umber fracture faces","Deep rock seams"][i]!,rocks[i]!,g,cl));
  const turfMats:Mat[]=["moss","mossGold","mossCool"], turf=turfMats.map(meshData);
  const inset=angles.map((a,j):V=>[3.0*radii[j]!*Math.cos(a),.005,2.12*radii[j]!*Math.sin(a)]);
  for(let j=0;j<n;j++){
    const k=(j+1)%n,g=turf[j%5===0?1:j%4===0?2:0]!;
    // A flat central contact area gives verified support to every movable prop.
    tri(g,point(g,[0,0,0]),point(g,inset[k]!),point(g,inset[j]!));
    quad(g,point(g,inset[j]!),point(g,inset[k]!),point(g,rings[0]![k]!),point(g,rings[0]![j]!));
  }
  turf.forEach((g,i)=>mesh("moss-cap-"+i,["Moss plateau","Honeyed moss at the edge","Cool shaded moss"][i]!,turfMats[i]!,g,cl));

  function surface(x:number,z:number):number {
    for(const g of turf)for(const [i,j,k] of g.faces){
      const [a,b,c]=[g.vertices[i]!,g.vertices[j]!,g.vertices[k]!];
      const d=(b[2]-c[2])*(a[0]-c[0])+(c[0]-b[0])*(a[2]-c[2]);
      const u=((b[2]-c[2])*(x-c[0])+(c[0]-b[0])*(z-c[2]))/d;
      const v=((c[2]-a[2])*(x-c[0])+(a[0]-c[0])*(z-c[2]))/d;
      if(u>=-1e-10&&v>=-1e-10&&u+v<=1+1e-10) return a[1]*u+b[1]*v+c[1]*(1-u-v);
    }
    throw new Error("Authored prop is outside the Lantern Isle moss cap");
  }
  function support(x:number,z:number,r:number) {
    return Math.min(surface(x,z),...angles.filter((_,i)=>i%3===0).map(a=>surface(x+r*Math.cos(a),z+r*Math.sin(a))));
  }
  group("lantern","Path lantern","world",[1.53,support(1.53,1.63,.07)-.012,1.63]);

  const home="cottage";
  model("foundation","Low stone foundation","granite",home,g=>box(g,-1.35,0,-.91,1.35,.23,.91));
  model("front-wall","Front plaster wall with true door and window openings","plaster",home,g=>{
    const z0=.69,z1=.89;
    for(const span of [[-1.25,-.96],[-.35,-.27],[.24,.47],[1.02,1.25]] as const)
      box(g,span[0],.2,z0,span[1],1.62,z1);
    box(g,-.96,.2,z0,-.35,.73,z1); box(g,-.96,1.28,z0,-.35,1.62,z1);
    box(g,.47,.2,z0,1.02,.73,z1); box(g,.47,1.28,z0,1.02,1.62,z1);
    box(g,-.27,1.31,z0,.24,1.62,z1);
  });
  model("side-walls","Warm plaster sides and rear","ochre",home,g=>{
    box(g,-1.25,.2,-.87,-1.08,1.62,.69);
    box(g,-1.08,.2,-.87,1.12,1.62,-.69);
    for(const z of [[-.87,-.48],[.19,.69]] as const) box(g,1.09,.2,z[0],1.25,1.62,z[1]);
    box(g,1.09,.2,-.48,1.25,.73,.19);box(g,1.09,1.27,-.48,1.25,1.62,.19);
    // Two gable faces close the actual attic behind the eaves.
    tri(g,point(g,[-1.25,1.60,-.87]),point(g,[-1.25,1.60,.89]),point(g,[-1.25,2.37,.01]));
    tri(g,point(g,[1.25,1.60,.89]),point(g,[1.25,1.60,-.87]),point(g,[1.25,2.37,.01]));
  });
  model("warm-glazing","Recessed amber window glazing","window",home,g=>{
    box(g,-.94,.76,.722,-.37,1.24,.746);box(g,.49,.76,.722,1.00,1.24,.746);
    box(g,1.105,.75,-.46,1.135,1.25,.17);
  });
  model("window-reveals","Glazing frame, sills and mullions","timber",home,g=>{
    for (const [a,b] of [[-.96,-.35],[.47,1.02]] as const) {
      const m=(a+b)/2;
      box(g,a-.045,.708,.81,b+.045,.755,.945);box(g,a-.03,1.24,.81,b+.03,1.29,.925);
      box(g,a-.025,.75,.795,a+.025,1.245,.90);box(g,b-.025,.75,.795,b+.025,1.245,.90);
      box(g,m-.018,.756,.781,m+.018,1.244,.87);box(g,a,.968,.78,b,1.003,.87);
    }
    box(g,1.19,.704,-.513,1.314,.754,.22);box(g,1.19,1.24,-.51,1.29,1.29,.22);
    for(const z of [-.482,-.145,.181])box(g,1.156,.75,z-.018,1.284,1.242,z+.018);
    box(g,1.15,.967,-.48,1.28,1.004,.18);
  });
  model("door","Recessed sea-green front door","door",home,g=>{
    box(g,-.251,.233,.745,.22,1.303,.803);
    for(let j=0;j<5;j++){const x=-.237+j*.09; box(g,x,.27,.804,x+.078,1.272,.822);}
  });
  model("frame","Timber corner posts and door frame","timber",home,g=>{
    for(const x of [-1.26,1.182])for(const z of [-.88,.833])box(g,x,.2,z,x+.078,1.66,z+.075);
    for(const x of [-.32,.23])box(g,x,.215,.789,x+.065,1.342,.92);
    box(g,-.324,1.307,.789,.30,1.369,.93);
    box(g,-1.28,1.565,.849,1.28,1.637,.929);
  });
  model("threshold","Two doorstep slabs","path",home,g=>{
    box(g,-.39,0,.85,.37,.104,1.19);box(g,-.32,.10,.85,.31,.21,1.075);
  });
  model("latch","Door iron latch","iron",home,g=>box(g,.12,.739,.816,.184,.777,.862));
  model("roof","Cottage roof and laid clay shingles","roof",home,g=>{
    const x0=-1.43,x1=1.43, ridge=.01,eave=1.065,y=1.59,peak=2.455;
    solidSlab(g,[[x0,y,ridge-eave],[x0,peak,ridge],[x1,peak,ridge],[x1,y,ridge-eave]],.063);
    solidSlab(g,[[x0,peak,ridge],[x0,y,ridge+eave],[x1,y,ridge+eave],[x1,peak,ridge]],.063);
    // Shingle ridges live in the same editable object as the underlying roof.
    for(const sign of [-1,1])for(let row=0;row<5;row++){
      const d=(row+.68)*eave/5.5,z=ridge+sign*d, ry=peak-(peak-y)*d/eave-.004;
      box(g,x0+.04,ry,z-.012,x1-.04,ry+.026,z+.012);
      for(let k=0;k<10;k++){
        const xx=x0+.14+k*.265+(row%2)*.10,z2=z+sign*.037, yy=ry-.041;
        box(g,xx,yy,Math.min(z,z2),xx+.012,yy+.040,Math.max(z,z2));
      }
    }
    box(g,-1.47,2.445,-.043,1.47,2.508,.053);
  });
  model("eaves","Deep projecting cedar eaves","endGrain",home,g=>{
    for(const z of [-1.075,.995])box(g,-1.49,1.527,z,1.49,1.615,z+.081);
    for(const x of [-1.39,1.33])for(const side of [-1,1]) {
      if(side===1)solidSlab(g,[[x,2.442,.01],[x,1.575,1.08],[x+.075,1.575,1.08],[x+.075,2.442,.01]],.081);
      else solidSlab(g,[[x,1.575,-1.06],[x,2.442,.01],[x+.075,2.442,.01],[x+.075,1.575,-1.06]],.081);
    }
  });
  model("chimney","Stone chimney with dark fire flue","mortar",home,g=>{
    box(g,.55,1.94,-.30,.91,2.67,.02);
    box(g,.52,2.655,-.335,.94,2.725,-.27);box(g,.52,2.655,-.045,.94,2.725,.05);
    box(g,.52,2.655,-.27,.585,2.725,-.045);box(g,.865,2.655,-.27,.94,2.725,-.045);
  });
  model("chimney-courses","Four sandstone chimney courses","brick",home,g=>{
    for(let j=0;j<6;j++){const y=2.07+j*.097;
      box(g,.542,y,-.305,.918,y+.08,.024);
    }
  });

  const ps=Array.from({length:10},(_,i):[number,number]=>{const t=i/9;return [-.28+1.56*t+.38*Math.sin(t*Math.PI),.52+1.58*t];});
  for(const [i,[x,z]] of ps.entries()){
    if(i===0)continue;
    model("setts-"+i,"Path setts "+String(i).padStart(2,"0"),i%4===0?"pathShade":"path","pathway",g=>{
      polygonStone(g,x-.131,z+.02,.19+(rng()-.5)*.025,.070,.52,support(x-.131,z+.02,.231)-.013,rng);
      polygonStone(g,x+.132,z-.02,.18+(rng()-.5)*.024,.074,.58,support(x+.132,z-.02,.218)-.013,rng);
    });
  }
  model("pathside-stones","Grouped slate stones beside the path","warmRock","island",g=>{
    for(const [x,z,r,h] of [[-1.84,1.46,.27,.19],[-2.13,1.22,.36,.26],[-1.68,1.36,.16,.12],[2.09,1.73,.26,.17],[2.36,1.64,.34,.23],[2.3,1.91,.18,.12],[1.83,-1.54,.22,.14],[2.02,-1.5,.16,.12]] as const)
      polygonStone(g,x,z,r,h,.79,support(x,z,r*1.16)-.022,rng);
  });
  model("lantern-post","Path lantern cedar post","timber","lantern",g=>{
    box(g,-.041,0,-.041,.041,.73,.041);
    box(g,-.105,.66,-.092,.074,.717,.092);
  });
  model("lantern-glass","Warm lamp glass","window","lantern",g=>box(g,-.128,.706,-.076,.028,.895,.076));
  model("lantern-cage","Black iron lantern cap and cage","iron","lantern",g=>{
    box(g,-.149,.685,-.092,.060,.714,.093);box(g,-.153,.885,-.102,.062,.917,.102);
    for(const x of [-.144,.047])for(const z of [-.088,.074])box(g,x,.714,z,x+.017,.89,z+.017);
    ringFrustum(g,[-.047,.911,0],[[0,.13,0],[.08,.025,0]],4,Math.PI/4,rng);
  });
  for(const [slug,title,x,z,s,lean] of [
    ["tree-west","West wind-bent fir",-2.21,.39,1.0,-.18],
    ["tree-east","East fir",2.26,-.52,.91,.13],
    ["tree-young","Young fir by ledge",2.79,-.82,.55,.13],
    ["tree-back","Back ridge fir",-1.93,-1.55,.63,-.03],
  ] as const){
    group(slug,title,"world",[x,support(x,z,.15*s),z]);
    model(slug+"-trunk",title+" trunk","endGrain",slug,g=>ringFrustum(g,[0,-.02,0],[[0,.13*s,0],[.25*s,.09*s,0],[1.95*s,.061*s,lean*.8]],7,.4,rng));
    for(let k=0;k<4;k++){
      const h=(.53+k*.39)*s,r=(.76-k*.146)*s;
      model(slug+"-canopy-"+k,title+" needle tier "+(k+1),k===0?"pine":k===3?"fresh":"needle",slug,g=>
        ringFrustum(g,[lean*(k+.4)/3,h,-.015*k],[[0,r*.79,0],[.127*s,r,0],[.60*s,r*.52,lean*.22],[.82*s,.026,lean*.28]],8,k*.66+rng()*.22,rng));
    }
  }
  // A few deliberate bunches only; each cluster intersects the moss.
  model("heather-clusters","Heather tufts at the stone groups","mossGold","island",g=>{
    for(const [x,z] of [[-2.28,1.24],[-1.75,1.41],[2.33,1.78],[2.53,1.54],[-1.8,-1.34],[2.16,-1.27]] as const)for(let i=0;i<5;i++){
      const a=rng()*tau,q=rng()*.18,h=.11+rng()*.15;
      const xx=x+Math.cos(a)*q,zz=z+Math.sin(a)*q;
      tri(g,point(g,[xx-.025,-.018,zz]),point(g,[xx+.025,-.018,zz]),point(g,[xx+.075*Math.cos(a),h,zz+.08*Math.sin(a)]));
      tri(g,point(g,[xx,-.018,zz-.025]),point(g,[xx,-.018,zz+.025]),point(g,[xx+.075*Math.cos(a),h,zz+.08*Math.sin(a)]));
    }
  });
  command("create_camera",{id:LANTERN_ISLE_IDS.cameraId,name:"Lantern Isle / Three-quarter dusk",position:[6.3,4.85,8.4],target:[.20,-.18,.04],fov:42,near:.1,far:80});
  command("create_light",{id:id("sun"),name:"Low amber key",type:"directional",color:[1,.747,.485],intensity:2.26,position:[-4.5,6.0,7.0],target:[0,0,0]});
  command("create_light",{id:id("fill"),name:"Cool evening fill",type:"directional",color:[.51,.73,1],intensity:.66,position:[7,3,-6],target:[0,0,0]});
  command("create_light",{id:id("lamp-light"),name:"Path lantern pool",type:"point",color:[1,.52,.16],intensity:.6,position:[1.50,.82,1.68]});
  // Native transaction keeps the authored objects and stable material bindings editable.
  await client.call("transaction",{name:"Build The Lantern Isle",commands});
  return {...LANTERN_ISLE_IDS,seed};
}

/** Place a deterministic dusk backdrop behind the actual native RGBA render.
 * All opaque scene pixels are copied unchanged. No scene image is bundled.
 * Native inspection PNG is 8-bit RGBA, non-interlaced. Bounds reject surprises.
 */
export function finishLanternPreview(nativePng: Uint8Array): Uint8Array {
  const png=Buffer.from(nativePng);
  const signature=Buffer.from([137,80,78,71,13,10,26,10]);
  if(png.length<45||png.length>12*1024*1024||!png.subarray(0,8).equals(signature))throw new Error("Invalid Lantern Isle native PNG");
  const pieces:Buffer[]=[];
  let width=0,height=0,ended=false;
  for(let p=8;p+12<=png.length;){
    const n=png.readUInt32BE(p),tag=png.toString("ascii",p+4,p+8),end=p+12+n;
    if(end>png.length)throw new Error("Truncated Lantern Isle PNG");
    const d=png.subarray(p+8,p+8+n);
    if(tag==="IHDR"){
      if(p!==8||n!==13||d[8]!==8||d[9]!==6||d[10]||d[11]||d[12])throw new Error("Unexpected Lantern Isle PNG encoding");
      width=d.readUInt32BE(0);height=d.readUInt32BE(4);
      if(width<1||height<1||width>1280||height>720)throw new Error("Unexpected Lantern Isle preview bounds");
    }else if(tag==="IDAT")pieces.push(d);else if(tag==="IEND"){ended=true;break;}
    p=end;
  }
  if(!ended||!width||!height||!pieces.length)throw new Error("Incomplete Lantern Isle PNG");
  const stride=width*4,raw=inflateSync(Buffer.concat(pieces),{maxOutputLength:height*(stride+1)});
  if(raw.length!==height*(stride+1))throw new Error("Unexpected Lantern Isle scanline size");
  const decoded=Buffer.alloc(stride*height);
  function paeth(a:number,b:number,c:number){
    const p=a+b-c,aa=Math.abs(p-a),bb=Math.abs(p-b),cc=Math.abs(p-c);
    return aa<=bb&&aa<=cc?a:bb<=cc?b:c;
  }
  for(let y=0;y<height;y++){
    const row=y*(stride+1),filter=raw[row]!;
    if(filter>4)throw new Error("Unsupported Lantern Isle PNG scanline filter");
    for(let x=0;x<stride;x++){
      const i=y*stride+x;
      const a=x>=4?decoded[i-4]!:0,b=y?decoded[i-stride]!:0,c=y&&x>=4?decoded[i-stride-4]!:0;
      const q=filter===0?0:filter===1?a:filter===2?b:filter===3?(a+b)>>1:paeth(a,b,c);
      decoded[i]=(raw[row+1+x]!+q)&255;
    }
  }
  const colors:readonly [number,V][]=[[0,[24,38,56]],[.40,[53,76,100]],[.72,[129,119,129]],[.88,[146,116,108]],[1,[98,91,108]]];
  const out=Buffer.alloc(height*(stride+1));
  for(let y=0;y<height;y++){
    const v=y/Math.max(1,height-1), row=y*(stride+1)+1;
    const index=Math.min(colors.length-2,Math.max(0,colors.findIndex(([f])=>f>v)-1));
    const [lo,a]=colors[v===1?colors.length-2:index]!,[hi,b]=colors[(v===1?colors.length-2:index)+1]!;
    const t=(v-lo)/(hi-lo),base=a.map((c,i)=>c+(b[i]!-c)*t);
    for(let x=0;x<width;x++){
      const i=y*stride+x*4,j=row+x*4,u=x/Math.max(1,width-1), alpha=decoded[i+3]!/255;
      const light=12*Math.exp(-((u-.70)**2/.18+(v-.62)**2/.09));
      const haze=(3.0*Math.sin(u*9.5+v*91)+2.1*Math.cos(u*13.2-v*44))*Math.exp(-((v-.63)**2/.047));
      for(let ch=0;ch<3;ch++){
        const sky=base[ch]!+light*(ch===0?1:ch===1?.78:.52)+haze;
        out[j+ch]=Math.max(0,Math.min(255,Math.round(decoded[i+ch]!*alpha+sky*(1-alpha))));
      }
      out[j+3]=255;
    }
  }
  const table=Uint32Array.from({length:256},(_,x)=>{for(let i=0;i<8;i++)x=(x&1)?0xedb88320^(x>>>1):x>>>1;return x>>>0;});
  function chunk(tag:string,data:Buffer) {
    const result=Buffer.alloc(data.length+12);result.writeUInt32BE(data.length);
    result.write(tag,4,"ascii");data.copy(result,8);
    let crc=0xffffffff;
    for(let i=4;i<8+data.length;i++)crc=table[(crc^result[i]!)&255]!^(crc>>>8);
    result.writeUInt32BE((crc^0xffffffff)>>>0,8+data.length);return result;
  }
  const header=Buffer.alloc(13);header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;
  return Buffer.concat([signature,chunk("IHDR",header),chunk("IDAT",deflateSync(out,{level:6})),chunk("IEND",Buffer.alloc(0))]);
}

