import {existsSync,mkdirSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {randomBytes} from 'node:crypto';
import {parseArgs} from 'node:util';
import {Broker,failure} from './broker';
import {checkHost,checkToken,ensure,Fault,stem} from './guard';

export const root=resolve(import.meta.dir,'..');
const protections={
  'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
  'Referrer-Policy':'no-referrer','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
  'X-Frame-Options':'DENY','Cross-Origin-Resource-Policy':'same-origin',
  'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
const json=(body:unknown,status=200)=>Response.json(body,{status,headers:protections});
const fail=(code:string,message:string,status:number)=>json(failure(new Fault(code,message)),status);

export async function start(opts:{port?:number;project?:string;cpu?:boolean;browser?:boolean}={}) {
  const broker=new Broker(root);
  try {
    const ping=await broker.run({id:1,op:'ping'});
    ensure(ping.ok,ping.error?.message??'Engine unavailable');
    if(opts.project) {
      const name=stem(opts.project);
      const opened=await broker.run({id:2,op:'open_project',args:{name}});
      ensure(opened.ok,opened.error?.message??'Project failed to open');
    }
    let bundle:Blob|undefined;
    if(opts.browser!==false) {
      const build=await Bun.build({entrypoints:[join(import.meta.dir,'client.ts')],target:'browser',minify:true,define:{'process.env.NODE_ENV':'"production"'}});
      if(!build.success)throw new Error(build.logs.map(l=>l.message).join('\n'));
      bundle=build.outputs[0];
    }
    const staticFiles=new Map<string,[Blob,string]>([
      ['/',[Bun.file(join(import.meta.dir,'index.html')),'text/html; charset=utf-8']],
      ['/studio.css',[Bun.file(join(import.meta.dir,'studio.css')),'text/css; charset=utf-8']]
    ]);
    if(bundle)staticFiles.set('/studio.js',[bundle,'text/javascript; charset=utf-8']);
    const token=randomBytes(32).toString('hex');
    const server=Bun.serve({
      hostname:'127.0.0.1',port:opts.port??0,development:false,maxRequestBodySize:8*1024*1024,idleTimeout:90,
      async fetch(req,s) {
        if(!checkHost(req,'127.0.0.1:'+s.port))return fail('origin','Local application only',403);
        const path=new URL(req.url).pathname;
        const asset=staticFiles.get(path);
        if(asset&&req.method==='GET'&&bundle)
          return new Response(asset[0],{headers:{...protections,'Content-Type':asset[1]}});
        if(!checkToken(req,token))return fail('session','Open the link from your current Studio session.',401);
        try {
          if(req.method==='GET'&&path==='/api/status')return json({...broker.status(),cpuOnly:!!opts.cpu});
          if(req.method==='GET'&&path==='/api/projects')return json(broker.files.list());
          if(req.method==='POST'&&path==='/api/command') {
            if(req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')return fail('content_type','Expected application/json',415);
            let body;
            try{body=await req.json();}catch{return fail('bad_json','Expected valid JSON',400);}
            return json(await broker.run(body));
          }
          return fail('not_found','No matching local endpoint',404);
        }catch(e){return json(failure(e),500);}
      },
      error(){return fail('unexpected','Unexpected broker failure',500);}
    });
    return {url:'http://127.0.0.1:'+server.port,token,pid:process.pid,close:()=>{server.stop(true);broker.close();}};
  }catch(error){broker.close();throw error;}
}

function launcher(url:string,cpu:boolean) {
  const roots=[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter((p):p is string=>Boolean(p));
  const browser=process.env.VELTRIS_CHROME||roots.flatMap(p=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].map(c=>join(p,c))).find(existsSync);
  if(!browser)throw new Error('Chrome/Edge not found; run --headless to open in your local browser.');
  const dir=join(root,'.veltris','browser');
  mkdirSync(dir,{recursive:true});ensure(realpathSync(dir)===dir,'Unexpected browser profile location');
  return Bun.spawn([browser,'--user-data-dir='+dir,'--no-first-run','--no-default-browser-check',
    '--disable-background-networking','--disable-sync','--disable-extensions','--disable-component-update','--renderer-process-limit=2',
    '--window-size=1350,820',cpu?'--disable-gpu':'--force-low-power-gpu','--app='+url],
    {cwd:root,stdout:'ignore',stderr:'ignore',stdin:'ignore'});
}
async function main() {
  const {values}=parseArgs({args:Bun.argv.slice(2),options:{
    port:{type:'string'},project:{type:'string'},headless:{type:'boolean'},cpu:{type:'boolean'},'api-only':{type:'boolean'}
  }});
  const port=Number(values.port??0);
  ensure(Number.isInteger(port)&&(port===0||port>=1024&&port<=65535),'Expected port 0 or 1024 through 65535');
  const app=await start({port,project:values.project,cpu:values.cpu,browser:!values['api-only']});
  const stop=()=>{app.close();process.exit(0);};
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
  if(values.headless||values['api-only']) {
    console.log(JSON.stringify({url:app.url,token:app.token,pid:app.pid}));
    return;
  }
  try {
    const child=launcher(app.url+'/#'+app.token,!!values.cpu);
    await child.exited;
  }finally{app.close();}
}
if(import.meta.main)main().catch(error=>{console.error('Veltris Studio: '+error.message);process.exit(1);});
