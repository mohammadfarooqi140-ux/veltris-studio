import {ensure} from './guard';
/** Deliberately limited OBJ subset: indexed polygon surfaces only. File directives never fetch dependencies. */
export function parseObj(source:string) {
  ensure(typeof source==='string'&&source.length<=4*1024*1024,'Expected an OBJ under 4 MiB');
  const vertices:number[][]=[],faces:number[][]=[];
  let corners=0;
  for(const [i,raw] of source.split(/\r?\n/).entries()) {
    const [type,...values]=raw.split('#',1)[0].trim().split(/\s+/);
    const where=' at OBJ line '+(i+1);
    if(type==='v') {
      ensure(values.length===3&&values.every(x=>Number.isFinite(Number(x))&&Math.abs(Number(x))<1e7),'Expected three finite coordinates'+where);
      ensure(vertices.length<80000,'OBJ exceeds 80,000 vertices');
      vertices.push(values.map(Number));
    }else if(type==='f') {
      ensure(values.length>=3&&values.length<=128,'Expected 3 to 128 corners'+where);
      corners+=values.length; ensure(corners<=256000,'OBJ exceeds 256,000 corners');
      const face=values.map(v=>{
        const text=v.split('/',1)[0];
        ensure(/^-?[1-9]\d*$/.test(text),'Invalid index'+where);
        const n=Number(text), index=n<0?vertices.length+n:n-1;
        ensure(index>=0&&index<vertices.length,'Missing vertex'+where);
        return index;
      });
      ensure(new Set(face).size===face.length,'Repeated vertex in face'+where);
      faces.push(face);
    }else if(type&&!['vn','vt','o','g','s','mtllib','usemtl'].includes(type)){
      throw new Error('Unsupported OBJ directive: '+type+where);
    }
  }
  ensure(vertices.length>=3&&faces.length>0,'OBJ has no polygonal surface');
  return {vertices,faces};
}
