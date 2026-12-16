/** Build a separate local settlement in a fresh native process. Run with optional
 * integers: bun world/settlement-demo.ts [houses] [seed] [trees]
 */
import {join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {CorePipe} from '../app/native';
import type {Scene} from '../app/contracts';
import {renderScene} from '../app/render';
import {settlementCommands} from './settlement';
import {exportGlb} from './glb';

const root=join(import.meta.dir,'..'),out=join(root,'.build','world');
const [houses=3,seed=1847,trees=5]=process.argv.slice(2).map(Number);
const commands=settlementCommands({houses,seed,trees});
const core=new CorePipe(root);
const send=async(op:string,args:Record<string,unknown>={})=>{
 const reply=await core.call(op,args);
 if(!reply.ok)throw Error(op+': '+JSON.stringify(reply.error));
 return reply.result;
};
let scene:Scene;
try{
 await send('new_scene',{name:'Anse des Pins'});
 await send('transaction',{commands});
 scene=await send('query_scene') as Scene;
}finally{core.close()}
mkdirSync(out,{recursive:true});
for(const camera_id of ['anse.view','anse.stair']){
 const shot=renderScene(scene,{camera_id,width:844,height:544});
 writeFileSync(join(out,camera_id+'.png'),Buffer.from(shot.base64,'base64'));
}
const glb=exportGlb(scene,'game');
writeFileSync(join(out,'anse.glb'),glb.bytes);
writeFileSync(join(out,'anse.transaction.json'),JSON.stringify({commands}));
console.log(JSON.stringify({houses,seed,trees,commands:commands.length,...glb.stats}));
