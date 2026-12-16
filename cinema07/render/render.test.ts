import {test,expect} from 'bun:test'
import {checkAdapter,type ScenePacket} from '../../viewport/contracts'
import {admit,estimate} from './index'
import {options} from './policy'
import {study,timeline} from '../editorial'
import {resolve} from 'node:path'
import {bakeKey} from './raster'
import {digest} from '../editorial'
const job={id:'validation',root:resolve('.build/validation07'),sequence:study(),source:'study' as const,width:320,height:180}
test('07.5 | restrict workers and reject prohibited adapters even when disguised',()=>{
 expect(()=>options({...job,workers:3 as 2})).toThrow()
 expect(()=>options({...job,profile:'Custom',custom:{gpu:'integrated'}})).toThrow()
 for(const label of ['AMD Radeon R5 Graphics (0x666F)','AMD Radeon HD 8570M','1002:666F','8500M'])expect(checkAdapter(label).ok).toBe(false)
 expect(options(job).policy.gpu).toEqual('cpu')
})
test('07.5 | aggregate policy; significant sequences and production require explicit approvals',()=>{
 const b={id:'safety',frames:2,expectedMs:25000,upperMs:59999,capMs:60000}
 expect(admit(b,2)).toBe('routine')
 expect(()=>admit({...b,capMs:60001},2)).toThrow()
 expect(()=>admit({...b,frames:12},2)).toThrow()
 expect(()=>admit({...b,frames:1,capMs:600001},1)).toThrow()
 expect(()=>admit({...b,upperMs:1800001,capMs:1800001,approvalId:'prior-job'},1)).toThrow()
 expect(()=>admit({...b,priorMs:59000,assemblyReserveMs:1001},2)).toThrow()
 expect(()=>admit(b,3)).toThrow()
 expect(()=>admit(b,2,true)).toThrow()
 expect(()=>options({...job,purpose:'master'})).toThrow()
 expect(()=>options({...job,transparent:true,format:'jpg'})).toThrow()
 expect(()=>options({...job,layoutTriangles:3000})).toThrow()
 expect(()=>options({...job,shotId:'portrait',start:0})).toThrow()
 expect(estimate(job).decision).not.toEqual('automatic')
 expect(options({...job,sequence:timeline(),source:'fixture'}).spec.quality).toBe(93)
})
test('07.5 | relighting and surface change invalidate the bake; fixed camera motion does not',()=>{
 const pose={position:[0,0,0],rotation:[0,0,0],scale:[1,1,1]} as const
 const scene=JSON.parse(JSON.stringify({id:'scene',name:'test',revision:1,materials:[{id:'oak',name:'oak',base_color:[.1,.2,.3,1]}],meshes:[],
   objects:[{id:'key',kind:'light',name:'Key',transform:pose,metadata:{intensity:1}},{id:'lens',kind:'camera',name:'Camera',transform:pose}]})) as ScenePacket
 const first=bakeKey(scene)
 scene.objects[1].transform.position[0]=1
 expect(bakeKey(scene)).toEqual(first)
 scene.objects[0].metadata!.intensity=1.6
 const second=bakeKey(scene)
 expect(second).not.toBe(first)
 scene.materials[0].base_color[1]=.4
 expect(bakeKey(scene)).not.toBe(second)
})
