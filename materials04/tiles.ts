import {bounded as sat} from '../craft/common';
import {toLinear,type Bake} from '../materials/index.mjs';
import type {Config} from './config';
const pi2=Math.PI*2;
const mix=(a:number,b:number,w:number)=>a+w*(b-a);
const smooth=(x:number)=>x*x*(3-2*x);
const remap=(a:number,b:number,x:number)=>smooth(sat((x-a)/(b-a)));
const byte=(x:number)=>Math.round(255*sat(x));
const mod=(x:number,n:number)=>(x%n+n)%n;
function hash(i:number,j:number,s:number){
  let x=Math.imul(i,0x9e3779b1)^Math.imul(j,0x85ebca77)^s;
  x=Math.imul(x^(x>>>15),0x2c1b3c6d); x=Math.imul(x^(x>>>12),0x297a2d39);
  return ((x^(x>>>15))>>>0)/4294967296;
}
function noise(u:number,v:number,nx:number,ny:number,s:number){
  const x=u*nx,y=v*ny,i=Math.floor(x),j=Math.floor(y),a=smooth(x-i),b=smooth(y-j);
  const ix=mod(i,nx),iy=mod(j,ny),jx=(ix+1)%nx,jy=(iy+1)%ny;
  return mix(mix(hash(ix,iy,s),hash(jx,iy,s),a),mix(hash(ix,jy,s),hash(jx,jy,s),a),b);
}
/** Rounded, uneven grains separated by Voronoi creases. Distance to nearest
 * and runner-up are computed in unwrapped space with wrapped cell indices. */
function pebble(u:number,v:number,s:number){
  const x=u*13,y=v*15,xi=Math.floor(x),yi=Math.floor(y);
  let a=Infinity,b=a;
  for(let i=xi-1;i<=xi+1;i++)for(let j=yi-1;j<=yi+1;j++){
    const ix=mod(i,13),iy=mod(j,15),dx=x-i-.20-.60*hash(ix,iy,s),dy=y-j-.20-.60*hash(ix,iy,s+8);
    const d=dx*dx+dy*dy;
    if(d<a){b=a;a=d}else if(d<b)b=d;
  }
  return remap(.005,.25,Math.sqrt(b)-Math.sqrt(a))-.34*a;
}
const srgb=(x:number)=>byte(x<.0031308?12.92*x:1.055*x**(1/2.4)-.055);
export type Tiles=Bake&{mask:Uint8Array};
/** Absolute maps, half-texel center samples, bottom row first. ORM=occlusion,
 * roughness,metallic; mask=dust,wear,patina,scratches; masks are independent. */
export function generate(c:Config):Tiles{
  const {size:n,kind,seed:s}=c;
  const rgb=toLinear(c.color),grime=toLinear('#ad9570'),oxide=toLinear('#38857c');
  const colorA=toLinear(kind==='enamel'?'#cab998':kind==='wood'?'#c39761':'#d0b990');
  const field=new Float32Array(n*n),tile=()=>new Uint8Array(4*n*n);
  const base_color=tile(),normal=tile(),orm=tile(),height=tile(),mask=tile();
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const i=y*n+x,j=4*i,u=(x+.5)/n,v=(y+.5)/n;
    const a=noise(u,v,5,5,s),b=noise(u,v,16,16,s+4),p=noise(u,v,41,41,s+5);
    const micro=hash(x,y,s+211)-.5,brush=noise(u,v,4,64,s+43)-.5;
    let h=.5,r=c.roughness,m=c.metallic,gain=1;
    if(kind==='leather'){
      const cell=pebble(u+.02*(a-.5),v+.013*(b-.5),s);
      gain=.63+.44*cell+.15*(p-.5)+.048*micro;
      h+=.40*(cell-.66)+.078*(p-.5)+.033*micro;
      r+=.16*(.67-cell)+.05*micro;
    }else if(kind==='linen'){
      const warp=Math.cos(pi2*16*u),weft=Math.cos(pi2*16*v);
      const ax=Math.cos(pi2*8*u)*Math.cos(pi2*8*v),strand=mix(weft,warp,.5+.5*ax);
      gain=.88+.20*strand+.10*(a-.5)+.16*micro;
      h+=.24*strand+.072*micro+.045*(b-.5);r+=.038*micro;
    }else if(kind==='wood'){
      const k=v+.097*a+.013*b+.006*p;
      const ring=.5+.5*Math.cos(pi2*9*k);
      const fibers=noise(u,k,3,53,s+41);
      gain=.63+.48*ring+.34*fibers+.09*micro;h+=.06*ring+.19*(fibers-.5);r+=.14*(.5-fibers);
    }else if(kind==='stone'){
      const vein=remap(.82,.99,Math.cos(pi2*(u+2*v+1.1*a+.46*b+.12*p)));
      const hole=remap(.72,.89,p)*(.5+micro);
      h+=.29*(b-.5)+.15*(p-.5)-.18*hole-.056*vein;
      gain=.71+.24*(b-.5)+.36*a-.22*vein-.41*hole+.095*micro;r+=.084*(p-.5);
    }else if(kind==='rubber'){
      gain=.86+.20*b+.084*micro;h+=.092*micro+.083*(p-.5);r+=.10*micro;
    }else if(kind==='glass'||kind==='lens'){
      h+=.009*(a-.5);r+=.002*(p-.5);
    }else if(kind==='enamel'){
      h+=.15*(p-.5)+.02*micro;gain+=.032*(a-.5)+.02*micro;r+=.033*(p-.5);
    }else{
      h+=.087*brush+.015*micro;gain+=.095*brush+.026*micro;r+=.11*brush+.026*micro;
    }
    const rust=c.patina*remap(.48,.78,.64*a+.23*b+.13*p);
    const dust=c.dust*remap(.42,.91,.43*b+.38*(micro+.5)+.19*a+Math.max(0,.5-h));
    const edge=1-remap(0,.056,Math.min(u,v,1-u,1-v));
    const wear=c.wear*edge*(.16+.84*b);
    const groove=c.scratches*remap(.7,.91,noise(u,v+u,3,61,s+102))*remap(.22,.66,b);
    m=mix(m,kind==='enamel'?1:m,wear)*(1-rust)*(1-dust);
    r+=.43*rust+.25*dust-.22*wear-.26*groove;h+=.19*rust+.08*dust-.18*groove-.1*wear;
    for(let ch=0;ch<3;ch++){
      let v=rgb[ch]*gain;
      v=mix(v,oxide[ch],rust);
      v=mix(v,colorA[ch],wear);
      v=mix(v,grime[ch],dust);
      base_color[j+ch]=srgb(v+groove*.22);
    }
    mask[j]=byte(dust);mask[j+1]=byte(wear);mask[j+2]=byte(rust);mask[j+3]=byte(groove);
    field[i]=sat(.5+(h-.5)*c.relief);
    height[j]=height[j+1]=height[j+2]=byte(field[i]);
    orm[j+1]=byte(Math.max(.025,r));orm[j+2]=byte(m);
    base_color[j+3]=orm[j+3]=normal[j+3]=height[j+3]=255;
  }
  const at=(x:number,y:number)=>field[(x+n)%n+n*((y+n)%n)];
  for(let y=0;y<n;y++)for(let x=0;x<n;x++){
    const j=4*(y*n+x),l=at(x-1,y),r=at(x+1,y),d=at(x,y-1),u=at(x,y+1);
    // Native V is up, the exported UV frame flips V. Finite differences use
    // tile-size scaling to keep the apparent slope stable at different sizes.
    const dx=(l-r)*.008*n,dy=(u-d)*.008*n,q=1/Math.hypot(dx,dy,1);
    normal[j]=byte(.5+.5*q*dx);normal[j+1]=byte(.5+.5*q*dy);normal[j+2]=byte(.5+.5*q);
    const bowl=.125*(l+r+u+d+at(x+3,y)+at(x-3,y)+at(x,y-3)+at(x,y+3))-at(x,y);
    orm[j]=byte(1-1.65*Math.max(0,bowl));
  }
  return {base_color,normal,orm,height,mask};
}