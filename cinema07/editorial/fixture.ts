import type {Shot} from './index'
/** Analytic chronometer, no production materials. Position is absolute so every seek reconstructs the exact state. */
export function fixture(frame:number,fps:number,width:number,height:number,shot:Shot):Uint8Array{
  const rgba=new Uint8Array(width*height*4), t=frame/fps, x0=.66+shot.offset[0], y0=.48-shot.offset[1], r=Math.min(width,height)
  const th=t*Math.PI/10, dx=Math.sin(th),dy=-Math.cos(th)
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const i=4*(y*width+x),u=(x+.5)/width,v=(y+.5)/height, a=(u-.27)*width/r,b=(v-.5)*height/r,
      d=Math.hypot(a,b), h=Math.hypot((u-x0)*width/r,(v-y0)*height/r), bright=.77+.18*Math.sin(4*t)
    let R=13+29*v,G=33+35*v,B=60+38*v
    if(v>.71){const wave=Math.sin(80*v+8*u+3*t);R=20;G=70+8*wave;B=82+9*wave}
    if(d<.302){R=12;G=27;B=43}
    if(Math.abs(d-.30)<.013 || (d<.296 && d>.26 && Math.cos(12*Math.atan2(a,b))>.82)){R=173;G=200;B=212}
    if(Math.abs(a*dy-b*dx)<.013 && a*dx+b*dy>-.02 && d<.235){R=251;G=183;B=92}
    if(h<.26){const e=Math.pow(1-h/.26,2); R+=130*e;G+=60*e}
    if(Math.abs(u-x0)*width/r<.045 && v>y0+.08 && v<.81){R=25;G=21;B=18}
    if(h<.094){R=255;G=230*bright;B=135*bright}
    if(shot.id==='crossing' && u>.61 && u<.71 && v>.25 && v<.91){R=29;G=18;B=26}
    if(v>.935 && u<frame/(124*fps)){R=219;G=158;B=98}
    rgba[i]=Math.min(255,R);rgba[i+1]=G;rgba[i+2]=B;rgba[i+3]=255
  }
  return rgba
}
