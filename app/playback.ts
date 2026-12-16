import type {Scene} from './contracts';
import {animateScene} from '../animation/index';
import {simulateScene,bakeSimulation} from '../simulation/index';

export async function preparePlayback(source:Scene,profile:string,signal:AbortSignal){
  if(source.objects.some(o=>o.id==='weather.harbour'))await bakeSimulation(source,{profile:profile as NonNullable<Parameters<typeof bakeSimulation>[1]>['profile'],signal});
}

export function playbackScene(source:Scene,time:number,clip:string|undefined,profile:string):Scene {
  const poses=animateScene(source,time,clip);
  if(!source.objects.some(o=>o.id==='weather.harbour'))return poses;
  return simulateScene(poses,time,profile as Parameters<typeof simulateScene>[2]);
}
