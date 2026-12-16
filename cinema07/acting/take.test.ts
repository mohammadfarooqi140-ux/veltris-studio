import {describe,expect,test} from 'bun:test'
import {actingPlan,defaultBlocking,lampAt,performanceAt,solveActing,beats07} from './index'
import {sampleActing,auditTake} from './audit'
import {remy} from './probe'
import {forward} from '../../rig05'
const actor=remy()
const plan=actingPlan(actor)
describe('Bellwatch acting master',()=>{
  test('Native timing, editable staging, bent hand and foot channels',()=>{
    const {clip,animation,commands}=plan
    expect(clip.duration).toBe(beats07.end)
    expect(clip.loop).toBe(false)
    expect(animation.active).toBe(clip.id)
    expect(animation.rigs[0]).toBe(actor.rig)
    expect(JSON.stringify(animation).length).toBeLessThan(1.5*1024*1024)
    expect(clip.tracks.reduce((n,k)=>n+k.keys.length,0)).toBeLessThan(24000)
    const targets=clip.tracks.map(t=>t.target)
    for(const joint of ['clavicleR','head','handR','eyeR','eyeL','jaw','lidL','lidR',
      'thumbMidR','indexMidR','pinkyEndR','footR','footL','drape','armFoldR','twistR','spine']){
      expect(targets).toContain(actor.id+'.'+joint)
    }
    expect(targets).toContain('signal_lamp')
    for(const object of ['signal_lamp','watch.geo.grip','signal_post'])
      expect(commands.filter(c=>c.args.id===object)).toHaveLength(1)
  })
  test('The eyes dart first, he hesitates then responds to the answer',()=>{
    expect(performanceAt(.99).faceControl.brow!).toBeGreaterThan(.8)
    expect(performanceAt(1.86).faceControl.brow!).toBeLessThan(-.3)
    expect(performanceAt(1.568).faceControl.blink!).toBe(1)
    expect(performanceAt(6.2).faceControl.smile!).toBeLessThan(0)
    expect(performanceAt(7.05).faceControl.smile!).toBeGreaterThan(.8)
    const pose=(t:number)=>sampleActing(actor,plan.clip,t).pose
    const delta=(name:string)=>Math.abs(pose(.71)[name].rotation![1]-pose(.63)[name].rotation![1])
    expect(delta('eyeR')).toBeGreaterThan(delta('head'))
    expect(lampAt(4.75)).toEqual(defaultBlocking.rest)
    expect(lampAt(5.7)[1]).toBeGreaterThan(lampAt(4.75)[1]+.4)
  })
  test('Seeking is deterministic; defensive editing before pose solve',()=>{
    const seek=(t:number)=>forward(actor,solveActing(actor,t).pose)
    const at7=seek(7)
    seek(.3)
    expect(seek(7)).toEqual(at7)
    expect(()=>seek(-.05)).toThrow()
    expect(()=>solveActing(actor,2,{...defaultBlocking,signalYaw:3})).toThrow()
    expect(()=>solveActing(actor,5,{...defaultBlocking,rest:[-.38,1.05,4]})).toThrow()
  })
  test('Interpolated native grip, foot, cloth and prop clearance',()=>{
    const report=auditTake(actor,plan.clip,defaultBlocking,30)
    const r=report.bounds
    expect(r.footDrift.max).toBeLessThan(.0005)
    expect(r.sole.min).toBeGreaterThan(-.0005)
    expect(r.sole.max).toBeLessThan(.0005)
    expect(r.handDrift.max).toBeLessThan(.0005)
    expect(r.handleClosure.max).toBeLessThan(.001)
    for(const gap of Object.values(report.handleMinima))expect(gap.min).toBeGreaterThanOrEqual(0)
    for(const shell of [r.postClearance,r.sleeveClearance,r.lampClearance])expect(shell.min).toBeGreaterThan(0)
  },60000)
})
