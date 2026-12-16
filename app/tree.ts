import type {Entity,Scene} from './contracts';
import type {Action} from './inspector';
import {toSRGB} from '../materials/index.mjs';
import {el,esc,fmt,hint,icon,trap,uid,value} from './ui';

/** Grouped object tree, paged on demand. Search scans the whole scene, including collapsed branches. */
export class SceneTree {
  assets=false;
  private expanded=new Set<string>();
  private limit=160;
  constructor(private choose:(id:string)=>void,private act:Action){}
  reset(){this.limit=160;this.expanded.clear();el<HTMLInputElement>('filter').value='';}
  render(scene:Scene,selection:string|null,reveal=false){
    const host=el('tree'),q=value('filter').trim().toLowerCase(), visible=(o:{id:string;name:string})=>!q||(o.name+' '+o.id).toLowerCase().includes(q);
    const objects=new Map(scene.objects.map(o=>[o.id,o]));
    const children=new Map<string|null,Entity[]>();
    for(const o of scene.objects){
      const p=o.parent_id??null;
      if(!children.has(p))children.set(p,[]);
      children.get(p)!.push(o);
    }
    if(reveal&&selection){
      let p=objects.get(selection)?.parent_id;
      for(let i=0;p&&i<64;i++){this.expanded.add(p);p=objects.get(p)?.parent_id;}
    }
    const list:{node:Entity;depth:number}[]=[];
    const visit=(parent:string|null,depth:number)=>{
      for(const node of children.get(parent)||[]){
        list.push({node,depth});
        if(this.expanded.has(node.id))visit(node.id,depth+1);
      }
    };
    let intro='';
    if(this.assets) {
      const seen=new Set<string>();
      for(const node of scene.objects)if(node.mesh_id&&visible(node)&&!seen.has(node.mesh_id)){
        list.push({node,depth:0});seen.add(node.mesh_id);
      }
      const mats=scene.materials.filter(visible).slice(0,this.limit);
      if(mats.length)intro='<h3>Materials</h3>'+mats.map(m=>'<div class="row"><button class="label" data-mat="'+esc(m.id)+'" title="Assign to selection"><span class="swatch" style="background:'+toSRGB(m.base_color)+'"></span><span>'+esc(m.name)+'</span></button></div>').join('');
    }else if(q){for(const node of scene.objects.filter(visible))list.push({node,depth:0});}
    else visit(null,0);
    if(reveal&&selection)this.limit=Math.max(this.limit,list.findIndex(row=>row.node.id===selection)+1);
    const rows=list.slice(0,this.limit).map(({node:o,depth})=>{
      const id=esc(o.id),hasChildren=!this.assets&&!q&&children.has(o.id);
      const handle=hasChildren?'<button class="twisty" data-expand="'+id+'" aria-label="Expand group">'+icon(this.expanded.has(o.id)?'down':'right')+'</button>':'<span class="spacer"></span>';
      const action=this.assets?'<button data-instance="'+id+'" title="Create linked instance">'+icon('plus')+'</button>':'<button data-visible="'+id+'" title="Toggle visibility">'+icon(o.visible?'eye':'hidden')+'</button>';
      return '<div class="row'+(o.id===selection?' active':'')+(o.visible?'':' dim')+'" style="--indent:'+Math.min(45,depth*11)+'px">'+handle+
        '<button class="label" data-select="'+id+'" title="'+esc(o.name)+' / '+id+'">'+icon(o.kind==='group'?'folder':o.kind)+'<span>'+esc(o.name)+'</span></button>'+action+'</div>';
    }).join('');
    host.innerHTML=intro+'<h3>'+(this.assets?'Meshes':q?'Results':'Hierarchy')+' &nbsp; '+fmt(list.length)+'</h3>'+
      (rows||'<div style="padding:4px 10px">'+hint(q?'No matches.':'No objects yet. Use + to add a model.')+'</div>')+
      (list.length>this.limit||this.assets&&scene.materials.length>this.limit?'<button class="wide" data-more="1">Show more</button>':'');
    if(reveal)host.querySelector('.active')?.scrollIntoView({block:'nearest'});
    host.onclick=(event)=>{
      const button=(event.target as Element).closest('button');if(!button)return;
      const d=button.dataset;
      trap(async()=>{
        if(d.select)this.choose(d.select);
        if(d.instance){
          const o=objects.get(d.instance)!,p=o.transform.position,new_id=uid('instance');
          await this.act('create_instance',{id:o.id,new_id,position:[p[0]+1,p[1],p[2]]},new_id);
        }
        if(d.mat){
          if(!selection||!objects.get(selection)?.mesh_id)throw new Error('Select a mesh before assigning a material.');
          await this.act('assign_material',{id:selection,material_id:d.mat});
        }
        if(d.visible)await this.act('update_object',{id:d.visible,visible:!objects.get(d.visible)?.visible});
        if(d.expand){
          if(this.expanded.has(d.expand))this.expanded.delete(d.expand);else this.expanded.add(d.expand);
          this.render(scene,selection);
        }
        if(d.more){this.limit+=160;this.render(scene,selection);}
      })();
    };
  }
}
