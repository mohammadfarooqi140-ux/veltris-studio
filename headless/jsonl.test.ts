import {expect,test} from 'bun:test';
import {records,type RecordLine} from './jsonl';
const collect=async(parts:Uint8Array[],budget=512)=>{
  const lines:RecordLine[]=[];
  for await(const record of records(parts,budget))lines.push(record);
  return lines;
};
test('Malformed UTF8 has one error and does not swallow adjacent records',async()=>{
  const invalid:RecordLine={raw:'',problem:'invalid_json'};
  const good=Buffer.from('{"n":1}\n');
  const done=Buffer.from('{"n":2}');
  const mixed=Buffer.concat([good,Buffer.from([0xff,10]),done]);
  const expected=[{raw:'{"n":1}'},invalid,{raw:'{"n":2}'}];
  for(let i=0;i<=mixed.length;i++)expect(await collect([mixed.subarray(0,i),mixed.subarray(i)])).toEqual(expected);
  expect(await collect([good,Buffer.from([0xe2,0x82])])).toEqual([expected[0],invalid]);
});
test('UTF8 splits, BOM, CRLF, blank lines and a final record without LF',async()=>{
  const raw='{"name":"caf\u00e9 \u96ea \ud83d\udc26"}';
  const data=Buffer.from('\uFEFF'+raw+'\r\n\n'+raw);
  const parts=Array.from(data,byte=>new Uint8Array([byte]));
  expect(await collect(parts)).toEqual([{raw:raw+'\r'},{raw:''},{raw}]);
  expect(await collect([new Uint8Array(0)])).toEqual([]);
});
test('The record limit is enforced in bytes; overlong records drain through LF and EOF',async()=>{
  const full=Buffer.from('\u00e9'.repeat(2048));
  const oversized:RecordLine={raw:'',problem:'request_too_large'};
  const parts=[full.subarray(0,3),full.subarray(3,1024),full.subarray(1024),Buffer.from('\n'),full,Buffer.from('!\n{}\n'),full,Buffer.from('!')];
  expect(await collect(parts,4096)).toEqual([{raw:full.toString()},oversized,{raw:'{}'},oversized]);
});
test('Stopping the consumer closes the source and does not read later chunks',async()=>{
  let reads=0,closed=false;
  async function* source(){try{reads++;yield Buffer.from([0xff,10]);reads++;yield Buffer.from('{}\n');}finally{closed=true;}}
  for await(const line of records(source(),32)){expect(line.problem).toBe('invalid_json');break;}
  expect(closed).toBe(true);expect(reads).toBe(1);
});

