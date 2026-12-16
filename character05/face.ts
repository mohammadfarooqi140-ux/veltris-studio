import type {Vector as V} from '../app/contracts';
import {sides,type Body} from './anatomy';
import {bump,mix,type Factory,type Surface,type Row,tau} from './surfaces';
/** Partial globe shells, not painted-on eyelashes. Positive local X closes the upper lid.
 * The horizontal elliptical cross section thins at both canthi. */
function eyelid(g:Surface,d:number,upper:boolean){
  g.loft(Array.from({length:13},(_,j)=>[j,.01,.01] as Row),16,(_,a,j)=>{
    const lateral=(j-6)/6, longitude=lateral*1.31;
    const r=(upper?.0157:.015)+.00066*Math.sin(a);
    const low=(upper?.29:.38)*(1-lateral*lateral)+.024;
    const elevation=(upper?1:-1)*mix(low,upper?1.86:1.455,(1+Math.cos(a))/2);
    const x=d*(.033+r*Math.sin(longitude));
    return [x,1.627+r*Math.cos(longitude)*Math.sin(elevation),.09+r*Math.cos(longitude)*Math.cos(elevation)];
  });
}
export function portrait(b:Body,make:Factory){
  const {identity:i,facialHair}=b.measures;
  // Independent cranial, mandible and nasal volumes. Profile stations bracket mobile landmarks.
  const skull=make('face','skin','head');
  skull.loft([
    [1.525,.033,.04,0,.033],[1.538,.060,.07,0,.024],[1.549,.063,.079,0,.02],
    [1.558,.064,.083,0,.017],[1.568,.067,.089,0,.013],[1.583,.071,.095,0,.009],
    [1.595,.074,.101,0,.006],[1.606,.078,.105,0,.003],[1.612,.079,.106,0,.0025],[1.617,.079,.106,0,.002],[1.621,.079,.107,0,.001],
    [1.627,.079,.108,0,0],[1.633,.0795,.1085,0,0],[1.637,.08,.109,0,0],[1.645,.08,.111,0,-.001],
    [1.655,.081,.11,0,-.001],[1.67,.082,.109,0,-.003],[1.687,.081,.104,0,-.006],
    [1.708,.072,.093,0,-.008],[1.724,.059,.078,0,-.009],[1.737,.042,.061,0,-.009],
    [1.746,.022,.034,0,-.009],[1.75,.009,.014,0,-.009]
  ],48,([x,y,z],a)=>{
    const f=Math.max(0,Math.sin(a)),side=Math.abs(x);
    const socket=bump(side-.033,.016)*bump(y-1.627,.009);
    const rim=bump(side-.047,.014)*bump(y-1.627,.019);
    const cheek=bump(side-.048,.023)*bump(y-1.604,.017);
    const philtrum=bump(x,.009)*bump(y-1.573,.008);
    const cheekFold=bump(side-(.019+.52*(1.589-y)),.006)*bump(y-1.575,.016);
    const superciliary=bump(side-.032,.025)*bump(y-1.646,.009);
    const orbit=bump(side-.032,.016)*bump(y-1.614,.005);
    const bridge=bump(x,.011)*bump(y-1.621,.028);
    return [x*(1+.08*i*bump(y-1.56,.048)),y,z+f*(-.006*socket+.010*rim+.01*cheek-.002*philtrum+.003*i*cheek
      +.0034*superciliary-.0015*orbit-.0019*cheekFold+.004*bridge)];
  });
  const jaw=make('chin','skin','jaw');
  jaw.loft([[1.509,.017,.027,0,.045],[1.514,.032,.046,0,.042],[1.522,.049,.061,0,.034],
    [1.532,.059,.071,0,.027],[1.542,.06,.075,0,.024],[1.551,.061,.076,0,.02],
    [1.559,.058,.074,0,.02],[1.576,.044,.056,0,.008]],22,
    ([x,y,z])=>[x*(1+.1*i),y,z+.003*bump(y-1.529,.01)*bump(x,.022)]);
  const nose=make('bridge','skin','head');
  nose.loft([[1.578,.006,.005,0,.107],[1.582,.014,.011,0,.11],[1.588,.016,.017,0,.111],
    [1.594,.014,.02,0,.112],[1.602,.011,.018,0,.11],[1.616,.009,.015,0,.104],
    [1.636,.009,.013,0,.1],[1.649,.012,.009,0,.098]],14,([x,y,z])=>
      [x*(1-.125*i),y,z+.006*i*bump(y-1.596,.018)]);
  const shadow=make('features','shadow','head');
  const hair=make('curls','hair','head');
  const upper=make('cupid','lip','upperLip');
  const moustache=facialHair==='moustache'?make('moustache','hair','upperLip'):undefined;
  make('lower','lip','lowerLip').oval([0,1.554,.101],[.024,.006,.007],16);
  make('mouth','shadow','jaw').oval([0,1.559,.102],[.026,.003,.008],16);
  for(const side of sides){
    const d=side==='L'?1:-1;
    skull.oval([d*.078,1.607,.002],[.015,.033,.022],12,7,([x,y,z])=>[x,y,z-(y-1.607)*.24]);
    nose.oval([d*.012,1.586,.109],[.008,.007,.009],10);
    shadow.oval([d*.01,1.582,.116],[.004,.002,.004],8,4);
    shadow.oval([d*.087,1.606,.011],[.004,.018,.008],10,6);
    // Outer helix continues to the lobe around the darker concha.
    skull.sweep([[d*.087,1.592,.01],[d*.091,1.604,.013],[d*.093,1.617,.012],
      [d*.09,1.629,.003],[d*.084,1.632,-.004],[d*.08,1.628,-.004]],
      [.002,.0026,.0034,.0035,.003,.002],.89,8);
    make('corner'+side,'lip','lip',side).oval([d*.023,1.559,.096],[.005,.003,.006],8,4);
    upper.sweep([[-d*.001,1.562,.107],[d*.009,1.564,.105],[d*.018,1.562,.102],[d*.025,1.559,.096]],
      [.002,.004,.003,.001],1.28);
    moustache?.sweep([[-d*.001,1.574,.109],[d*.009,1.575,.108],[d*.021,1.57,.105],
      [d*.03,1.563,.097],[d*.036,1.55,.091],[d*.041,1.548,.084]], [.003,.007,.008,.007,.005,.001],.88,9);
    const globe=make('sclera'+side,'ivory','eye',side);
    globe.oval([d*.033,1.627,.09],[.014,.014,.014],16,10);
    globe.oval([d*.031,1.629,.1047],[.0011,.0011,.0006],6,4);
    make('iris'+side,'iris','eye',side).oval([d*.033,1.627,.103],[.0065,.0065,.0014],12,7);
    make('pupil'+side,'pupil','eye',side).oval([d*.033,1.627,.1042],[.0031,.0031,.0006],10,6);
    eyelid(make('lid'+side,'skin','lid',side),d,true);
    eyelid(skull,d,false);
    const brow=make('brow'+side,'hair','brow',side);
    const lift=side==='L'?.002:0;
    brow.sweep([[d*.012,1.646,.107],[d*.024,1.649,.105],[d*.037,1.652+lift,.099],
      [d*.048,1.652+lift,.089],[d*.058,1.646,.077]], [.002,.0049,.005,.004,.0012],.88);
    for(let j=0;j<5;j++){
      const z=.05-.034*j;
      hair.oval([d*(.069-.005*j),1.649-.005*j,z],[.014+.003*j,.03+.004*j,.028],9);
    }
    hair.sweep([[d*.073,1.648,.043],[d*.078,1.626,.038],[d*.076,1.609,.036],
      [d*.071,1.595,.034]],[.016,.01,.009,.004],.84,8);
  }
  hair.oval([0,1.64,-.075],[.077,.086,.055],16,8);
  for(let j=-2;j<=2;j++)hair.oval([j*.023,1.587+Math.abs(j)*.007,-.081],[.023,.033,.029],10,6);
  // Soft knitted cap pitched to port, with the excess crown folded behind one temple.
  const cap=make('berretto','sash','head');
  cap.loft([[1.666,.088,.114,0,-.004],[1.676,.094,.119,0,-.005],[1.698,.097,.12,.005,-.012],
    [1.72,.093,.112,.013,-.019],[1.741,.085,.098,.021,-.029],[1.754,.067,.072,.034,-.04],
    [1.76,.029,.036,.052,-.045]],22,([x,y,z],a,j)=>[x+.003*Math.sin(Math.PI*j/6)*Math.cos(6*a+j*.2),y+.064*x,z]);
  cap.sweep([[.044,1.728,-.06],[.076,1.711,-.087],[.089,1.688,-.094],[.092,1.659,-.088],
    [.091,1.63,-.078],[.083,1.614,-.063]],[.036,.037,.032,.022,.014,.004],1.16,12);
  make('band','carmine','head').loft([[1.66,.09,.117,0,-.004],[1.667,.097,.122,0,-.004],
    [1.677,.098,.122,0,-.004],[1.69,.096,.122,0,-.004],[1.693,.094,.121,0,-.004]],22,
    ([x,y,z],a)=>[x,y+.116*x-.005*Math.max(0,-Math.sin(a)),z]);
  const hoop:V[]=Array.from({length:15},(_,j)=>[.083+.009*Math.cos(tau*j/14),1.576+.012*Math.sin(tau*j/14),.01]);
  make('hoop','brass','head').sweep(hoop,hoop.map(()=>.0016),1,6);
}
