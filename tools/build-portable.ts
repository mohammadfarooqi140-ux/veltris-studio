/** Private release builder; build this checkout's native core and lockfile deps first. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync,
  realpathSync, statSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

const project = resolve(import.meta.dir,"..");
const run = dirname(project);
const options = process.argv.slice(2);
const requiredOptions = ["--bun","--bun-sha256","--notices","--out"];
if(process.platform!=="win32" || process.arch!=="x64") throw Error("Build this candidate on Windows x64.");
function arg(name:string):string {
  const i=options.indexOf(name);
  if(i<0 || !options[i+1] || options.indexOf(name,i+1)>=0) throw Error("Supply one "+name);
  return options[i+1]!;
}
if(options.length!==requiredOptions.length*2 || options.filter((_,i)=>i%2===0).some(x=>!requiredOptions.includes(x))) {
  throw Error("Usage: bun tools/build-portable.ts --bun EXE --bun-sha256 HASH --notices DIR --out PRIVATE_RELEASE_FIXTURE");
}
const bunExe = realpathSync(arg("--bun"));
const bunExpected = arg("--bun-sha256").toLowerCase();
const notices = realpathSync(arg("--notices"));
const out=resolve(arg("--out"));
const under=(candidate:string,directory:string)=>candidate.toLowerCase().startsWith(directory.toLowerCase()+sep);
if(!under(out,run)||under(out,project)) throw Error("Set --out to a sibling release fixture below the isolated run.");
const stage=join(out,"stage");
const version="0.1.0-alpha.1-p1rc1";
const engineRelease="0.1.0-alpha.1";
const target="windows-x64";
const archiveName="veltris-studio-"+version+"-"+target+".zip";
const archive=join(out,archiveName);
const json=JSON.stringify;
const encode=(value:unknown)=>json(value,null,2)+"\n";
const sha=(p:string)=>createHash("sha256").update(readFileSync(p)).digest("hex");
function runChecked(command:string,args:string[],cwd:string = project):string {
  const res=spawnSync(command,args,{cwd,encoding:"utf8",windowsHide:true,maxBuffer:8*1024*1024});
  if(res.status!==0) throw Error("Command failed ["+command+" "+args[0]+"]: "+(res.stderr||res.error||res.stdout||res.status));
  return res.stdout.trim();
}

expectBun();
function expectBun(){
  if(!/^[0-9a-f]{64}$/.test(bunExpected)||sha(bunExe)!==bunExpected) throw Error("Bun SHA-256 did not match trusted builder input.");
  if(runChecked(bunExe,["--version"])!=="1.4.5") throw Error("Expected Bun 1.4.5.");
}
const native=join(project,"core","target","release","veltris-core.exe");
const data=readFileSync(native);
for(const marker of [Buffer.from(project.toLowerCase()),Buffer.from(project.split(sep).join("/").toLowerCase())]){
 if(Buffer.from(data.toString("latin1").toLowerCase(),"latin1").includes(marker))throw Error("Native artifact embeds the absolute checkout path.");
}
function peImports(buffer:Buffer):string[] {
  if(buffer.readUInt16LE(0)!==0x5a4d) throw Error("Not PE");
  const a=buffer.readUInt32LE(0x3c);
  if(buffer.readUInt32LE(a)!==0x4550||buffer.readUInt16LE(a+4)!==0x8664||buffer.readUInt16LE(a+24)!==0x20b) throw Error("Expected x64 PE32+");
  const opt=a+24;
  const sect=opt+buffer.readUInt16LE(a+20);
  const count=buffer.readUInt16LE(a+6);
  const sections=Array.from({length:count},(_,i)=>{
    const s=sect+i*40;
    return {rva:buffer.readUInt32LE(s+12),file:buffer.readUInt32LE(s+20),raw:buffer.readUInt32LE(s+16)};
  });
  function offset(rva:number){
    const s=sections.find(s=>rva>=s.rva&&rva<s.rva+s.raw);
    if(!s)throw Error("Out-of-bounds PE import");
    return s.file+rva-s.rva;
  }
  const importRva=buffer.readUInt32LE(opt+120);
  if(!importRva)return [];
  const table=offset(importRva);
  const values:string[]=[];
  for(let i=0;i<256;i++){
    const record=table+i*20;
    const name=buffer.readUInt32LE(record+12);
    if(!name)return values.sort();
    const start=offset(name);
    const end=buffer.indexOf(0,start);
    if(end<0||end-start>255)throw Error("Invalid PE import name");
    values.push(buffer.toString("ascii",start,end).toLowerCase());
  }
  throw Error("Unexpected import table size");
}
const win=process.env.SystemRoot;
if(!win)throw Error("SystemRoot unavailable.");
const dependencies={bun:peImports(readFileSync(bunExe)),native:peImports(data)};
for(const dll of [...dependencies.bun,...dependencies.native]){
  if(!/^[a-z0-9_.-]+\.dll$/.test(dll))throw Error("Invalid DLL import "+dll);
  if(/^api-ms-win-|^ext-ms-win-/.test(dll))continue;
  if(/^(?:vcruntime|msvcp[0-9]|libgcc|libstdc|libwinpthread)/.test(dll)
      ||!existsSync(join(win,"System32",dll))) throw Error("Non-inbox or missing DLL: "+dll);
}
const exact = ["LICENSE","THIRD_PARTY_NOTICES.md","package.json","bun.lock","veltris.cmd",
  "examples/lantern-isle.ts","tools/portable-first.ts","tools/auto-plan.ts",
  "core/Cargo.lock","geometry/Cargo.lock","render04/Cargo.lock","core/DEPENDENCIES.json"];
const roots = new Set([
  "animation","app","art06","character05","cinema07","cinema08","compute","compute04","core06",
  "craft","delivery","environment05","geometry04","headless","inspection","intelligence","interop06",
  "lighting04","materials","materials04","modeling","motion05","motion06","output06","physics05",
  "refinement","render04","rig05","sculpt04","simulation","viewport","world","world05",
]);
const tracked=runChecked("git.exe",["-c","core.quotepath=false","ls-files","-z"]).split("\0");
const code=tracked.filter(p=>roots.has(p.split("/")[0]!)&&/\.(?:[cm]?[jt]s|json)$/.test(p)
  &&!/\.test\.|\.spec\.|(?:^|\/)(?:fixtures|evidence|tests?|target|node_modules|assets?)\//i.test(p));
const license=tracked.filter(p=>(p.startsWith("licenses/")&&/\.(?:txt|md)$/i.test(p)) || p.startsWith("core/licenses/"));
const fileMap=new Map<string,string>();
function add(path:string,source:string){
  if(!/^[a-zA-Z0-9._/-]+$/.test(path)||path.startsWith("/")||path.split("/").some(p=>p==="."||p===".."||!p)) throw Error("Unsafe archive path: "+path);
  if(fileMap.has(path.toLowerCase()))throw Error("Repeated or case ambiguous archive path: "+path);
  const st=lstatSync(source);
  if(!st.isFile()||st.isSymbolicLink())throw Error("Not an ordinary file: "+path);
  fileMap.set(path.toLowerCase(),source);
  fileOrder.push(path);
}
const fileOrder:string[]=[];
for(const p of new Set([...exact,...code,...license].filter(Boolean)))add(p,join(project,p));
add("runtime/bun.exe",bunExe);
add("bin/veltris-core.exe",native);
for(const n of ["Bun-LICENSE.md","LGPL-2.0.txt","LGPL-2.1.txt","Rust-COPYRIGHT.txt","Rust-LICENSE-APACHE.txt","Rust-LICENSE-MIT.txt","Runtime-Provenance.md"])add("licenses/"+n,join(notices,n));

const three=join(project,"node_modules","three");
const threeVersion=JSON.parse(readFileSync(join(three,"package.json"),"utf8")).version;
if(threeVersion!=="0.160.0")throw Error("three must match bun.lock (0.160.0).");
// This is the observed production import set; the addon dependencies are self-contained
// with three itself except GLTFLoader's BufferGeometryUtils import (included below).
for(const f of ["package.json","LICENSE","build/three.module.js",
  "examples/jsm/loaders/GLTFLoader.js","examples/jsm/utils/BufferGeometryUtils.js","examples/jsm/controls/OrbitControls.js"]){
  add("node_modules/three/"+f,join(three,f));
}
fileOrder.sort();
if(existsSync(stage)||existsSync(archive)||existsSync(join(out,"portable-release.pending.json"))||existsSync(join(out,"portable-release.json")))throw Error("Use a fresh release staging folder; existing artifacts are never overwritten.");
mkdirSync(stage,{recursive:true});
const files=fileOrder.map(path=>{
  const src=fileMap.get(path.toLowerCase())!;
  const dest=join(stage,path);
  if(!under(dest,stage))throw Error("Outside staging: "+path);
  if(!/\.(?:exe|dll)$/i.test(path)){
    const text=readFileSync(src,"utf8");
    if(/(?:[A-Z]:[\\\/](?:Users[\\\/][A-Za-z][^\\\/\r\n]+[\\\/](?:Downloads|AppData)|Veltris Productions)|(?:^|\/)\.env(?:$|\/))/im.test(text)){
      throw Error("Machine-specific path or environment file referenced in payload: "+path);
    }
  }
  mkdirSync(dirname(dest),{recursive:true});
  copyFileSync(src,dest);
  return {path,size:statSync(dest).size,sha256:sha(dest)};
});
const manifest=join(stage,"release-files.json");
writeFileSync(manifest,encode({schema:1,files}),{flag:"wx"});
writeFileSync(join(out,"package-allowlist.txt"),["release-files.json",...files.map(f=>f.path)].sort().join("\n")+"\n",{flag:"wx"});

// ZIP entries are regular files, sorted ordinally with fixed DOS timestamps.
const zipScript=join(out,"compress-release.ps1");
writeFileSync(zipScript,String.raw`param([string]$Root,[string]$Zip,[string]$List)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
$fs=[IO.File]::Open($Zip,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
try {
  $z=[IO.Compression.ZipArchive]::new($fs,[IO.Compression.ZipArchiveMode]::Create,$true)
  try {
    foreach($name in [IO.File]::ReadAllLines($List)) {
      if(!$name){continue}
      $p=[IO.Path]::Combine($Root,$name)
      $e=$z.CreateEntry($name,[IO.Compression.CompressionLevel]::Fastest)
      $e.LastWriteTime=[DateTimeOffset]::new(1980,1,1,0,0,0,[TimeSpan]::Zero)
      $sourceStream=[IO.File]::OpenRead($p)
      try { $destStream=$e.Open(); try { $sourceStream.CopyTo($destStream) } finally { $destStream.Dispose() } } finally { $sourceStream.Dispose() }
    }
  } finally { $z.Dispose() }
} finally { $fs.Dispose() }
`,{flag:"wx"});
const psQuote=(p:string)=>"'"+p.replaceAll("'","''")+"'";
const assembly=readFileSync(zipScript,"utf8");
runChecked(join(win,"System32","WindowsPowerShell","v1.0","powershell.exe"),
  ["-NoLogo","-NoProfile","-NonInteractive","-Command","& {\n"+assembly+"\n} "+
    [stage,archive,join(out,"package-allowlist.txt")].map(psQuote).join(" ")]);
const installedBytes=files.reduce((sum,f)=>sum+f.size,statSync(manifest).size);
const record={schema:1,product:"veltris-studio",version,engineRelease,target,
  launcher:"veltris.cmd",runtime:"runtime/bun.exe",nativeWorker:"bin/veltris-core.exe",
  manifestSha256:sha(manifest),asset:{name:archiveName,size:statSync(archive).size,sha256:sha(archive)}};
writeFileSync(join(out,"portable-release.pending.json"),encode(record),{flag:"wx"});
writeFileSync(join(out,"distribution-receipt.json"),encode({
  ...record,installedBytes,entries:1+files.length,dependencies,
  sourceHead:runChecked("git.exe",["rev-parse","HEAD"]),
  nativeSha256:sha(native),bunSha256:bunExpected,bunVersion:"1.4.5",threeVersion,
  licenses:files.filter(f=>f.path.startsWith("licenses/")),
  limitations:["Local fixture, not a public download.","No publisher signature asserted."],
}),{flag:"wx"});
console.log(encode({...record,installedBytes,entries:1+files.length}));
