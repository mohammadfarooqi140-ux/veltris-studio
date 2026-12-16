/** Small inspection reel: six views from the same live packet per frame. CPU rendering only. */
import {fixture} from './fixture'
import {Stage,makeCamera} from '../viewport/stage'
import {Raster} from '../viewport/cpu'
import {simulateScene} from './index'
import {png} from '../app/render'
import {strict as assert} from 'node:assert'
import {Vector3} from 'three'

const scene=await fixture()
const root=import.meta.dir+'/'
const fps=8,W=288,H=162,columns=2,rows=3
const stage=new Stage(),raster=new Raster()
function sheet(t:number) {
  const map=simulateScene(scene,t)
  stage.set(map)
  const result=new Uint8ClampedArray(W*H*4*rows*columns)
  for(const [i,id] of ['camera.1.harbour','camera.weather.davit','camera.weather.ensign',
    'ship.main.course.sail','quay.lines','camera.weather.buoy'].entries()){
    const scripted=id.startsWith('camera')
    const {camera}=makeCamera(stage,W,H,'camera',scripted?id:'camera.1.harbour')
    if(!scripted) {
      const target=new Vector3()
      if(id==='quay.lines'){
        target.set(10,2,-5.3)
        camera.position.set(13.9,3.2,-2.8)
        camera.fov=43
      } else {
        target.set(-2.6,7.4,-1.85)
        camera.position.set(-1.3,8,5.1)
        camera.fov=49
      }
      camera.lookAt(target);camera.updateProjectionMatrix();camera.updateMatrixWorld(true)
    }
    stage.updateLOD(camera.position,250000)
    const pixels=raster.render(stage,camera,W,H).pixels
    const row=Math.floor(i/columns),col=i%columns
    for(let y=0;y<H;y++)result.set(pixels.subarray(y*4*W,(y+1)*4*W),((row*H+y)*columns+col)*W*4)
  }
  return result
}
const first=sheet(0)
if(!process.argv.includes('--encode')){
  await Bun.write(root+'preview.png',png(W*columns,H*rows,first))
} else {
  if(!Bun.which('ffmpeg'))throw Error('Optional FFmpeg binary unavailable')
  const proc=Bun.spawn(['ffmpeg','-hide_banner','-loglevel','error','-f','rawvideo','-pix_fmt','rgba',
    '-s',W*columns+'x'+H*rows,'-framerate',String(fps),'-i','pipe:0','-an','-pix_fmt','yuv420p',
    '-c:v','libx264','-threads','1','-preset','veryfast','-crf','17','-movflags','+faststart','-y',root+'mechanisms.mp4'],
    {stdin:'pipe',stdout:'ignore',stderr:'inherit'})
  try{
    for(let i=0;i<8*fps;i++){
      const frame=i?sheet(i/fps):first
      proc.stdin.write(frame)
      await proc.stdin.flush()
      if(i%fps===0)console.log('t =',i/fps)
    }
  } finally {await proc.stdin.end()}
  assert.equal(await proc.exited,0)
}
stage.clear()
