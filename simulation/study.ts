/** Local CLI proof of progressive CPU rendering, contacts and opt-in effects. */
import {fixture} from './fixture'
import {renderStudy} from '../viewport/p2-effects'
import {png} from '../app/render'
import {strict as assert} from 'node:assert'

const scene=await fixture(),here=import.meta.dir+'/'
const width=480,height=270,columns=2
const choices=[
  {cameraId:'camera.weather.davit',t:0,contacts:true},
  {cameraId:'camera.weather.davit',t:2.95,contacts:true},
  {cameraId:'camera.weather.buoy',t:2.5},
  {cameraId:'camera.1.harbour',t:3.8}
]
const sheet=new Uint8ClampedArray(width*height*choices.length*columns*4)
const records=[]
for(let row=0;row<choices.length;row++)for(let col=0;col<columns;col++){
  const {cameraId,t,contacts}=choices[row]
  const progress:number[]=[]
  const frame=await renderStudy(scene,t,{cameraId,width,height,quality:col?'high':'draft',profile:col?'Maximum':'Eco',
    samples:col?4:1,contacts:col?contacts:false,onSample:f=>progress.push(f.sample)})
  const {pixels,...metrics}=frame
  assert.equal(progress.length,frame.samples)
  records.push({cameraId,t,contacts:!!(col&&contacts),...metrics})
  for(let y=0;y<height;y++)sheet.set(pixels.subarray(y*4*width,(y+1)*4*width),((row*height+y)*columns+col)*width*4)
}
await Bun.write(here+'study.png',png(columns*width,choices.length*height,sheet))
await Bun.write(here+'study-results.json',JSON.stringify(records,null,2)+'\n')
console.log('Study captured and verified: '+records.length+' frames.')
