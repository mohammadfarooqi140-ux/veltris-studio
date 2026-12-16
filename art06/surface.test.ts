import {test,expect} from 'bun:test'
import {auditUV,tileCharts} from './surface'
import {crown} from './oriole'
import {lucerna} from './lucerna'
import {turn,seamAudit} from '../geometry04'

test('box charts split the seam, keep exactly the same points, and handle a collapsed chart',()=>{
  const p={positions:[0,0,0,.1,0,0,0,.1,0,0,0,.1],indices:[0,1,2,1,0,3],normals:[],uvs:[]}
  expect(auditUV(p).missing).toEqual(true)
  expect(auditUV({...p,uvs:Array(8).fill(0)}).collapsed).toBe(2)
  const q=tileCharts(p)
  expect(auditUV(q)).toEqual({missing:false,collapsed:0})
  expect(q.positions.length).toBe(18)
  const corners=(a:typeof q)=>a.indices.flatMap(i=>a.positions.slice(3*i,3*i+3))
  expect(corners(q)).toEqual(corners(p))
  expect(()=>tileCharts(p,0)).toThrow()
})
test('an editable crown has a curved high-contrast shoulder and watertight body',()=>{
  const m=turn(crown())
  expect(auditUV(m)).toEqual({missing:false,collapsed:0})
  expect(seamAudit(m)).toMatchObject({boundary:0,duplicate:0,reversed:0,collapsed:0,nonmanifold:0,euler:2})
  expect(Math.max(...m.positions.filter((_,i)=>i%3===2))).toBeGreaterThan(.005)
  expect(()=>crown(40,19)).toThrow()
})
test('every product part has an editable parametric master and noncollapsed UVs',()=>{
  const parts=lucerna().filter(c=>c.op==='create_mesh')
  expect(parts.length).toBeGreaterThan(65)
  expect(new Set(parts.map(p=>p.args.id)).size).toBe(parts.length)
  for(const p of parts){
    const m=p.args as unknown as Parameters<typeof auditUV>[0]
    expect(auditUV(m)).toEqual({missing:false,collapsed:0})
    const recipe=(p.args.metadata as {geometry04:Parameters<typeof turn>[0]}).geometry04
    const rebuilt=turn(recipe)
    expect(rebuilt.indices).toEqual(m.indices)
    expect(rebuilt.positions).toEqual(m.positions)
  }
},60000)
