import type {Args,Scene,Vector} from './contracts';
import {ensure,only,record} from './guard';
import {SpatialIndex} from '../world/spatial';

export function pickRegion(scene:Scene,input:unknown){
  ensure(record(input),'Region needs a centre, radius and optional detailRadius');
  only(input,['center','radius','detailRadius']);
  const {center,radius,detailRadius=radius}=input as Args;
  ensure(Array.isArray(center)&&center.length===3&&center.every(n=>typeof n==='number'&&Number.isFinite(n)&&Math.abs(n)<=100_000),'Region centre must be three bounded numbers in metres');
  ensure(typeof radius==='number'&&Number.isFinite(radius)&&radius>=.5&&radius<=1000,'Region radius must be from 0.5 to 1000 m');
  ensure(typeof detailRadius==='number'&&Number.isFinite(detailRadius)&&detailRadius>=0&&detailRadius<=radius,'Detail radius must be in the requested region');
  return new SpatialIndex(scene).region(center as Vector,radius,detailRadius);
}
