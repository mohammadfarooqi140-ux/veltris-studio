import { Surface } from '../../character05/surfaces'
import { bindNormals, resolveBody, type Sailor } from '../../character05'

/** Concierge tailoring for the existing body family. Keep the bind landmarks,
 * anchors and supported skin budget; replace only the selected garment panels. */
export function tailor(actor:Sailor){
  const b=resolveBody({...actor.measures,id:actor.id})
  const coat=(id:string,mat:string,region='torso')=>new Surface(b,id,mat,region)
  const band=coat('stock','linen')
  band.loft([[1.424,.079,.090],[1.446,.088,.091],[1.46,.080,.086],[1.484,.068,.073],[1.489,.067,.073]],28,
    ([x,y,z],a,j)=>{
      const front=Math.max(0,Math.sin(a))
      const notch=Math.exp(-(((Math.abs(x)-.044)/.020)**2))
      return [x,y+(.024*(1-front)-.031*notch*front*(4-j)/4),z+.022*front*(4-j)/4]
    })
  const bow=coat('knot','neckcloth')
  for(const sign of [-1,1]){
    bow.sweep([[.006*sign,1.43,.121],[.017*sign,1.43,.120],[.032*sign,1.43,.12],
      [.045*sign,1.431,.117],[.053*sign,1.433,.115],[.054*sign,1.434,.114]],
      [.009,.013,.017,.022,.023,.021],.47,14,[0,0,1])
    band.sweep([[sign*.022,1.453,.099],[sign*.051,1.436,.102],[sign*.06,1.415,.107],[sign*.057,1.401,.111]],
      [.006,.014,.009,.0017],.47,10)
  }
  bow.oval([0,1.431,.126],[.014,.016,.012],18,10)
  const chain=coat('chain','brass')
  const arc: [number,number,number][]=Array.from({length:19},(_,i)=>{
    const f=i/18
    return [-.035-.074*f,1.232-.035*f-.046*Math.sin(Math.PI*f),.126-.026*f*f+.008*Math.sin(Math.PI*f)]
  })
  chain.sweep(arc,arc.map(()=>.00155),1,7)
  chain.oval([-.035,1.232,.125],[.006,.006,.003],10,5)
  chain.oval([-.109,1.197,.101],[.004,.004,.003],10,5)
  for(const g of [band,bow,chain]){
    const part=g.finish()
    const old=actor.parts.findIndex(x=>x.id===part.id)
    const command={op:'create_mesh',args:{id:part.id,mesh_id:part.mesh_id,name:'Ivo / '+g.key,parent_id:actor.id,
      material_id:part.material_id,vertices:g.v,faces:part.faces,uvs:part.uvs,normals:bindNormals(part),
      metadata:{recipe:g.key,region:g.region}}}
    if(old<0){
      actor.parts.push(part)
      actor.commands.push(command)
    }else{
      actor.parts[old]=part
      actor.commands[actor.commands.findIndex(c=>c.args.id===part.id)]=command
    }
  }
  // Avoid a smooth hanging crotch on the stock seat: shape a shallower trouser bridge.
  const seat=actor.parts.find(p=>p.id.endsWith('.geo.seat'))!
  const command=actor.commands.find(c=>c.args.id===seat.id)!
  const vertices=command.args.vertices as [number,number,number][]
  const ratio=b.measures.height/1.75
  for(const p of vertices){
    const blend=Math.max(0,Math.min(1,(actor.anchors.hips[1]-p[1])/(.098*ratio)))
    p[1]+=.028*blend*ratio
    p[2]-=.009*blend*ratio
  }
  seat.positions=vertices.flat()
  command.args.normals=bindNormals(seat)
  Object.assign(actor.commands[0].args.metadata as Record<string,unknown>,{tailoring:'desk/1'})
  return actor
}
