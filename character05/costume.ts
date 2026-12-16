import {sides,type Body,type Side,baseDigits,digits} from './anatomy';
import type {Vector as V} from '../app/contracts';
import {bump,mix,type Factory,type Row} from './surfaces';
export function costume(b:Body,make:Factory){
  const {build,muscles,footwear}=b.measures;
  const torso:Row[]=[
    [.96,.148,.116],[.984,.16,.12],[1.02,.162,.12],[1.061,.157,.117],[1.1,.154,.113],
    [1.17,.156,.116],[1.22,.164,.119],[1.263,.179,.123],[1.312,.19,.126],[1.36,.2,.125],
    [1.403,.206,.114],[1.434,.207,.094],[1.455,.181,.079],[1.479,.104,.062],[1.491,.061,.051]
  ];
  make('waistcoat','indigo','torso').loft(torso,24,([x,y,z],a)=>{
    // Sternum valley, scapulae, displaced ribs and shallow folds in the heavy wool.
    z+=bump(y-1.33,.07)*Math.max(0,Math.sin(a))*(.012+.01*muscles.pectorals)*bump(Math.abs(x)-.092,.055);
    z-=bump(y-1.36,.065)*Math.max(0,-Math.sin(a))*.009*bump(Math.abs(x)-.091,.046);
    z+=.003*Math.sin(9*a+.3)*bump(y-1.119,.077)+.0022*Math.sin(a*3-73*y)*bump(y-1.162,.064)*Math.abs(Math.cos(a));
    return [x,y,z];
  });
  make('bib','linen','torso').loft([
    [1.225,.006,.006,0,.118],[1.25,.019,.011,0,.119],[1.313,.043,.014,0,.12],
    [1.365,.067,.019,0,.113],[1.414,.08,.019,0,.102],[1.454,.079,.019,0,.077],
    [1.477,.062,.019,0,.046],[1.483,.051,.015,0,.038]
  ],18);
  const welt=make('welt','piping','torso'),brass=make('fasteners','brass','torso');
  for(const d of [-1,1]){
    welt.sweep([[.005*d,1.045,.12],[.006*d,1.102,.116],[.006*d,1.18,.119],[.008*d,1.231,.123],
      [.046*d,1.32,.133],[.074*d,1.389,.119],[.089*d,1.433,.101],[.102*d,1.46,.069],
      [.101*d,1.472,.015],[.097*d,1.461,-.056]],[.003,.003,.003,.004,.005,.005,.005,.006,.006,.004],.94,7);
    for(let n=0;n<4;n++)brass.oval([d*(.034+.002*n),1.095+.045*n,.114+.0025*n],[.007,.007,.0045],8,4);
  }
  // Neck and clavicular transition between collar and lower jaw.
  make('neck','skin','neck').loft([[1.438,.097,.068],[1.475,.075,.067],[1.5,.059,.063],
    [1.53,.055,.058,0,-.005],[1.56,.056,.062,0,-.008],[1.597,.062,.054,0,-.011]],18,
    ([x,y,z],a)=>[x,y,z+.004*bump(y-1.522,.012)*Math.max(0,Math.sin(a))]);
  make('stock','neckcloth','torso').loft([[1.437,.067,.099],[1.449,.086,.116],
    [1.462,.091,.126],[1.47,.087,.113],[1.479,.079,.093],[1.487,.071,.079]],20,
    ([x,y,z],a)=>{const f=Math.max(0,Math.sin(a));return [x,y+.029-.066*f*f+.003*Math.sin(3*a),z+.02*Math.sqrt(f)+.018*Math.sin(f*Math.PI)]});
  const knot=make('knot','neckcloth','torso');
  knot.oval([.005,1.422,.139],[.025,.022,.017],12);
  knot.sweep([[.008,1.418,.14],[.013,1.388,.137],[.019,1.35,.141],[.031,1.334,.141]], [.012,.015,.016,.004],.24);
  knot.sweep([[-.006,1.418,.123],[-.018,1.388,.131],[-.023,1.366,.136]], [.01,.014,.004],.24);
  make('seat','canvas','pelvis').loft([[.848,.099,.074,0,-.006],[.867,.141,.101,0,-.008],
    [.892,.16,.12,0,-.009],[.918,.17,.125,0,-.007],[.959,.171,.122],[.99,.159,.117]],24,
    ([x,y,z],a)=>[x,y,z-.006*bump(Math.abs(x)-.077,.061)*Math.max(0,-Math.sin(a))]);
  const belt=make('cummerbund','sash','sash');
  belt.loft([[.964,.171,.126],[.975,.179,.132],[.984,.177,.132],[.991,.179,.133],[1.012,.176,.132],
    [1.02,.17,.13],[1.035,.176,.131],[1.049,.173,.128],[1.053,.17,.125]],24,
    ([x,y,z],a,j)=>[x,y+.011*Math.sin(1.18*j/9+2*a),z]);
  belt.oval([.119,1.016,.115],[.039,.041,.027],12);
  const sash:Row[]=Array.from({length:11},(_,i)=>{
    const t=i*.1;
    return [1.039-.263*t,.03+.005*Math.sin(t*3),.005,.121+.019*t+.009*Math.sin(t*5.5),.111+.034*t+.019*Math.sin(t*3.14)];
  });
  // Flat binding at each hem: carrying the full crosswise corrugation to
  // the ends made their narrow perimeter concave. The old fan folded back
  // through its own cap. Ease the ripple to zero at both bound edges.
  make('tail','sash','sash').loft(sash,12,([x,y,z],a,j)=>[
    x,y+.012*Math.cos(a)*j/10,z+.003*Math.sin(3*a)*Math.sin(Math.PI*j/10)
  ]);
  for(const s of sides){
    const d=s==='L'?1:-1;
    const limb=(key:string,mat:string,region:string)=>make(key+s,mat,region,s);
    const leg:Row[]=[
      [.106,.054,.054,.105],[.16,.059,.056,.105],[.182,.062,.065,.105],[.21,.069,.068,.105],
      [.285,.071,.074,.105,-.012],[.349,.073,.076,.105,-.014],[.404,.066,.07,.105,-.006],
      [.452,.065,.066,.105,.006],[.482,.068,.071,.105,.014],[.505,.075,.076,.105,.021],
      [.526,.075,.076,.105,.019],[.55,.075,.073,.104,.012],[.594,.077,.078,.103,.009],
      [.68,.085,.092,.101,.007],[.754,.092,.101,.099,.005],[.812,.095,.108,.097,.002],
      [.862,.097,.116,.095,-.002],[.904,.094,.117,.094,-.004],[.953,.088,.103,.094],[.985,.069,.077,.091]
    ];
    limb('trousers','canvas','leg').loft(leg,16,([x,y,z],a,j)=>{
      const r=Math.cos(a),f=Math.sin(a);
      const q=bump(y-.721,.133)*(muscles.quadriceps*.009+.004);
      const c=bump(y-.333,.074)*(muscles.calf*.008+.009);
      const fold=.004*Math.sin(5*a+j*.59)*(bump(y-.526,.062)+bump(y-.182,.054));
      return [d*(x+r*fold+.52*q*Math.max(r,0)),y+.003*Math.sin(4*a)*bump(y-.5,.05),
        z+f*(fold+(f<0?c:q+.009*bump(y-.503,.029)))];
    });
    limb('hem','turnup','leg').loft([[.123,.064,.064,.105*d],[.129,.07,.071,.105*d],
      [.153,.069,.067,.105*d],[.165,.072,.072,.105*d],[.172,.067,.068,.105*d]],14);
    feet(s,d,footwear,make);
    const arm:Row[]=[
      [1.135,.055,.053,.261,-.015],[1.166,.064,.066,.257,-.012],[1.185,.069,.072,.254,-.012],
      [1.196,.066,.068,.251,-.012],[1.208,.071,.072,.248,-.012],[1.227,.069,.073,.245,-.011],
      [1.265,.067,.073,.24,-.01],[1.318,.071,.076,.226,-.006],[1.375,.078,.085,.215,-.003],
      [1.421,.079,.084,.201],[1.451,.064,.068,.196],[1.474,.036,.039,.18],[1.479,.017,.019,.17]
    ];
    limb('sleeve','linen','arm').loft(arm,16,([x,y,z],a,j)=>{
      // The roll gathers the loose linen. Taper both ripple and the oblique
      // wrinkle to zero at each binding to keep the cap fan convex.
      const gather=Math.sin(Math.PI*j/(arm.length-1));
      const fold=.0045*Math.sin(a*5+.3*j)+.0035*Math.sin(3*a-71*y)*bump(y-1.201,.04);
      const r=(muscles.deltoid*.009+build*.006)*bump(y-1.371,.085)+fold*gather;
      return [d*(x+r*Math.cos(a)),y+.005*gather*bump(y-1.2,.041)*Math.cos(2*a+.2*j),z+r*Math.sin(a)];
    });
    limb('roll','cuff','armRoll').loft([[1.122,.056,.056,.263*d,-.016],[1.129,.066,.067,.262*d,-.015],
      [1.14,.069,.072,.261*d,-.015],[1.146,.068,.071,.26*d,-.015],[1.15,.063,.067,.259*d,-.014],
      [1.155,.069,.072,.258*d,-.013],[1.161,.072,.075,.257*d,-.013],
      [1.179,.069,.072,.254*d,-.012],[1.189,.064,.065,.252*d,-.011]],16,
      ([x,y,z],a)=>[x,y+.004*Math.cos(3*a),z]);
    limb('forearm','skin','arm').loft([[.86,.022,.024,.286,.041],[.88,.027,.031,.285,.04],[.905,.027,.031,.283,.034],
      [.94,.031,.035,.28,.026],[.991,.037,.042,.275,.011],[1.041,.046,.049,.27,0],[1.079,.046,.052,.266,-.012],
      [1.108,.047,.048,.265,-.017],[1.125,.048,.046,.263,-.018],[1.146,.05,.047,.261,-.015],[1.18,.048,.044,.257,-.013]],14,
      ([x,y,z],a)=>{const r=(muscles.forearm*.007+.004*build)*bump(y-1.052,.061);
        return [d*(x+r*Math.cos(a)),y,z+r*Math.sin(a)-.009*bump(y-1.124,.021)*Math.max(0,-Math.sin(a))]});
    hand(s,d,make);
  }
}

function hand(s:Side,d:number,make:Factory){
  // Flexor pad projects toward torso; proximal to distal breadth follows MCP, PIP and DIP joints.
  const palm=make('palm'+s,'skin','hand',s);
  palm.loft([[.783,.012,.036,.277,.057],[.798,.021,.045,.281,.056],[.81,.022,.046,.283,.055],
    [.834,.026,.043,.283,.053],[.853,.024,.038,.283,.047],[.868,.023,.032,.285,.044],
    [.889,.024,.026,.285,.038]],24,([x,y,z],a)=>{
    // Integrate dorsal knuckles/tendons into the palm itself. Loose sweeps
    // can read as floating lines in motion, especially near the fifth MCP.
    const dorsal=Math.max(0,Math.cos(a))**2;
    const ridges=baseDigits.slice(1).reduce((sum,[,fy,fz])=>{
      const ray=.05+(fz-.05)*mix(1,.52,Math.min(1,Math.max(0,(y-.797)/.079)));
      return sum+bump(z-ray,.0065)*(.0035*bump(y-fy,.012)+.0017*bump(y-.831,.025));
    },0);
    return [(x+dorsal*ridges)*d,y,z+.004*Math.sin(2*a)];
  });
  palm.oval([.269*d,.832,.076],[.015,.026,.019],9);
  digits.forEach((key,i)=>{
    const [x,y,z,x1,y1,z1,r]=baseDigits[i],thumb=i===0;
    const path:V[]=[0,.22,.39,.49,.66,.79,.9,.97,1].map(t=>{
      const bend=Math.sin(Math.PI*t);
      return [d*(mix(x,x1,t)+bend*(thumb?-.003:.008)),mix(y+.006,y1,t),mix(z,z1,t)+bend*(thumb?.006:.001)];
    });
    const finger=make(key+s,'skin',key,s);
    finger.sweep(path,[.99,1,.9,.96,.85,.86,.78,.57,.25].map(f=>f*r),1,8);
    if(!thumb){
      // Shallow proximal and distal interphalangeal pads. The volar
      // line is invariant, including the tapered pad at the fingertip.
      // Sweep vertices are already transformed. Measure in the same
      // stature and shoulder space, including on a non-neutral body.
      const scale=finger.body.measures.height/1.75;
      for(let j=0;j<finger.v.length;j++){
        const k=Math.floor(j/8),p=finger.v[j];
        const outer=d*(p[0]-finger.body.armX(path[k][0])*scale)/(r*scale);
        if(outer>0)p[0]+=scale*d*outer*outer*(k===3?.0018:k===5?.0011:0);
      }
    }
  });
}
function feet(s:Side,d:number,style:'shoes'|'bare',make:Factory){
  const shoe=style==='shoes';
  const body=make('instep'+s,shoe?'leather':'skin','boot',s);
  const detail=make('sole'+s,shoe?'welt':'skin','boot',s);
  // Broader at toes and under ball than heel; asymmetrical medial arch and metatarsal slope.
  const shape=([x,y,z]:V,a:number):V=>{
    const t=Math.sin(a);
    // Keep both sole caps convex. The arch belongs in the waist, not
    // the triangulated floor contact patch or instep hem.
    const width=1+.15*t-(shoe?.078*bump(y-.065,.023):.09)*bump(z-.006,.028);
    const q=x*width-.003*t*(t+1);
    return [d*(.105+q),y+(shoe||q>=0?0:.022*bump(z-.007,.045)*Math.min(1,Math.abs(q)/.025)),z];
  };
  if(shoe){
    detail.loft([[0,.049,.131,0,.054],[.006,.053,.134,0,.054],[.018,.054,.134,0,.054],
      [.022,.052,.132,0,.054]],20,shape);
    body.loft([[.019,.05,.13,0,.054],[.032,.053,.133,0,.054],[.05,.052,.128,0,.054],
      [.062,.051,.116,0,.046],[.073,.049,.091,0,.026],[.088,.048,.069,0,.008],
      [.117,.047,.055],[.15,.049,.056],[.16,.046,.051]],20,shape);
    for(let i=0;i<3;i++){
      const z=.069+i*.011,y=.09-i*.0042;
      detail.sweep([[.081*d,y-.005,z],[.105*d,y,z],[.129*d,y-.005,z]],[.002,.0025,.002],.84,6);
    }
  }else{
    body.loft([[0,.043,.106,0,.036],[.008,.047,.112,0,.036],[.035,.047,.11,0,.036],
      [.054,.043,.096,0,.027],[.078,.037,.063],[.107,.033,.047],[.158,.039,.042]],18,shape);
    for(let i=0;i<5;i++){
      const x=.063+.021*i,h=.016-i*.0014;
      detail.oval([x*d,h,.154-i*.004],[.013-i*.001,h,.033-i*.003],8,5);
    }
  }
}
