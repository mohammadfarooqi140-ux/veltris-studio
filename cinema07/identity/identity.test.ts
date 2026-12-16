import {expect,test} from 'bun:test'
import {png} from '../../app/render'
import {bindSailor,face,forward} from '../../rig05'
import {makeSailor} from '../../character05'
import {makeActor07,identityKey07} from './index'
import {guideFromReference07,type Guide07} from './guide'
import {cross,dot,sub} from '../../character05/surfaces'
import type {Vector as V} from '../../app/contracts'

test('Remy preserves native grip and sole, not the old face',()=>{
  const p=makeSailor({id:'remy',identity:.18,facialHair:'none'}),q=makeActor07()
  expect(q.anchors).toEqual(p.anchors)
  for(const x of p.parts.filter(x=>x.region==='hand'||x.region==='boot'||x.side&&['arm','thumb','index','middle','ring','pinky'].includes(x.region)))
    expect(q.parts.find(y=>y.id===x.id)?.positions).toEqual(x.positions)
  expect(q.parts.find(x=>x.id.endsWith('.face'))!.positions.length)
   .toBeGreaterThan(p.parts.find(x=>x.id.endsWith('.face'))!.positions.length)
  expect(q.parts.some(x=>x.id.endsWith('.chin'))).toEqual(false)
})
test('Reusable bind variants: adult anatomy, complete faces, non-degenerate triangles and weights',()=>{
  for(const options of [{},{hair:'crop',height:1.62,cheekDepth:-.4,build:-.45,identity:-.44},
    {hair:'sweep',facialHair:'moustache',height:1.88,identity:.48,jawWidth:.8,tipProjection:.5}] as const){
    const src=makeActor07(options),a=bindSailor(src)
    expect(a.rig.skins.length).toBeLessThanOrEqual(64)
    expect(a.rig.bones.length).toBe(69)
    for(const p of src.parts){
      const v=(i:number)=>p.positions.slice(i*3,i*3+3) as V
      let min=Infinity,volume=0
      for(const [i,j,k] of p.faces){
        const vec=cross(sub(v(j),v(i)),sub(v(k),v(i)))
        min=Math.min(min,Math.hypot(...vec));volume+=dot(vec,v(i))
      }
      expect(min).toBeGreaterThan(1e-12);expect(volume).toBeGreaterThan(0)
      expect(p.positions.every(Number.isFinite)).toBeTrue()
      expect(p.uvs.length).toBe(p.positions.length*2/3)
    }
    for(const s of a.rig.skins){
      let error=0
      for(let i=0;i<s.weights.length;i+=4)error=Math.max(error,Math.abs(1-s.weights.slice(i,i+4).reduce((x,y)=>x+y,0)))
      expect(error).toBeLessThan(1e-6)
    }
    for(const f of [{blink:1},{brow:.85,open:.55,smile:-.6},{smile:.9,gaze:[.22,1.5,1.5] as V}]){
      const pose=forward(a,face(a,f))
      expect(pose.head).toEqual(forward(a).head)
      expect(pose.lowerLip[1]).toBeLessThanOrEqual(pose.upperLip[1])
    }
  }
})
test('Wardrobe, placement and actor id do not drift the face lock',()=>{
  const before=makeActor07(),after=makeActor07({wardrobe:'winter'})
  const head=(a:typeof before)=>a.parts.filter(p=>['head','eye','brow','lid'].includes(p.region))
  expect(head(before)).toEqual(head(after))
  expect(identityKey07({})).toBe(identityKey07({wardrobe:'racing',id:'cast2',origin:[.2,.1,.6]}))
  expect(identityKey07({})).not.toBe(identityKey07({jawWidth:.72}))
  expect(()=>makeActor07({skin:[1,2,3]})).toThrow()
  expect(()=>makeActor07({tipProjection:1.1})).toThrow()
})
// Original diagrammatic adult head, made here; not a person's photograph.
function avatar(side=false){
  const p=new Uint8Array(96*96*4)
  for(let y=0;y<96;y++)for(let x=0;x<96;x++){
    const face=((x-48)/33)**2+((y-46)/43)**2<1
    const tip=side&&x>=64&&x<89-Math.abs(y-52)&&y>34&&y<56
    const eye=y>35&&y<42&&(side?Math.abs(x-68)<4:Math.abs(Math.abs(x-48)-13)<4)
    const c=eye?[35,31,28]:face&&y<21?[57,35,26]:face||tip?[194,145,95]:[80,90,102]
    p.set([...c,255],4*(x+y*96))
  }
  return png(96,96,p)
}
function sample():Guide07{return {rights:'original-fixture',front:{image:avatar(),eyes:[[.36,.4],[.64,.4]],jaw:[[.26,.74],[.74,.74]],hair:[.5,.16],cheek:[.6,.54]},
  side:{image:avatar(true),view:'profile',nose:[.92,.542],upperLip:[.8,.62],eye:[.71,.4],chin:[.62,.85]}}}
test('Rights, checks and artist-controlled local guide',()=>{
  const a=sample()
  expect(()=>guideFromReference07({...a,rights:'unknown'} as any)).toThrow(/rights/)
  expect(()=>guideFromReference07({...a,front:{...a.front,image:new Uint8Array(64)}})).toThrow()
  const b=guideFromReference07(a),single=guideFromReference07({...a,side:undefined})
  expect(single.sliders.tipProjection).toBeUndefined()
  expect(b.sliders.tipProjection).toBeGreaterThan(.5)
  expect(b.sliders.skin![0]).toBeCloseTo(.54,1)
  expect(b.sliders.hairColor![0]).toBeLessThan(.05)
  expect(b.persistence).toBe('private-memory-only')
  expect(JSON.stringify(b)).not.toContain('image')
  expect(identityKey07(b.sliders)).not.toBe(identityKey07())
  expect(makeActor07({...b.sliders,jawWidth:-.15}).id).toBe('remy')
},30000)