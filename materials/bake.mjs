// Deterministic, seamless, derivative-friendly CPU baking. All tile functions are
// periodic on [0,1)². Derive normals *after* evaluation, wrapping edge texels.
const tau=Math.PI*2, sat=x=>Math.min(1,Math.max(0,x)), fract=x=>x-Math.floor(x);
const wave=t=>Math.sin(t*tau), smooth=x=>x*x*(3-2*x);
function hash(i,j,seed) {
  let h=Math.imul(i,0x1f1f1f1f)^Math.imul(j,0x72bc5a93)^seed;
  h=Math.imul(h^(h>>>15),0x735a2d97);
  h=Math.imul(h^(h>>>13),0x97e25397);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function noise(u,v,n,m,seed) {
  const a=fract(u)*n,b=fract(v)*m,i=a|0,j=b|0,dx=smooth(a-i),dy=smooth(b-j);
  const p=(i+1)%n,q=(j+1)%m;
  return (1-dy)*((1-dx)*hash(i,j,seed)+dx*hash(p,j,seed))+
    dy*((1-dx)*hash(i,q,seed)+dx*hash(p,q,seed));
}
const keys=['wood','limestone','aged_plaster','metal','terracotta','fabric','glass','water'];
const byte=x=>Math.round(sat(x)*255);
export function bakeMaterial(preset,size=128,seed=913) {
  const kind=keys.indexOf(preset);
  if (kind<0) return null;
  if (!Number.isInteger(size) || size<8 || size>2048 || (size&(size-1))) throw RangeError('Power-of-two bake size: 8..2048');
  if (!Number.isSafeInteger(seed)) throw RangeError('Invalid material seed');
  const n=size*size, map=()=>new Uint8Array(n*4);
  const base_color=map(),normal=map(),orm=map(),height=map();
  const field=new Float32Array(n);
  for (let y=0;y<size;y++) for (let x=0;x<size;x++) {
    const u=(x+.5)/size, v=(y+.5)/size;
    const slow=noise(u,v,5,5,seed),mid=noise(u,v,16,16,seed+1),grain=noise(u,v,57,57,seed+2);
    let tone,relief,smoothness,metal=1,warm=0;
    switch (kind) {
      case 0: { // Sawn wood, grain deflected by a knot
        const k=Math.exp(-((u-.39)**2*44+(v-.62)**2*142));
        const bent=v+.031*(slow-.5)+.057*k+.005*wave(2*u+v);
        const ring=Math.pow(.5+.5*wave(bent*15+.36*mid+1.35*k),3);
        const recess=noise(u,bent,6,75,seed+14);
        tone=.97-.12*ring-.23*k-.12*recess+.045*(grain-.5);
        relief=.64-.12*ring-.19*recess-.22*k;
        smoothness=.14*ring+.12*mid; warm=.06*(1-tone); break;
      }
      case 1: { // Fossil pores, limestone bedding
        const vein=Math.pow(Math.abs(wave(2*v+.48*slow+.08*mid)),12);
        const pit=sat((grain-.72)*5);
        tone=.905+.09*slow+.045*(mid-.5)-.16*pit-.04*vein;
        relief=.45+slow*.16+mid*.12+grain*.08-.31*pit-.08*vein;
        smoothness=.04+.12*mid; break;
      }
      case 2: { // Plaster eroded past the top coat
        const chip=smooth(sat((.37-.52*slow-.35*mid-.13*grain)*12));
        tone=.96+.04*grain-.16*chip-.05*slow;
        relief=.59+grain*.09+mid*.06-.41*chip;
        smoothness=.11-.06*chip; warm=.1*chip; break;
      }
      case 3: { // Brushed, oxidized iron
        const brush=noise(u,v,5,Math.min(size,120),seed+7);
        const rust=sat((.29-.68*slow-.32*mid)*8);
        tone=.76+.22*brush-.26*rust;
        metal=1-.9*rust; relief=.58+.08*brush-.11*rust;
        smoothness=.35*brush*(1-rust); warm=.41*rust; break;
      }
      case 4: { // Fired clay and grit
        const fleck=sat((grain-.77)*6);
        tone=.78+.18*slow+.07*mid-.1*fleck;
        relief=.43+.18*mid+.08*grain+.08*fleck;
        smoothness=.2*slow; warm=.06*(1-mid); break;
      }
      case 5: { // Tangled warp and weft
        const threads=Math.min(24,size>>2);
        const warp=wave(threads*u),weft=wave(threads*v);
        const alt=wave(threads*.5*u)*wave(threads*.5*v);
        const cloth=.5+.25*(warp+weft)+.23*alt;
        tone=.88+.11*cloth+.045*(grain-.5); relief=.36+.32*cloth;
        smoothness=.12*cloth; break;
      }
      case 6: { // Wavy antique glass
        const ripple=wave(4*u+v+.32*slow);
        tone=.972+.025*slow+.012*ripple;
        relief=.45+.08*ripple+.08*slow; smoothness=.18+.28*mid; break;
      }
      case 7: { // Directional wave trains and cross swell
        const swell=wave(2*u+5*v+.9*slow), chop=wave(9*v-u+.27*mid);
        const detail=wave(17*v+5*u+.11*mid+.36*slow);
        relief=.5+.22*swell+.155*chop+.081*detail;
        tone=.82+.16*relief+.065*detail;
        smoothness=.3+.22*detail; break;
      }
    }
    const idx=y*size+x, i=idx*4; field[idx]=relief;
    base_color[i]=byte(tone+warm*.3); base_color[i+1]=byte(tone-warm*.5); base_color[i+2]=byte(tone-warm);
    orm[i]=byte(1-Math.max(0,.41-relief)*.6); orm[i+1]=byte(1-smoothness); orm[i+2]=byte(metal);
    height[i]=height[i+1]=height[i+2]=byte(relief);
    base_color[i+3]=normal[i+3]=orm[i+3]=height[i+3]=255;
  }
  const mask=size-1, strength=size*(kind===7?.021:.013);
  for (let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const i=(y*size+x)*4;
    const dx=(field[y*size+((x-1)&mask)]-field[y*size+((x+1)&mask)])*strength;
    const dy=(field[((y-1)&mask)*size+x]-field[((y+1)&mask)*size+x])*strength;
    const half=.5/Math.sqrt(1+dx*dx+dy*dy);
    normal[i]=byte(.5+dx*half); normal[i+1]=byte(.5+dy*half); normal[i+2]=byte(.5+half);
  }
  return {base_color,normal,orm,height};
}
