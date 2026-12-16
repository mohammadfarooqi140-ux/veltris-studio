import { test, expect } from 'bun:test';
import { displacedPatch, foldedClothCommands } from './relief.mjs';
import assert from 'node:assert/strict';
const solid={width:1,height:1,data:new Uint8Array([255,0,0,255])};
test('red-channel height changes source geometry, not its UVs or material',()=>{
  const flat=displacedPatch(solid,{columns:8,rows:2,depth:0});
  const raised=displacedPatch(solid,{columns:8,rows:2,depth:.2,folds:0});
  expect(raised.vertices.every(p=>p[2]===.1)).toBe(true);
  expect(raised.faces.length).toBe(16);
  assert.deepEqual(flat.uvs,raised.uvs);
  assert.deepEqual(flat.faces,raised.faces);
  for(const options of [{rows:128,columns:128},{columns:NaN},{height:0},{sag:-1}])
    expect(()=>displacedPatch(solid,options)).toThrow();
  expect(()=>foldedClothCommands({materialId:'sail',detail:3})).toThrow();
});
test('gathered cloth maintains fixed corners and positive triangulated area',()=>{
  const commands=foldedClothCommands({materialId:'sail',detail:2});
  const {vertices,faces}=commands[0].args;
  assert.equal(commands[1].args.levels,2);
  assert.equal(commands[2].op,'project_uv');
  for(const i of [16*49,16*49+48]){
    assert.equal(Math.abs(vertices[i][2]),0);assert.equal(vertices[i][1],.5);
  }
  for(const [i,j,k,l] of faces)for(const [a,b,c] of [[i,j,k],[i,k,l]]){
    const [p,q,r]=[a,b,c].map(n=>vertices[n]);
    assert((q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])>0);
  }
});
