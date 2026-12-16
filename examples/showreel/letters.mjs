// Bespoke single-line lettering for the film. Normalized upper case paths,
// stroked with analytic round joins at final resolution. No font assets.
const paths={
  A:'0,10 3.8,0 7.6,10|1.4,6.7 6.2,6.7',B:'0,0 0,10 4.1,10 5.8,9.6 6.7,8.6 6.9,7.6 6.5,6 5.1,5 0,5|0,0 4,0 5.5,.4 6.3,1.5 6.3,3 5.6,4.3 4.4,5',
  C:'7,.9 5.9,.2 4,0 2,.6 .7,2 0,4 0,6 .7,8 2,9.4 4,10 5.9,9.8 7,9.1',
  D:'0,0 0,10 3.1,10 5.1,9.5 6.6,8 7.2,6.1 7.2,3.9 6.6,2 5.1,.5 3.1,0 0,0',
  E:'6.4,0 0,0 0,10 6.4,10|0,5 5.5,5',F:'6.4,0 0,0 0,10|0,5 5.4,5',
  G:'7,.9 5.7,.2 4,0 2,.6 .7,2 0,4 0,6 .7,8 2,9.4 4,10 5.9,9.8 7.3,9.1 7.3,5.6 4.4,5.6',
  H:'0,0 0,10|7,0 7,10|0,5 7,5',I:'0,0 0,10',J:'5.6,0 5.6,6.9 5.2,8.6 4,9.7 2.4,10 1,9.7 0,8.9',
  K:'0,0 0,10|6.7,0 0,6.2|2.7,3.7 7,10',L:'0,0 0,10 6,10',M:'0,10 0,0 4.4,7.5 8.8,0 8.8,10',
  N:'0,10 0,0 7.1,10 7.1,0',O:'4,0 2.1,.5 .7,2 0,4.1 0,5.9 .7,8 2.1,9.5 4,10 5.9,9.5 7.3,8 8,5.9 8,4.1 7.3,2 5.9,.5 4,0',
  P:'0,10 0,0 3.8,0 5.5,.5 6.5,1.5 6.8,2.8 6.5,4.1 5.5,5.2 3.8,5.6 0,5.6',
  S:'6.3,.8 4.8,.2 3.2,0 1.6,.3 .5,1.1 .1,2.2 .3,3.4 1.1,4.2 2.4,4.7 4.4,5.2 5.9,5.9 6.5,6.8 6.6,8 6,9.1 4.7,9.8 3,10 1.3,9.7 0,9',
  T:'0,0 7.2,0|3.6,0 3.6,10',U:'0,0 0,6.4 .4,8.2 1.6,9.5 3.5,10 5.4,9.5 6.6,8.2 7,6.4 7,0',
  V:'0,0 3.8,10 7.6,0',W:'0,0 2.9,10 5.8,1 8.7,10 11.6,0',X:'0,0 7,10|7,0 0,10',
  Y:'0,0 3.6,5.5 7.2,0|3.6,5.5 3.6,10',Z:'0,0 6.8,0 0,10 6.8,10',
  0:'3.4,0 1.6,.6 .5,2 0,4 0,6 .5,8 1.6,9.4 3.4,10 5.2,9.4 6.3,8 6.8,6 6.8,4 6.3,2 5.2,.6 3.4,0',
  1:'0,2.2 3,0 3,10|0,10 5.8,10',2:'0,1.6 1,.6 2.6,0 4.4,.1 5.7,.7 6.5,2 6.5,3.4 5.7,4.7 0,10 6.7,10',
  3:'0,.9 1.8,.1 3.4,0 5,.4 6,1.5 6.1,3 5.5,4.2 4.2,4.9 2.6,4.9 4.5,4.9 5.8,5.6 6.4,6.8 6.3,8.2 5.6,9.2 4.1,9.9 2.6,10 1.1,9.7 0,9',
  4:'5.1,10 5.1,0 0,6.9 6.8,6.9',5:'6.4,0 .8,0 .4,4.8 1.9,4.2 3.7,4.1 5.3,4.6 6.3,5.7 6.5,7 6.1,8.6 5,9.6 3.2,10 1.5,9.8 0,9',
  '/':'0,11 5,-1','+':'0,5 6.8,5|3.4,1.6 3.4,8.4','-':'0,5 5.4,5','.':'0,9.7 0,10',
  '°':'1.6,0 .5,.5 0,1.6 .5,2.7 1.6,3.2 2.7,2.7 3.2,1.6 2.7,.5 1.6,0'
}
paths.R=paths.P+'|3.2,5.6 7,10'
const glyphs = {}
for (const [c,p] of Object.entries(paths)) {
  const segments=[]
  let width=0
  for (const stroke of p.split('|')) {
    let prev
    for (const pair of stroke.split(' ')) {
      const [x,y]=pair.split(',').map(Number)
      width=Math.max(width,x)
      if (prev) segments.push([...prev,x,y])
      prev=[x,y]
    }
  }
  glyphs[c]={segments,width}
}
glyphs[' ']={segments:[],width:3.25}
const clamp = a => Math.min(1,Math.max(0,a))

export const paper = [244,248,246], teal = [102,231,212], amber = [255,173,101], blue = [167,218,216]
export function canvas({rgba,width,height}) {
  const ratio=width/768
  function ink(i,color,a) {
    if (a<=0) return
    for (let c=0;c<3;c++) rgba[i+c]=Math.round(rgba[i+c]*(1-a)+color[c]*a)
  }
  function line(x,y,v,w,color,weight=1,alpha=1) {
    x*=ratio; y*=ratio; v*=ratio; w*=ratio
    const dx=v-x,dy=w-y,dd=dx*dx+dy*dy,r=Math.max(.52,ratio*weight/2)
    for(let j=Math.max(0,Math.floor(Math.min(y,w)-r-1));j<Math.min(height,Math.max(y,w)+r+1);j++) {
      for(let i=Math.max(0,Math.floor(Math.min(x,v)-r-1));i<Math.min(width,Math.max(x,v)+r+1);i++) {
        const a=i+.5-x,b=j+.5-y
        const t=dd>0 ? clamp((a*dx+b*dy)/dd) : 0
        ink((j*width+i)*4,color,clamp(.5+r-Math.sqrt((a-dx*t)**2+(b-dy*t)**2))*alpha)
      }
    }
  }
  function type(s,x,y,h,color=paper,weight=1.2,track=3,alpha=1,align='left') {
    const letters=Array.from(s,c=>glyphs[c])
    const scale=h/10, length=(letters.reduce((a,g)=>a+g.width+track,0)-track)*scale
    if (align==='center') x-=length/2
    if (align==='right') x-=length
    if (x<0||x+length>768) throw Error('Title cropped: '+s)
    for (const g of letters) {
      for (const [a,b,c,d] of g.segments) line(x+scale*a,y+scale*b,x+scale*c,y+scale*d,color,scale*weight,alpha)
      x+=(g.width+track)*scale
    }
  }
  function triangle(points,color,alpha) {
    const p=points.map(([x,y])=>[x*ratio,y*ratio])
    const minX=Math.floor(Math.min(...p.map(a=>a[0]))),maxX=Math.ceil(Math.max(...p.map(a=>a[0])))
    const minY=Math.floor(Math.min(...p.map(a=>a[1]))),maxY=Math.ceil(Math.max(...p.map(a=>a[1])))
    for (let y=minY;y<=maxY;y++) for (let x=minX;x<=maxX;x++) {
      let count=0
      for(const u of [.25,.75]) for(const v of [.25,.75]) {
        let hit=false
        for(let i=0,j=p.length-1;i<p.length;j=i++) {
          const [a,b]=p[i],[c,d]=p[j]
          if ((b>y+v)!==(d>y+v)&&x+u<(c-a)*(y+v-b)/(d-b)+a) hit=!hit
        }
        if(hit) count++
      }
      ink((y*width+x)*4,color,alpha*count/4)
    }
  }
  // Match docs/media/veltris-studio.svg without embedding a font.
  function mark(x,y,size,alpha=1) {
    function face(color,...points) {
      triangle(points.map(([a,b])=>[x+size*a/133,y+size*(b-8)/133]),color,alpha)
    }
    face(teal,[0,8],[35,8],[84,98],[49,98])
    face([32,151,142],[49,98],[66.5,66],[84,98])
    face([162,248,235],[79,43],[98,8],[133,8],[96,76])
    face([50,182,171],[79,43],[96,76],[84,98],[66.5,66])
    face(amber,[45,8],[88,8],[66.5,47])
  }
  return {line,type,mark}
}
