// Pure scene constructor: output only allowlisted commands; never execute strings.
// It holds no secondary scene state. Reused geometry is sent exactly once.
import { makeMaterial, toLinear } from '../materials/index.mjs';
import { f } from './forms.mjs';
const zero=[0,0,0],unit=[1,1,1];
export function pose(position=zero,rotation=zero,scale=unit) {
  return {position:position.map(f),rotation:rotation.map(f),scale:scale.map(f)};
}
export class Composer {
  commands=[];
  geometries=new Set();
  ids=new Set();
  constructor(known=[]) {this.geometries=new Set(known)}
  command(op,args){this.commands.push({op,args})}
  object(op,id,name,parent_id,transform,extra) {
    if(this.ids.has(id)) throw Error('Duplicate object '+id);
    this.ids.add(id);
    this.command(op,{id,name,parent_id,transform:transform||pose(),...extra});
  }
  group(id,name,parent=null,transform,metadata={}) {
    this.object('create_object',id,name,parent,transform,{kind:'group',metadata});
    return id;
  }
  part(parent,id,name,key,mat,build,transform,metadata={}) {
    const mesh_id='mesh.'+key, common={mesh_id,material_id:mat,metadata};
    if(this.geometries.has(key)) {
      this.object('create_object',id,name,parent,transform,{...common,kind:'mesh'});
    } else {
      if(!build) throw Error('Missing geometry for '+key);
      const {vertices,faces,uvs}=build();
      this.object('create_mesh',id,name,parent,transform,{...common,vertices,faces,uvs});
      this.geometries.add(key);
    }
    return id;
  }
  material(id,preset,name,hex,overrides={}) {
    const m=makeMaterial(preset,id,{name,...overrides});
    m.base_color=[...toLinear(hex),m.base_color[3]].map(f);
    this.command('upsert_material',m);
  }
}
export function palette(b) {
  const swatches=[
    ['stone','limestone','Calanque ashlar','#DFC598'],
    ['paver','limestone','Worn paving','#CFBFA5'],
    ['mortar','limestone','Deep mortar joints','#8A7D72'],
    ['chalk','limestone','Pale lintels','#FFF0D5'],
    ['ochre','aged_plaster','Sunlit ochre','#F8C585'],
    ['rose','aged_plaster','Pompeian rose','#E89E89'],
    ['linen','aged_plaster','Warm limewash','#FAE7C7'],
    ['shutters','wood','Saint Victor · pine shutters','#277368'],
    ['slate','wood','Provençal blue shutters','#4F758F'],
    ['sage','wood','Painted sage shutters','#769981'],
    ['shadow','wood','Interior shade','#223243'],
    ['tile','terracotta','Provence pantile','#D07046'],
    ['sienna','terracotta','Sienna fascia','#A04C35'],
    ['hull','wood','Tarred walnut planks','#4E2E25'],
    ['strake','wood','Burnished strakes','#935332'],
    ['oak','wood','Chestnut spars','#BC7D42'],
    ['deck','wood','Holly decking','#DDA269'],
    ['cord','fabric','Hemp rope','#68472C'],
    ['sail','fabric','Unbleached sailcloth','#FFF2D1'],
    ['blue','fabric','Harbour blue','#195181'],
    ['rust','fabric','Vermilion fabric','#C63A24'],
    ['iron','metal','Blackened iron','#65737C',{metallic:.72}],
    ['brass','metal','Polished brass','#FFBD5A',{metallic:.76,roughness:.38}],
    ['glazing','glass','Blue glazing','#66A8B6'],
    ['sea','water','Inner basin','#287E8E',{texture_scale:[9,9]}],
    ['hills','limestone','Distant coastal rock','#ABBEBB'],
    ['far','aged_plaster','Distant shoreline','#C3B59D'],
  ];
  for(const row of swatches)b.material(...row);
}
