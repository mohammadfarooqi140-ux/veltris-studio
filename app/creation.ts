import type {Args, StudioClient} from './contracts';
import {button, hint, el, notify, panel, close} from './ui';

type Proposal={
  proposal_id:string;digest:string;revision:number;intent:string;source:string;steps:string[];
  cost?:{strategy?:string;reason?:string;mode?:string;commands?:number;estimatedBytes?:number};
  diff?:{added?:string[];changed?:string[];removed?:string[];meshes?:string[];materials?:string[]};
  before?:ImageDataReply;after?:ImageDataReply;
};
type ImageDataReply={base64:string;width:number;height:number};

function image(id:string,value:ImageDataReply|undefined){
  const image=el<HTMLImageElement>(id);
  if(!value||typeof value.base64!=='string'||value.base64.length>1_500_000||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(value.base64)){image.hidden=true;return;}
  image.src='data:image/png;base64,'+value.base64;
  image.hidden=false;
}

export function creation(api:StudioClient,revision:()=>number,refresh:()=>Promise<void>){
  panel('AI Creation Studio',
    hint('Local procedural tools and authorized external agents propose native edits. Nothing is committed until you approve the preview.')+
    '<label for="creationIntent">Describe an edit</label><textarea id="creationIntent" rows="3" maxlength="440" placeholder="Add a historical building beside the harbour"></textarea>'+
    '<div class="inline">'+button('creationSuggest','Preview proposal','primary')+button('creationReject','Discard proposal','secondary')+'</div>'+
    '<p id="creationState" aria-live="polite"></p><div class="creation-pair"><figure><img id="creationBefore" alt="Before approval" hidden><figcaption>Before</figcaption></figure><figure><img id="creationAfter" alt="Candidate after edits" hidden><figcaption>Proposed</figcaption></figure></div>'+
    '<pre id="creationDetail"></pre><div class="inline">'+button('creationApply','Approve and apply','primary')+'</div>');
  let current:Proposal|undefined, serial=0, pending=false;
  const active=()=>el<HTMLDialogElement>('panel').open&&!!document.getElementById('creationIntent');
  const btn=(id:string)=>el<HTMLButtonElement>(id);
  const intentField=el<HTMLTextAreaElement>('creationIntent');
  const state=(v:string)=>{if(active())el('creationState').textContent=v;};
  const toggle=()=>{if(active()){btn('creationSuggest').disabled=pending;btn('creationApply').disabled=pending||!current;btn('creationReject').disabled=pending||!current;intentField.disabled=pending;}};
  const call=async<T,>(op:string,args:Args,expected_revision?:number)=>{
    const reply=await api.send<T>({id:'studio-ui-'+Date.now()+'-'+ ++serial,op,args,expected_revision});
    if(!reply.ok||reply.result===undefined)throw new Error(reply.error?.message??'No response from local studio.');
    return reply.result;
  };
  const run=(fn:()=>Promise<void>)=>async()=>{
    if(pending)return;
    pending=true;toggle();
    try{await fn();}catch(e){state((e as Error).message);}
    finally{pending=false;toggle();}
  };
  intentField.oninput=()=>{
    if(pending||!current)return;
    const old=current;current=undefined;toggle();
    image('creationBefore',undefined);image('creationAfter',undefined);
    el('creationDetail').textContent='';
    state('Intent changed. Review a new proposal before approving.');
    void call('ai_cancel',{proposal_id:old.proposal_id}).catch(()=>{});
  };
  btn('creationSuggest').onclick=run(async()=>{
    const intent=el<HTMLTextAreaElement>('creationIntent').value.trim();
    if(!intent){state('Describe the edit first.');return;}
    const old=current;
    current=undefined;toggle();
    if(old)await call('ai_cancel',{proposal_id:old.proposal_id}).catch(()=>{});
    state('Building a speculative preview. The project is unchanged.');
    const next=await call<Proposal>('ai_propose',{intent},revision());
    if(!active()){await call('ai_cancel',{proposal_id:next.proposal_id}).catch(()=>{});return;}
    current=next;
    state((next.source==='offline-procedural'?'Local procedural proposal':'External structured proposal')+' • scene revision '+next.revision);
    image('creationBefore',next.before);image('creationAfter',next.after);
    const d=next.diff??{};
    const format=(label:string,items?:string[])=>label+': '+(items?.length??0)+(items?.length?' ('+items.slice(0,8).join(', ')+(items.length>8?', …':'')+')':'');
    el('creationDetail').textContent=[
      ...next.steps.map((step,i)=>(i+1)+'. '+step),
      format('Added',d.added),format('Changed',d.changed),format('Removed',d.removed),
      format('Materials',d.materials),format('Mesh assets',d.meshes),
      (next.cost?.commands??0)+' edits • Estimated working data '+((next.cost?.estimatedBytes??0)/1048576).toFixed(1)+' MiB',
      (next.cost?.strategy??'Local')+' • '+(next.cost?.mode??'current profile')+' • '+(next.cost?.reason??'Costs are planning estimates')
    ].join('\n');
  });
  btn('creationReject').onclick=run(async()=>{
    if(!current)return;
    await call('ai_cancel',{proposal_id:current.proposal_id});current=undefined;
    state('Proposal discarded. No changes applied.');
    el('creationDetail').textContent='';image('creationBefore',undefined);image('creationAfter',undefined);
  });
  btn('creationApply').onclick=run(async()=>{
    if(!current)return;
    const {proposal_id,digest,revision:expected}=current;
    if(revision()!==expected||intentField.value.trim()!==current.intent){current=undefined;state('The scene or intent changed. Preview a new proposal before approving.');return;}
    await call('ai_apply',{proposal_id,digest,approve:true},expected);
    current=undefined; await refresh();close();notify('Approved edit applied. Undo is available in the editor.');
  });
  toggle();
}
