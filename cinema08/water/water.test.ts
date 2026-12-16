import {test,expect} from 'bun:test'
import {flood,spray,westPier,demoVessel,seaState,bake,WaterCache,type Field} from './index'
import type {FXContext} from '../execution/contract'
const ctx=(frame:number):FXContext=>({frame,fps:30,width:240,height:135,seconds:frame/30,wind:[.7,0,3.1],seed:733,event:4.3,
 quality:'preview',variant:'after',revision:1,camera:'field'})
const marine=(f:number):Field=>({...flood(ctx(f)),shore:undefined,vessel:demoVessel})
test('crest arrives at actual timber, not at actor; spray and film recede',()=>{
 const p=seaState(flood(ctx(129)))
 expect(p.sample(-2,.6).y).toBeCloseTo(westPier.crest,4)
 expect(p.sample(-2,.6).foam).toBeGreaterThan(.56)
 for(const f of [0,104,113,124,129,136,149,183,239]){
   const state=seaState(flood(ctx(f)))
   expect(state.sample(0,0).opacity).toBe(0)
   expect(spray(ctx(f)).every(v=>v.position[0]<-.57)).toBe(true)
 }
 expect(seaState(flood(ctx(111))).sample(-2,-1.71).y).toBeGreaterThan(.29)
 expect(seaState(flood(ctx(152))).sample(-2,.6).wet).toBeGreaterThan(.5)
 expect(seaState(flood(ctx(238))).sample(-2,.6).opacity).toBe(0)
 expect(spray(ctx(136)).length).toBeGreaterThan(4)
 expect(spray(ctx(239))).toHaveLength(0)
})
test('moving waterline, bow displacement, expanding wake and buoyancy',()=>{
 const a=seaState(marine(35)),b=seaState(marine(95))
 const shoulder=a.ox+a.beam(12)+.2
 expect(a.sample(shoulder,a.oz+12).y-a.swell(shoulder,a.oz+12)).toBeGreaterThan(.11)
 expect(b.oz-a.oz).toBeCloseTo(3.3,5)
 expect(a.buoyancy().rotation).not.toEqual(b.buoyancy().rotation)
 for(const run of [4,11,19]){
   const x=a.ox+.21*demoVessel.beam+.29*run,z=a.oz-15-run
   expect(a.sample(x,z).foam).toBeGreaterThan(a.sample(x+4,z).foam)
 }
 expect(seaState({...marine(35),vessel:{...demoVessel,speed:0}}).sample(0,13).foam).toBe(0)
})
test('premium cache preserves immutable data, handles absolute seeks, invalidates edits',()=>{
 const c=new WaterCache(2),a={...flood(ctx(129)),premium:true},k=c.get(a)
 expect(k.reused).toBe(false)
 const {tile}=k,saved=tile.data[3];tile.data[3]=29
 c.get({...a,time:4.4});const v=c.get(a)
 expect(v.reused).toBe(true);expect(v.tile.data[3]).toBe(saved)
 expect(v.tile.data.every(Number.isFinite)).toBe(true)
 expect(v.tile.data.length).toBeGreaterThan(bake({...a,premium:false}).data.length)
 expect(c.get({...a,wind:[2,0,4]}).reused).toBe(false)
 expect(c.get({...a,seed:901}).reused).toBe(false)
 expect(c.get(a).reused).toBe(false)
 expect(()=>seaState({...a,time:NaN})).toThrow()
 expect(()=>seaState({...a,shore:{...westPier,width:0}})).toThrow()
})

import {validate as validatePortableCompanion} from './portable'
import {test as archiveTest, expect as archiveExpect} from 'bun:test'
archiveTest('portable maritime companion reproduces all control probes from shipped source',()=>{
 const proof=validatePortableCompanion()
 archiveExpect([proof.probes,proof.charts,proof.lines]).toEqual([6,7,6])
})
