import {expect,test} from 'bun:test';
import {parse,authorizeNative,checkHost,checkToken,nativeName,stem} from './guard';
import {parseObj} from './obj';
import {png} from './render';
import {inflateSync} from 'node:zlib';

test('plain file names only; no devices, streams or traversal',()=>{
  expect(stem('North Quay.veltris.json')).toBe('North Quay');
  expect(stem('Stone-08.glb','.glb')).toBe('Stone-08');
  for(const path of ['../items','..','a/b','C:\\outside','x.json:secret','LPT1','cOn','..\\x','bad.','evil\0.txt',' COM1','a '.repeat(10),'\\server\\share','OUT.GLTF','CON.veltris.json','lpt\u00b2']){
    expect(()=>stem(path)).toThrow();
  }
});
test('request validation enforces typed parameters and bounded JSON',()=>{
  expect(parse({id:0,op:'undo'}).args).toEqual({});
  expect(nativeName('open_project')).toBe('load_scene');
  const cmd={id:'x',op:'query_scene'};
  for(const input of [null,[],{}, {id:1,op:'eval()'}, {...cmd,args:[]}, {...cmd,unknown:1},
    {...cmd,args:{x:Infinity}}, {...cmd,expected_revision:-3}, {...cmd,args:JSON.parse('{"__proto__":{"x":1}}')}]){
    expect(()=>parse(input)).toThrow();
  }
});
test('transactions cannot wrap filesystem, process, resource, history or nested transaction calls',()=>{
  authorizeNative('transaction',{commands:[{op:'create_primitive',args:{primitive:'sphere'}}]});
  for(const op of ['run','open_project','save_scene','export_asset','set_computation_mode','transaction','undo','render_view']){
    expect(()=>authorizeNative('transaction',{commands:[{op,args:{}}]})).toThrow();
  }
  expect(()=>authorizeNative('transaction',{commands:[{op:'create_mesh',args:{path:'file'}}]})).toThrow();
});
test('local host and random session authentication are separate checks',()=>{
  const valid='127.0.0.1:6543',req=(extra:Record<string,string>)=>new Request('http://'+valid,{headers:{host:valid,...extra}});
  expect(checkHost(req({}),valid)).toBe(true);
  expect(checkHost(req({origin:'https://other.invalid'}),valid)).toBe(false);
  expect(checkHost(req({host:'localhost:6543'}),valid)).toBe(false);
  expect(checkHost(req({'sec-fetch-site':'cross-site'}),valid)).toBe(false);
  expect(checkToken(req({'x-veltris-token':'abc'}),'abc')).toBe(true);
  expect(checkToken(req({'x-veltris-token':'xyz'}),'abc')).toBe(false);
  expect(checkToken(req({}),'abc')).toBe(false);
});
test('OBJ parser accepts polygon/relative indices and ignores external materials; invalid meshes fail',()=>{
  const v='mtllib ./other.mtl\nv 0 0 0\nv 1 0 0\nv 0 1 0\n';
  expect(parseObj(v+'f -3/-1 -2/2 -1').faces).toEqual([[0,1,2]]);
  for(const f of ['f 1 2 4','f 2 2 1','f 0 1 2','f 1 2','p 4','f 1 -4 2'])expect(()=>parseObj(v+f)).toThrow();
});
test('PNG transport encodes a valid unfiltered RGBA scanline',()=>{
  const b=png(1,1,new Uint8ClampedArray([251,182,54,255]));
  expect(b.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(inflateSync(b.subarray(41,41+b.readUInt32BE(33)))).toEqual(Buffer.from([0,251,182,54,255]));
});
