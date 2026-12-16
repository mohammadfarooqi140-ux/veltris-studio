import {existsSync} from 'node:fs';
import {writeFile,rename,unlink} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import type {Args,Scene} from './contracts';
import {ensure,only,stem,Store} from './guard';
import {pickRegion} from './region';

export async function livingSnapshot(scene:Scene,args:Args,files:Store){
  only(args,['name','profile','overwrite','region']);
  ensure(args.overwrite===undefined||typeof args.overwrite==='boolean','Expected true or false for overwrite');
  const profile=args.profile??'game';
  ensure(profile==='game'||profile==='archive','Expected game or archive export profile');
  const name=stem(args.name,'.glb');
  const path=files.file(name,'glb');
  ensure(!existsSync(path)||args.overwrite===true,'A file already exists. Choose another name.','exists');
  const {exportGlb}=await import('../world/glb');
  const spatial=args.region===undefined?undefined:pickRegion(scene,args.region);
  const target=spatial?.scene??scene;
  const hasWeather=!spatial&&scene.objects.some(o=>o.id==='weather.harbour');
  const dynamic=hasWeather?await import('../simulation/index'):null;
  const {bytes,stats,warnings}=dynamic
    ?exportGlb(scene,profile,{tracks:dynamic.simulationTracks(scene),morphs:dynamic.simulationMorphs(scene,profile==='archive'?33:12)})
    :exportGlb(target,profile);
  const pending=files.file('Pending-'+randomUUID(),'glb');
  try{
    await writeFile(pending,bytes,{flag:'wx'});
    files.file(name,'glb');
    ensure(!existsSync(path)||args.overwrite===true,'The export destination now exists.','exists');
    await rename(pending,path);
  }catch(error){await unlink(pending).catch(()=>{});throw error;}
  return {asset:name+'.glb',profile,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),stats,spatial:spatial?.stats,warnings:[...warnings,...(spatial?['Static regional snapshot; the native project and its motion are unchanged.']:[])]};
}
