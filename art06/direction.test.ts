import {expect,test} from 'bun:test'
import {Vector3} from 'three'
import {turn,type Turning} from '../geometry04'
import {atResolution,softExterior} from './direction'

test('an exterior key preserves nominal power through focal area and scale changes',()=>{
  for(const radius of [.03,10,1000])for(const width of [5,16]){
    const anchor={center:[2,3,1] as [number,number,number],radius}
    const options=softExterior(anchor,{width}), key=options.lights![0]
    const r2=new Vector3(...key.center).sub(new Vector3(...anchor.center)).lengthSq()
    const a=4*new Vector3(...key.u).cross(new Vector3(...key.v)).length()
    expect(a*key.color[0]/r2).toBeCloseTo(2.75,8)
    expect(options.floor).toBe(false)
    expect(options.lights).toHaveLength(3)
  }
  expect(()=>softExterior({center:[0,0,0],radius:.5},{width:0})).toThrow()
})
test('render-time chord budget tightens without reducing master resolution',()=>{
  for(const scale of [1,.01]){
    const recipe:Turning={shape:'turn',sides:12,profile:[[scale,0],[scale,scale*2]]}
    const low=turn(atResolution(recipe,32)),high=turn(atResolution(recipe,1200))
    expect(high.indices.length).toBeGreaterThan(low.indices.length)
    expect(recipe.chordError).toBeUndefined()
    const n=high.indices.length/12
    expect(600*(1-Math.cos(Math.PI/n))).toBeLessThanOrEqual(.35)
    expect(atResolution({...recipe,chordError:1e-7},32).chordError).toBe(1e-7)
  }
})
