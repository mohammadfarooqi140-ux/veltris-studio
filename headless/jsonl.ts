/** Split bytes first. A bad record must not consume a valid neighbor in the same chunk.
 * LF is always a single byte in UTF8. Decode only a complete record, never a partial code point.
 * Growth is geometric and limited to maxBytes, even for a delimiter-free stream.
 */
export type RecordLine={raw:string,problem?:'request_too_large'|'invalid_json'};
export async function* records(chunks:AsyncIterable<Uint8Array>|Iterable<Uint8Array>,maxBytes:number):AsyncGenerator<RecordLine>{
  if(!Number.isSafeInteger(maxBytes)||maxBytes<1)throw new RangeError('Positive record limit required');
  let bytes=new Uint8Array(0),used=0,overflow=false;
  function append(segment:Uint8Array){
    if(overflow)return;
    const required=used+segment.byteLength;
    if(required>maxBytes){overflow=true;used=0;return;}
    if(required>bytes.length){
      const next=new Uint8Array(Math.min(maxBytes,Math.max(required,bytes.length*2,1024)));
      next.set(bytes.subarray(0,used));
      bytes=next;
    }
    bytes.set(segment,used);
    used=required;
  }
  function consume():RecordLine{
    const line=bytes.subarray(0,used);
    used=0;
    if(overflow){overflow=false;return {raw:'',problem:'request_too_large'};}
    try{return {raw:new TextDecoder('utf-8',{fatal:true}).decode(line)};}
    catch{return {raw:'',problem:'invalid_json'};}
  }
  for await(const chunk of chunks){
    let offset=0;
    while(offset<chunk.length){
      const lf=chunk.indexOf(10,offset);
      if(lf<0){append(chunk.subarray(offset));break;}
      append(chunk.subarray(offset,lf));
      yield consume();
      offset=lf+1;
    }
  }
  if(used||overflow)yield consume();
}
