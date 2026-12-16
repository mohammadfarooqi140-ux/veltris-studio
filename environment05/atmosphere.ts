/** A directional daylight inspection mode. Real geometry depth in both passes;
 * not a baked background, hand-painted shadow or physically based final render. */
import {Matrix4,OrthographicCamera,Vector3} from 'three';
import {Stage,makeCamera} from '../viewport/stage';
import {Raster} from '../viewport/cpu';
import {png} from '../app/render';
import {settings,type District} from './core';
import type {Scene} from '../app/contracts';
export function coastalDaylight(scene:Scene,cameraId:string,width:number,height:number,options:District={}){
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<64||height<64||width*height>1400000||width>2200||height>2200)
   throw Error('Select an inspection view up to 1.4 megapixels');
 const stage=new Stage(),p=settings(options);
 try{
   stage.set(scene as Parameters<Stage['set']>[0]);
   const view=makeCamera(stage,width,height,'perspective',cameraId);
   const camera=view.camera,sun=stage.sun(),target=view.target.clone();
   const n=1152,r=Math.max(12,Math.min(29,camera.position.distanceTo(target)*.91));
   const lamp=new OrthographicCamera(-r,r,r,-r,.25,145);
   lamp.position.copy(target).addScaledVector(sun.direction,75);
   lamp.lookAt(target);lamp.updateMatrixWorld(true);lamp.updateProjectionMatrix();
   const lightRaster=new Raster(),primary=new Raster();
   lightRaster.render(stage,lamp,n,n);
   const map=lightRaster.depthView();
   const {pixels,triangles,drawCalls}=primary.render(stage,camera,width,height);
   const depth=primary.depthView();
   const worldToLamp=new Matrix4().multiplyMatrices(lamp.projectionMatrix,lamp.matrixWorldInverse);
   const back=new Matrix4().multiplyMatrices(camera.matrixWorld,camera.projectionMatrixInverse);
   const v=new Vector3(),s=new Vector3(),fog=p.weather==='haze'?.026:p.weather==='overcast'?.015:.007;
   const ambient=p.weather==='overcast'?.11:.29;
   const haze=p.weather==='overcast'?[181,199,207]:[195,214,222];
   let shadowPixels=0;
   for(let y=0,k=0;y<height;y++)for(let x=0;x<width;x++,k++){
     if(depth[k]>=1)continue;
     v.set((x+.5)*2/width-1,1-(y+.5)*2/height,depth[k]).applyMatrix4(back);
     const distance=v.distanceTo(camera.position);
     s.copy(v).applyMatrix4(worldToLamp);
     const i=Math.floor((1+s.x)*.5*n),j=Math.floor((1-s.y)*.5*n);
     let shade=0;
     if(i>1&&j>1&&i<n-2&&j<n-2&&s.z<1&&s.z>-1){
      const z=s.z-(r/n)*.092;
      for(let b=-1;b<=1;b++)for(let a=-1;a<=1;a++)if(map[(j+b)*n+i+a]<z)shade+=(a?1:2)*(b?1:2);
      // Reject isolated grazing-angle surface acne before the filtered transition.
      shade=Math.max(0,shade-5)/11;
      if(shade>.5)shadowPixels++;
     }
     const tint=1-Math.exp(-fog*Math.max(0,distance-6));
     for(let band=0;band<3;band++){
       const src=pixels[4*k+band]*(1-shade*(ambient-.036*band));
       pixels[4*k+band]=src*(1-tint)+haze[band]*tint
     }
   }
   return {bytes:png(width,height,pixels),stats:{width,height,triangles,drawCalls,shadowPixels,shadowSize:n,fog,weather:p.weather}}
 }finally{stage.clear()}
}
