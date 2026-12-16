// Native frame clock. Holds are disclosed editorial plates, not interpolated
// substitutes for camera or hinge samples. The graphics-free cut keeps them.
import { canvas, amber, paper, teal, blue } from './letters.mjs'
const bounded = t=>Math.max(0,Math.min(1,t))
const smooth = t=>{const v=bounded(t);return v*v*(3-2*v)}
const glide = t=>t*.28+.72*smooth(t)

export function plan(compact=false) {
  const spans = compact ? [60,90,45,45,45,90,75] : [75,105,45,60,45,120,90]
  const jobs=[], slots=[]
  let frame=0
  for(let s=0;s<spans.length;s++) {
    const count=spans[s], name=s<2?'camera':s<5?'lamp':'coast'
    for(let i=0;i<count;i++,frame++) {
      const progress=i/(count-1)
      const u=[0,glide(progress),0,smooth(progress),1,glide(progress),1][s]
      const key=name+'-'+u
      if (!jobs.length || key!==jobs.at(-1).key) jobs.push({name,u,key})
      slots.push({frame,s,count,i,progress,plate:jobs.length-1})
    }
  }
  return {jobs,slots,spans,fps:30}
}

function grade(plate,panel,vignette,pan,black) {
  const {rgba:p,width,height}=plate
  const rgba=new Uint8Array(p.length)
  const shift=pan*width
  for (let y=0,k=0;y<height;y++){
    const v=y/height
    const lo=smooth((v-.67)*3)*.64
    for(let x=0;x<width;x++,k+=4){
      const u=x/width, r=Math.max(0,x-shift), a=Math.floor(r)
      const j=(y*width+a)*4, blend=r-a
      const darkness=1-(1-vignette*lo)*(1-panel*(1-smooth((u-.23)*2.25)))
      const f=(1-darkness)*(1-black), g=1-f
      for(let c=0;c<3;c++) {
        const a=p[j+c], b=blend>0&&r<width-1?p[j+c+4]:a
        rgba[k+c]=Math.round((a+blend*(b-a))*f+(c===0?11:c===1?28:36)*g)
      }
      rgba[k+3]=255
    }
  }
  return {rgba,width,height}
}

export function cut(plate,slot) {
  const {s,count,i,progress:t}=slot
  const title=s===0, last=s===6, lamp=s>=2&&s<=4
  const open=title?1-smooth((i-count+18)/17):0
  const end=last?smooth(i/25):0
  const edit=lamp?(s===2?smooth(i/15):s===4?1-smooth((i-count+13)/12):1):0
  const fade=title?1-smooth((i+1)/16):0
  const shot=grade(plate,open*.99+edit*.98, s===5?1:0,
    open*(.238-.066*t)+edit*.182,Math.max(fade,end*.96))
  const {line,type,mark}=canvas(shot)
  if (title) {
    const show=open*smooth((i+1)/9), x=42+(1-smooth(i/23))*-18
    mark(x,71,51,show)
    type('VELTRIS STUDIO',x,132,16,teal,1.36,3.6,show)
    const r=smooth((i-3)/16)*open
    type('BUILD A',x,205,32,paper,1.45,2.6,r)
    type('VINTAGE',x,251,32,paper,1.45,2.6,r)
    type('CAMERA',x,297,32,paper,1.45,2.6,r)
    line(x,178,x+210*r,178,amber,1.6,r)
    type('AGENT BRIEF',x,372,12,amber,1.17,4.8,r)
  } else if (s===1) {
    // Unobstructed move: only a corner signature, outside the actual body.
    const a=smooth(i/10)*smooth((count-i)/13)
    mark(25,25,38,a)
    type('01',33,67,12,amber,1.45,3.6,a)
    type('DRIFT',701,32,10,blue,1.18,2.6,a)
    type('35',725,51,10,paper,1.23,2.7,a)
  } else if (lamp) {
    const amount=s===2 ? 0 : s===4 ? 1 : smooth(t)
    type('02    TIDEKEEPER',38,68,12,teal,1.24,3.1,edit)
    type('ROTATE THE',38,144,22,paper,1.34,2.5,edit)
    type('ELBOW',38,178,22,paper,1.34,2.5,edit)
    type('35°',38,222,41,amber,1.36,2.7,edit)
    line(38,311,231,311,blue,1,edit*.5)
    line(38,311,38+193*amount,311,amber,2.6,edit)
    line(38+193*amount,304,38+193*amount,318,amber,2.3,edit)
    const status=s===4?'BASE UNCHANGED':s===3?'ELBOW IN MOTION':'ORIGINAL POSE'
    type(status,38,344,11.5,blue,1.32,3.5,edit)
  } else if (s===5) {
    const a=smooth((i+1)/13)*smooth((count-i)/15)
    const y=336+(1-smooth(i/24))*13
    type('03   CALA',39,y,21,paper,1.4,2.4,a)
    type('COASTAL OBSERVATORY',39,y+39,11.5,paper,1.17,3.8,a)
  } else {
    const ease=smooth((i-4)/20)
    const y=170+(1-ease)*26
    mark(349,y-81,70,ease)
    type('VELTRIS',367,y,31,paper,1.72,2.75,ease,'right')
    type('STUDIO',392,y,31,blue,.88,2.9,ease)
    const show=smooth((i-10)/18)
    line(310,245,310+148*show,245,teal,1.5,show)
    type('TIDEKEEPER   /   GLB EXPORTED',384,278,12,amber,1.2,3,show,'center')
    type('V0.1.0   /   ALPHA 1',384,355,10,blue,1,4.3,show,'center')
  }
  return shot
}
