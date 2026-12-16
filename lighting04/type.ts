export function setup(W:number,H:number,data:Uint8Array){
function dot(x:number,y:number,c:number[]){data.set(c,4*(y*W+x))}
function rectangle(l:number,t:number,w:number,h:number,color:number[]){
  for(let y=t;y<t+h;y++)for(let x=l;x<l+w;x++)dot(x,y,color)
}
const nearBlack=[15,21,27,255],white=[246,247,245,255],warm=[230,169,99,255],blue=[129,209,231,255]
rectangle(0,0,W,H,nearBlack)
const glyphs:Record<string,number[]>={A:[14,17,17,31,17,17,17],B:[30,17,17,30,17,17,30],C:[15,16,16,16,16,16,15],D:[30,17,17,17,17,17,30],E:[31,16,16,30,16,16,31],F:[31,16,16,30,16,16,16],G:[15,16,16,23,17,17,15],H:[17,17,17,31,17,17,17],I:[14,4,4,4,4,4,14],J:[7,2,2,2,2,18,12],K:[17,18,20,24,20,18,17],L:[16,16,16,16,16,16,31],M:[17,27,21,17,17,17,17],N:[17,25,25,21,19,19,17],O:[14,17,17,17,17,17,14],P:[30,17,17,30,16,16,16],Q:[14,17,17,17,21,18,13],R:[30,17,17,30,20,18,17],S:[15,16,16,14,1,1,30],T:[31,4,4,4,4,4,4],U:[17,17,17,17,17,17,14],V:[17,17,17,17,10,10,4],W:[17,17,17,17,21,27,17],X:[17,17,10,4,10,17,17],Y:[17,17,10,4,4,4,4],Z:[31,1,2,4,8,16,31],' ':[],0:[14,17,19,21,25,17,14],3:[30,1,1,14,1,1,30],4:[2,6,10,18,31,2,2],'/':[1,1,2,4,8,16,16]}
function type(text:string,x:number,color:number[]){
  for(const ch of text){glyphs[ch].forEach((r,i)=>{for(let k=0;k<5;k++)if((r>>(4-k))&1)rectangle(x+k*2,16+i*2,2,2,color)})
    x+=13}
}

return {type,nearBlack,white,warm,blue}
}
