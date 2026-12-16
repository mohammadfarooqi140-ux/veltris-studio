import {test,expect} from 'bun:test'
import {measureWaterline} from './profile'
const panel={id:'panel',positions:[-1,-1,-2,-1,1,-2,-3,1,2,-3,-1,2],indices:[0,1,2,0,2,3]}
test('explicit selection yields longitudinal half breadth, ignoring nonselected meshes',()=>{
 const unrelated={...panel,id:'unrelated',positions:panel.positions.map((v,i)=>i%3===0?9:v)}
 const input=[panel,unrelated]
 expect(measureWaterline(input,['panel'],4,5)).toEqual({samples:[1,1.5,2,2.5,3],used:5,stations:5})
 expect(measureWaterline(input,['panel','unrelated'],4,3).samples).toEqual([9,9,9])
 expect(measureWaterline(input,['panel'],8,5).samples).toEqual([0,1,2,3,0])
})
test('waterline rejects missing, duplicate, malformed or above-water input',()=>{
 for(const item of [{...panel,id:'absent'},{...panel,indices:[0,1,99]},
   {...panel,positions:panel.positions.map(Math.abs)},{...panel,positions:[NaN,0,0]}]){
  expect(()=>measureWaterline([item],['panel'],4)).toThrow()
 }
 expect(()=>measureWaterline([panel,panel],['panel'],4)).toThrow()
 expect(()=>measureWaterline([panel],[],4)).toThrow()
 expect(()=>measureWaterline([panel],['panel'],4,1)).toThrow()
})
