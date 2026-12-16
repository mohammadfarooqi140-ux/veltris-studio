// A Veltris CPU sample. Use the engine's real Stage, Visibility and 4x stable
// material/AA kernel; supplement it with an orthographic sun map and a display
// transform. No generated image plates or dependence on a display adapter.
import { Box3, OrthographicCamera, Vector3 } from 'three'
import { Stage, makeCamera } from '../../viewport/stage.ts'
import { Visibility } from '../../inspection/buffer.ts'
import { settings } from '../../inspection/setup.ts'
import { lighting } from '../../inspection/shade.ts'
import { clipVolume } from '../../cinema07/render/stable.ts'
import { shadeStable } from '../../cinema07/render/stable-shade.ts'
import { MipSampler } from '../../cinema07/render/mipmap.ts'

const unit = x => Math.min(1, Math.max(0, x))
const byte = x => Math.min(255, Math.max(0, x + .5)) | 0

function prepare(stage) {
  const all = new Box3(), items = []
  let triangles = 0
  for (const node of stage.drawn) {
    const {id, material_id: material} = node.userData
    const g = stage.geometry(node)
    const box = g.boundingBox.clone().applyMatrix4(node.matrixWorld)
    if (!Number.isFinite(box.min.x + box.min.y + box.min.z + box.max.x + box.max.y + box.max.z))
      throw Error('Nonfinite world bounds')
    items.push({id, material, node, g, box})
    triangles += g.index.count / 3
    all.union(box)
  }
  if (!items.length || items.length > 8192 || triangles > 3000000) throw Error('Scene outside visibility budget')
  items.sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  return {items, triangles, all, detail: all, frame: all}
}

// Tight bounds keep the penumbra in proportion to the subject, not the floor.
// A static bounding volume on the lamp avoids shadow swimming as it rotates.
function sunMap(light, items, target, coast, map, hooks) {
  const b = new Box3()
  for (const it of items) if (it.id !== 'worktop') b.union(it.box)
  const center = coast ? target : b.getCenter(new Vector3())
  const radius = coast ? 15 : b.getSize(new Vector3()).length() * .81
  const dim = map.width
  if (!(radius > 0 && Number.isFinite(radius))) throw Error('Invalid subject bounds')
  // Clamp motion to the nearest power-of-two scale to keep the grid aligned.
  const half = coast ? radius : Math.pow(2, Math.ceil(Math.log2(radius)))
  const eye = new OrthographicCamera(-half,half,half,-half, .01*half, 6*half)
  const d = light.sun.direction
  eye.position.copy(d).multiplyScalar(3*half)
  if (Math.abs(d.y) > .995) eye.up.set(0,0,-1)
  eye.lookAt(0,0,0)
  const q = center.clone().applyQuaternion(eye.quaternion.clone().invert())
  const cell = 2*half/dim
  q.x = Math.round(q.x/cell)*cell
  q.y = Math.round(q.y/cell)*cell
  eye.position.add(q.applyQuaternion(eye.quaternion))
  eye.updateMatrixWorld(true)
  map.draw(items, eye, light.opacity, hooks)
}

// Bilinear 3x3 PCF plus a depth-local contact term. This is an artistic
// display-space approximation, not transmissive lighting or global transport.
function finish(out, buffer, camera, shadow, target, coast, hooks, table, sea) {
  const W = buffer.width, w = W/2, h = buffer.height/2
  const {owner, depth, normal} = buffer
  const m = shadow.vp.clone().multiply(buffer.inverse).elements
  const n = shadow.width, map = shadow.depth
  const far = camera.far, near = camera.near
  const clip0=2*far*near, clip1=far+near, clip2=far-near
  const focus = camera.position.distanceTo(target)
  const step = Math.max(2, Math.round(w/160))
  const shadowDir = shadow.vp.elements
  const inv = 1 / Math.hypot(shadowDir[2],shadowDir[6],shadowDir[10])
  const nx=shadowDir[2]*inv, ny=shadowDir[6]*inv, nz=shadowDir[10]*inv
  const q = new Uint8Array(3)
  for (let y=0,k=0; y<h; y++) {
    if (!(y&31) && hooks.cancelled?.()) throw Error('Cancelled display pass')
    const v=(y+.5)/h, dy=v-.46, py=1-(2*y+.5)/h
    for (let x=0; x<w; x++,k+=4) {
      const dx=(x+.5)/w-.49
      const vignette = 1-.52*dx*dx-.24*dy*dy
      if (coast) {
        const t=unit(1.8*v), glow = Math.max(0,1-(dx-.27)**2*2.8-(v-.28)**2*3)
        q[0]=byte(64+t*130+42*glow);q[1]=byte(132+t*82+14*glow);q[2]=byte(171+t*45+5*glow)
      } else {
        const glow=Math.max(0,1-(dx+.09)**2*2.5-(dy+.07)**2*2)
        q[0]=13+17*glow;q[1]=28+28*glow;q[2]=34+30*glow
      }
      const i0=2*(x+y*W)
      let i=i0
      if (!owner[i]) {
        if (owner[i+1]) i++
        else if (owner[i+W]) i+=W
        else if (owner[i+W+1]) i+=W+1
        else {
          out[k]=byte(vignette*q[0]);out[k+1]=byte(vignette*q[1]);out[k+2]=byte(vignette*q[2]);out[k+3]=255
          continue
        }
      }
      const z=depth[i], dist=clip0/(clip1-z*clip2)
      // Reproject the actual visible supersample; neighbours affect contacts,
      // never the surface identity.
      const px=(2*x+.5+(i&1))/w-1, yy=py-(i-i0>=W ? 1/h : 0)
      const iw=1/(m[3]*px+m[7]*yy+m[11]*z+m[15])
      const a=(1+(m[0]*px+m[4]*yy+m[8]*z+m[12])*iw)*.5*n-.5
      const b=(1-(m[1]*px+m[5]*yy+m[9]*z+m[13])*iw)*.5*n-.5
      let shade=0
      if (a>1 && b>1 && a<n-2 && b<n-2) {
        const sx=a|0, sy=b|0, fx=a-sx, fy=b-sy
        const c=Math.abs(nx*normal[3*i]+ny*normal[3*i+1]+nz*normal[3*i+2])
        const t=(m[2]*px+m[6]*yy+m[10]*z+m[14])*iw-(.89+1.96*(1-c))/n
        for (let l=-1; l<=2; l++) {
          const j=(sy+l)*n+sx
          const row=+(map[j]<t)+ +(map[j+1]<t)+(1-fx)*(map[j-1]<t)+fx*(map[j+2]<t)
          shade+=row*(l===-1 ? 1-fy : l===2 ? fy : 1)
        }
        // Smoothly taper at the shadow volume edge.
        shade = shade/9*unit(Math.min(a,b,n-a,n-b)*.025)
      }
      let ao=0
      if (x>step && x<w-step-1 && y>step && y<h-step-1) {
        for (let l=0;l<4;l++) {
          const delta=l===0 ? step : l===1 ? -step : l===2 ? step*W : -step*W
          const p=i+delta
          if (owner[p] && owner[p]!==owner[i]) {
            const gap=(dist-clip0/(clip1-depth[p]*clip2))/focus
            ao += gap>0 ? unit(1-gap*20)*unit(gap*220) : 0
          }
        }
      }
      const floor=table>=0&&owner[i]===table+1
      const factor=vignette*(1-.082*ao)*(floor ? .77:1)
      const tail = dist/focus
      const water=sea>=0&&owner[i]===sea+1
      const fog = coast ? unit((dist-10)/87)*(water ? .40 : .70) : unit((tail-1.12)*(floor ? 3.6:1.62))
      const coverage = out[k+3]/255
      const live=(1-fog)*coverage*factor, air=coverage*fog, sky=(1-coverage)*vignette
      // Dampen the default studio reflection on the open water. Keep the
      // directional glints and colour falloff from its real surface.
      if (water) {
        out[k]=byte(.34*out[k]+3)
        out[k+1]=byte(.75*out[k+1]+13)
        out[k+2]=byte(.79*out[k+2]+21)
      }
      out[k]=byte((out[k]*1.105-9)*live*(1-.43*shade)+air*(coast ? 204:q[0])+sky*q[0])
      out[k+1]=byte((out[k+1]*1.075-6)*live*(1-.37*shade)+air*(coast ? 219:q[1])+sky*q[1])
      out[k+2]=byte((out[k+2]*1.027-2)*live*(1-.31*shade)+air*(coast ? 222:q[2])+sky*q[2])
      out[k+3]=255
    }
  }
}

export class FilmStage {
  constructor() {
    this.stage = new Stage()
    this.sampler = new MipSampler()
  }
  clear() {
    this.stage.clear()
    this.buffer = this.shadow = undefined
    this.sampler = new MipSampler()
  }
  draw(scene,width,height,{coast=false,cancelled, cameraId=undefined}={}) {
    if (width*height>1048576) throw Error('4x CPU coverage limited to 1048576 output pixels')
    const cfg = settings({width,height,lighting:'environment',quality:'draft',views:['camera'],modes:['beauty']})
    const hooks = {cancelled}
    const stage = this.stage
    this.sampler.reset()
    if (!stage.pose(scene)) stage.set(scene)
    if (!stage.camera && !cameraId) throw Error('A native camera is required')
    const {camera,target} = makeCamera(stage,width,height,'camera',cameraId)
    const selection = prepare(stage)
    const box = selection.all.clone().applyMatrix4(camera.matrixWorldInverse)
    const clip = clipVolume(camera.near,camera.far,-box.max.z,-box.min.z)
    camera.near=clip.near; camera.far=clip.far; camera.updateProjectionMatrix()
    const light=lighting(stage,selection,cfg,hooks)
    // A matte shooting table, not a repeated rough limestone texture. It
    // remains a depth-tested mesh, casting and receiving real shadows.
    const table = selection.items.findIndex(item=>item.id==='worktop')
    if (table>=0) Object.assign(light.mats[table], {
      tile:null, color:[.030,.052,.068,1], metallic:0, roughness:.95
    })
    const sea=coast ? selection.items.findIndex(item=>item.id==='sea') : -1
    const uv=light.mats.some(m=>!!m.tile)
    if (!this.buffer || this.buffer.width!==2*width || this.buffer.height!==2*height || this.buffer.flags.uv!==uv) {
      this.buffer=new Visibility(width*2,height*2,{normals:true,wire:false,uv})
    }
    const dim = Math.min(1536, Math.max(768,Math.round(width*1.6)))
    if (this.shadow?.width!==dim) this.shadow = new Visibility(dim,dim,{shadow:true,normals:false,wire:false,uv:false})
    sunMap(light,selection.items,target,coast,this.shadow,hooks)
    this.buffer.draw(selection.items,camera,light.opacity,hooks)
    const {pixels:rgba,stats} = shadeStable(this.buffer,camera,light,false,this.sampler,hooks)
    finish(rgba,this.buffer,camera,this.shadow,target,coast,hooks,table,sea)
    return {rgba,width,height,triangles:selection.triangles,objects:selection.items.length,stats}
  }
}
