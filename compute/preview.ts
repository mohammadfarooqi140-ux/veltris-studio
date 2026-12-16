import {digest} from "./kernel";
import {MB,record} from "./profiles";

/**
 * Read-through, generation-scoped native proxy cache. No scene state or command IDs.
 * The serialized value is intentional: every reader receives a private object.
 */
export class PreviewCache {
  private generation=0;
  private entries=new Map<string,{text:string;charge:number}>();
  private bytes=0;
  private ceiling=0;
  private hits=0;private misses=0;
  private trim(){
    while(this.entries.size>48 || this.bytes>this.ceiling){
      const k=this.entries.keys().next().value;if(k===undefined)break;
      this.bytes-=this.entries.get(k)!.charge;this.entries.delete(k);
    }
  }
  resize(mib:number){this.ceiling=mib*MB;this.trim();}
  invalidate(){this.generation++;this.entries.clear();this.bytes=0;}
  stats(){return {hits:this.hits,misses:this.misses,memoryBytes:this.bytes,memoryLimitBytes:this.ceiling,
    entries:this.entries.size,generation:this.generation};}
  async get<T>(args:unknown,load:()=>Promise<T>):Promise<T>{
    record(args);
    const key=digest(JSON.stringify(Object.keys(args).sort().map(k=>[k,args[k]])));
    const entry=this.entries.get(key);
    if(entry) {
      this.entries.delete(key);this.entries.set(key,entry);this.hits++;
      return JSON.parse(entry.text);
    }
    this.misses++;
    const epoch=this.generation,result=await load();
    // Never resurrect results invalidated while a native evaluation was in flight.
    if(epoch===this.generation&&this.ceiling&&!this.entries.has(key)&&result!=null) {
      const text=JSON.stringify(result),charge=text.length*2+256;
      if(charge<=this.ceiling) {
        this.entries.set(key,{text,charge});this.bytes+=charge;this.trim();
      }
    }
    return result;
  }
}
