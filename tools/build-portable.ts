/** Private release builder; build this checkout's native core and lockfile deps first. */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync,
  realpathSync, statSync, writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { requirePortablePlatform } from "./portable-platform";
import { ENGINE_RELEASE, RELEASE_VERSION } from "./release-identity";

const project = resolve(import.meta.dir,"..");
const run = dirname(project);
const options = process.argv.slice(2);
const requiredOptions = ["--bun","--bun-sha256","--notices","--out"];
const isWin = process.platform==="win32";
if(!((isWin||process.platform==="linux")&&process.arch==="x64"))
  throw Error("Build this candidate on Windows x64 or Linux x64.");
// Host descriptor contract (tools/portable-platform.ts): target, launcher, runtime,
// nativeWorker and archiveExtension must describe this host exactly; fail loud on drift
// rather than packaging a cross-platform mix.
const platform = requirePortablePlatform();
const expectedPlatform = isWin
  ? {target:"windows-x64",launcher:"veltris.cmd",runtime:"runtime/bun.exe",
     nativeWorker:"bin/veltris-core.exe",archiveExtension:".zip"}
  : {target:"linux-x64",launcher:"veltris",runtime:"runtime/bun",
     nativeWorker:"bin/veltris-core",archiveExtension:".tar.gz"};
for(const key of Object.keys(expectedPlatform) as (keyof typeof expectedPlatform)[]){
  if(platform[key]!==expectedPlatform[key])
    throw Error("Portable platform descriptor mismatch for "+key+": got "+platform[key]+
      ", expected "+expectedPlatform[key]+" on this host.");
}
const git = isWin ? "git.exe" : "git";
function arg(name:string):string {
  const i=options.indexOf(name);
  if(i<0 || !options[i+1] || options.indexOf(name,i+1)>=0) throw Error("Supply one "+name);
  return options[i+1]!;
}
if(options.length!==requiredOptions.length*2 || options.filter((_,i)=>i%2===0).some(x=>!requiredOptions.includes(x))) {
  throw Error("Usage: bun tools/build-portable.ts --bun BINARY --bun-sha256 HASH --notices DIR --out PRIVATE_RELEASE_FIXTURE");
}
const bunExe = realpathSync(arg("--bun"));
const bunExpected = arg("--bun-sha256").toLowerCase();
const notices = realpathSync(arg("--notices"));
const out=resolve(arg("--out"));
// Windows paths compare case-insensitively; Linux paths are case-sensitive.
const under=(candidate:string,directory:string)=>isWin
  ? candidate.toLowerCase().startsWith(directory.toLowerCase()+sep)
  : candidate.startsWith(directory+sep);
if(!under(out,run)||under(out,project)) throw Error("Set --out to a sibling release fixture below the isolated run.");
const stage=join(out,"stage");
// Release identity comes from tools/release-identity.ts (alpha.5). The
// env override exists only so CI states the identity explicitly; it must
// agree with the single source of truth or the build fails closed --
// a portable archive must never carry a version the engine does not.
const version=process.env.VELTRIS_PORTABLE_VERSION||RELEASE_VERSION;
if(version!==RELEASE_VERSION) throw Error("VELTRIS_PORTABLE_VERSION "+version+" does not match release identity "+RELEASE_VERSION+" (tools/release-identity.ts); bump both together.");
const engineRelease=ENGINE_RELEASE;
const target=platform.target;
const archiveName="veltris-studio-"+version+"-"+target+platform.archiveExtension;
const archive=join(out,archiveName);
const json=JSON.stringify;
const encode=(value:unknown)=>json(value,null,2)+"\n";
const sha=(p:string)=>createHash("sha256").update(readFileSync(p)).digest("hex");
function runChecked(command:string,args:string[],cwd:string = project):string {
  const res=spawnSync(command,args,{cwd,encoding:"utf8",windowsHide:true,maxBuffer:8*1024*1024});
  if(res.status!==0) throw Error("Command failed ["+command+" "+args[0]+"]: "+(res.stderr||res.error||res.stdout||res.status));
  return res.stdout.trim();
}

const bunVersion=expectBun();
function expectBun():string{
  if(!/^[0-9a-f]{64}$/.test(bunExpected)||sha(bunExe)!==bunExpected) throw Error("Bun SHA-256 did not match trusted builder input.");
  if(!isWin && !(lstatSync(bunExe).mode&0o111)) throw Error("Bun input is not an executable file.");
  const actual=runChecked(bunExe,["--version"]);
  const allowed=["1.4.5"]; // pinned on both platforms; no older runtime may ship
  if(!allowed.includes(actual)) throw Error("Expected Bun "+allowed.join(" or ")+", got "+actual+".");
  return actual;
}
const native=join(project,"core","target","release",platform.nativeName);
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
function elfCheck(buffer:Buffer,label:string){
  if(buffer.length<64||buffer[0]!==0x7f||buffer.toString("ascii",1,4)!=="ELF")
    throw Error(label+" is not an ELF executable.");
  if(buffer[4]!==2||buffer[5]!==1) throw Error(label+" is not a 64-bit little-endian ELF.");
  if(buffer.readUInt16LE(18)!==0x3e) throw Error(label+" is not an x86-64 ELF.");
}
// ldd audit: every resolved library must exist and live in a system library directory.
// The native core is held to the portable allowlist (libc/libm/libgcc_s/libstdc++/ld-linux);
// the Bun runtime is recorded in full but only rejected for missing or non-system libraries.
function lddDependencies(path:string,label:string,allowlist:boolean):string[]{
  const res=spawnSync("ldd",[path],{encoding:"utf8",maxBuffer:8*1024*1024});
  const text=(res.stdout||"")+(res.stderr||"");
  if(/not a dynamic executable/.test(text)) return [];
  if(res.status!==0&&!res.stdout)
    throw Error("ldd failed for "+label+": "+(res.stderr||res.error||res.status));
  const names:string[]=[];
  for(const line of text.split("\n").map(s=>s.trim()).filter(Boolean)){
    if(/=>\s*not found/.test(line)) throw Error("Missing shared library for "+label+": "+line);
    const m=line.match(/^(\S+)(?:\s+=>\s+(\S+))?(?:\s+\(0x[0-9a-fA-F]+\))?$/);
    if(!m) throw Error("Unparsed ldd line for "+label+": "+line);
    const soname=basename(m[1]!);
    if(soname==="linux-vdso.so.1"){ names.push(soname); continue; } // kernel-provided, no file
    const file=m[2]??m[1]!;
    if(!/^\/(?:usr\/)?lib(?:64)?\//.test(file))
      throw Error("Non-system shared library for "+label+": "+line);
    if(allowlist
        && !/^(?:libc|libm|libgcc_s|libstdc\+\+)\.so(?:\.\d+)*$/.test(soname)
        && !/^ld-linux(?:-x86-64)?\.so(?:\.\d+)*$/.test(soname))
      throw Error("Shared library outside the portable allowlist for "+label+": "+soname);
    names.push(soname);
  }
  return names.sort();
}
const win=process.env.SystemRoot;
if(isWin&&!win)throw Error("SystemRoot unavailable.");
let dependencies:{bun:string[];native:string[]};
if(isWin){
  dependencies={bun:peImports(readFileSync(bunExe)),native:peImports(data)};
  for(const dll of [...dependencies.bun,...dependencies.native]){
    if(!/^[a-z0-9_.-]+\.dll$/.test(dll))throw Error("Invalid DLL import "+dll);
    if(/^api-ms-win-|^ext-ms-win-/.test(dll))continue;
    if(/^(?:vcruntime|msvcp[0-9]|libgcc|libstdc|libwinpthread)/.test(dll)
        ||!existsSync(join(win!,"System32",dll))) throw Error("Non-inbox or missing DLL: "+dll);
  }
} else {
  elfCheck(data,"Native core");
  elfCheck(readFileSync(bunExe),"Bun runtime");
  dependencies={
    bun:lddDependencies(bunExe,"Bun runtime",false),
    native:lddDependencies(native,"Native core",true),
  };
}
const exact = ["LICENSE","THIRD_PARTY_NOTICES.md","package.json","bun.lock",platform.launcher,
  "examples/lantern-isle.ts",
  // Runtime dependencies of shipped modules that live outside the roots below
  // (alpha.3 fix 59d68e70, lost when alpha.5 branched from pre-fix 96a447f and
  // the snapshot upsert overwrote main's builder; restored for alpha.5):
  // examples/forms.mjs is imported by core06, environment05, motion05,
  // physics05, simulation and world; simulation/fixture.ts imports
  // examples/marseille.mjs, which in turn imports builder/brig/waterfront/
  // houses (and forms). app/server.ts serves app/index.html and app/studio.css
  // via Bun.file. The dependency-closure guard below fails the build if a
  // packaged module ever references a repo file that is not packaged.
  "examples/forms.mjs","examples/marseille.mjs","examples/builder.mjs",
  "examples/brig.mjs","examples/waterfront.mjs","examples/houses.mjs",
  "app/index.html","app/studio.css",
  "tools/portable-first.ts","tools/portable-platform.ts","tools/release-identity.ts","tools/auto-plan.ts",
  "core/Cargo.lock","geometry/Cargo.lock","render04/Cargo.lock","core/DEPENDENCIES.json",
  "docs/mcp-clients.md","docs/mcp.md","docs/mcp-architecture.md","docs/geometry-processing.md","docs/semantic-geometry.md","docs/modelling.md","docs/rendering-alpha7.md","animation08/README.md","cad09/README.md","efficiency/wasm/mesh-stats.wasm"];
const roots = new Set([
  // cinema07/cinema08/art06 dropped (alpha.5 RC): no module outside them
  // imports them (verified by import scan); ~434 KB of code payload.
  "animation","app","character05","compute","compute04","core06",
  "craft","delivery","environment05","geometry04","headless","inspection","intelligence","interop06","mcp",
  "efficiency","lighting04","materials","materials04","meshboolean","meshrepair","modeling","motion05","motion06","optimise","output06","physics05",
  "refinement","render04","render07","animation08","cad09","rig05","sculpt04","semantic","simulation","viewport","world","world05",
]);
const tracked=runChecked(git,["-c","core.quotepath=false","ls-files","-z"]).split("\0");
const code=tracked.filter(p=>roots.has(p.split("/")[0]!)&&/\.(?:[cm]?[jt]s|json)$/.test(p)
  &&!/\.test\.|\.spec\.|(?:^|\/)(?:fixtures|evidence|tests?|target|node_modules|assets?)\//i.test(p)
  &&!p.startsWith("cad09/examples/output/")
  &&!["mcp/demo.ts","mcp/compact-bench.ts","meshrepair/showcase.ts","optimise/evidence.ts","optimise/fixtures.ts","semantic/bench.ts","meshboolean/bench.ts","efficiency/bench.ts","render07/bench.ts","animation08/bench.ts","cad09/benchmark.ts"].includes(p));
const license=tracked.filter(p=>(p.startsWith("licenses/")&&/\.(?:txt|md)$/i.test(p)) || p.startsWith("core/licenses/"));
const fileMap=new Map<string,string>();
// Allowlist keys fold case only on Windows; Linux archive paths are case-sensitive,
// so paths differing only by case are distinct entries there.
const pathKey=(path:string)=>isWin?path.toLowerCase():path;
function add(path:string,source:string){
  if(!/^[a-zA-Z0-9._/-]+$/.test(path)||path.startsWith("/")||path.split("/").some(p=>p==="."||p===".."||!p)) throw Error("Unsafe archive path: "+path);
  if(fileMap.has(pathKey(path)))
    throw Error((isWin?"Repeated or case ambiguous":"Repeated")+" archive path: "+path);
  const st=lstatSync(source);
  if(!st.isFile()||st.isSymbolicLink())throw Error("Not an ordinary file: "+path);
  fileMap.set(pathKey(path),source);
  fileOrder.push(path);
}
const fileOrder:string[]=[];
for(const p of new Set([...exact,...code,...license].filter(Boolean)))add(p,join(project,p));
add(platform.runtime,bunExe);
add(platform.nativeWorker,native);
// Provenance must describe THIS platform and the pinned toolchain. A
// cross-platform notice (e.g. Windows text in a Linux archive) is a false
// redistribution record, so fail loud instead of packaging it.
{
  const provenance=readFileSync(join(notices,"Runtime-Provenance.md"),"utf8");
  const want=isWin
    ? {triple:/x86_64-pc-windows-(?:gnu|msvc)/,forbid:/x86_64-unknown-linux-gnu|Linux x64|linux-x64/i}
    : {triple:/x86_64-unknown-linux-gnu/,forbid:/x86_64-pc-windows-(?:gnu|msvc)|Windows x64|windows-x64/i};
  if(!/Bun 1\.4\.5/.test(provenance)||!/Rust 1\.90\.0/.test(provenance)
      ||!want.triple.test(provenance)||want.forbid.test(provenance))
    throw Error("Runtime-Provenance.md does not match this platform ("+target+
      ", Bun 1.4.5, Rust 1.90.0 "+(isWin?"x86_64-pc-windows-gnu":"x86_64-unknown-linux-gnu")+
      "); supply the platform-correct notice.");
}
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
// Dependency-closure guard: every relative import/export/dynamic-import/
// require, `new URL("./x", import.meta.url)` worker/entry reference and
// `Bun.file(join(import.meta.dir, "x"))` static file in a packaged module
// must resolve to another packaged file, and every bare specifier must be a
// node:/bun: builtin or land in the packaged node_modules subset. This is
// the alpha.3 guard (59d68e70) whose absence from the alpha.5 lineage
// shipped candidates without examples/forms.mjs (imported by eight packaged
// modules) and examples/marseille.mjs, breaking timed animation previews in
// the installed package while source tests stayed green. The sealed-archive
// regression test (tools/sealed-archive.test.ts) re-checks the built archive
// independently; this guard fails the build before an archive exists.
{
  const packaged=new Set(fileOrder.map(pathKey));
  const missing=new Map<string,string[]>();
  const note=(target:string,from:string)=>{
    const list=missing.get(target)??[];list.push(from);missing.set(target,list);
  };
  const resolveRef=(importer:string,spec:string):string|null=>{
    const base=join(dirname(importer),spec).split(sep).join("/");
    const candidates=[base,...[".ts",".tsx",".js",".mjs",".cjs",".json",".d.mts",".d.ts"].map(e=>base+e),
      ...[".ts",".js",".mjs"].map(e=>base+"/index"+e)];
    if(base.endsWith(".js"))candidates.push(base.slice(0,-3)+".ts",base.slice(0,-3)+".mjs");
    for(const c of candidates)if(existsSync(join(project,c))&&lstatSync(join(project,c)).isFile())return c;
    return null;
  };
  const refPatterns=[
    /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](\.[^"']+)["']/g,
    /new URL\(\s*["'](\.[^"']+)["']\s*,\s*import\.meta\.url\s*\)/g,
    /Bun\.file\(\s*join\(\s*import\.meta\.dir\s*,\s*["']([^"']+)["']\s*\)\s*\)/g,
  ];
  for(const path of fileOrder){
    if(!/\.(?:ts|js|mjs|cjs)$/.test(path)||path.startsWith("node_modules/"))continue;
    const text=readFileSync(fileMap.get(pathKey(path))!,"utf8");
    for(const pattern of refPatterns){
      for(const match of text.matchAll(pattern)){
        const spec=match[1]!.startsWith(".")?match[1]!:"./"+match[1]!;
        const target=resolveRef(path,spec);
        if(target&&!packaged.has(pathKey(target)))note(target,path);
      }
    }
    // Bare specifiers: node:/bun: builtins resolve in the bundled runtime;
    // anything else must land in the packaged node_modules subset ("three"
    // maps to its packaged build/addons; other packages are not packaged, so
    // a new bare dependency fails here until it is allowlisted deliberately).
    // The charset keeps `from "..."` inside prose/template strings out.
    for(const match of text.matchAll(/(?:from\s+|import\s*\(\s*|require\s*\(\s*)["']((?:@[\w.-]+\/)?[\w.-]+(?:\/[\w./-]*)?)["']/g)){
      const spec=match[1]!;
      if(spec.startsWith(".")||spec.startsWith("node:")||spec.startsWith("bun:"))continue;
      const target=spec==="three"?"node_modules/three/build/three.module.js"
        :spec.startsWith("three/")?"node_modules/three/"+spec.slice("three/".length).replace(/^addons\//,"examples/jsm/")
        :"node_modules/"+spec;
      if(!packaged.has(pathKey(target)))note(target,path);
    }
  }
  if(missing.size)throw Error("Packaged modules reference files outside the package allowlist:\n"+
    [...missing.entries()].sort().map(([t,from])=>"  "+t+" <- "+[...new Set(from)].sort().join(", ")).join("\n"));
}
fileOrder.sort();
if(existsSync(stage)||existsSync(archive)||existsSync(join(out,"portable-release.pending.json"))||existsSync(join(out,"portable-release.json")))throw Error("Use a fresh release staging folder; existing artifacts are never overwritten.");
mkdirSync(stage,{recursive:true});
const executable=[platform.launcher,platform.runtime,platform.nativeWorker].sort();
const files=fileOrder.map(path=>{
  const src=fileMap.get(pathKey(path))!;
  const dest=join(stage,path);
  if(!under(dest,stage))throw Error("Outside staging: "+path);
  if(path!==platform.runtime&&path!==platform.nativeWorker&&!/\.(?:exe|dll)$/i.test(path)){
    const text=readFileSync(src,"utf8");
    if(/(?:[A-Z]:[\\\/](?:Users[\\\/][A-Za-z][^\\\/\r\n]+[\\\/](?:Downloads|AppData)|Veltris Productions)|(?:^|\/)\.env(?:$|\/))/im.test(text)
        || (!isWin&&text.includes(project))){
      throw Error("Machine-specific path or environment file referenced in payload: "+path);
    }
  }
  mkdirSync(dirname(dest),{recursive:true});
  copyFileSync(src,dest);
  if(!isWin&&executable.includes(path))chmodSync(dest,0o755);
  return {path,size:statSync(dest).size,sha256:sha(dest)};
});
const manifest=join(stage,"release-files.json");
writeFileSync(manifest,encode({schema:1,files,executable}),{flag:"wx"});
writeFileSync(join(out,"package-allowlist.txt"),["release-files.json",...files.map(f=>f.path)].sort().join("\n")+"\n",{flag:"wx"});

if(isWin){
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
      $e=$z.CreateEntry($name,[IO.Compression.CompressionLevel]::Optimal)
      $e.LastWriteTime=[DateTimeOffset]::new(1980,1,1,0,0,0,[TimeSpan]::Zero)
      $sourceStream=[IO.File]::OpenRead($p)
      try { $destStream=$e.Open(); try { $sourceStream.CopyTo($destStream) } finally { $destStream.Dispose() } } finally { $sourceStream.Dispose() }
    }
  } finally { $z.Dispose() }
} finally { $fs.Dispose() }
`,{flag:"wx"});
  const psQuote=(p:string)=>"'"+p.replaceAll("'","''")+"'";
  const assembly=readFileSync(zipScript,"utf8");
  runChecked(join(win!,"System32","WindowsPowerShell","v1.0","powershell.exe"),
    ["-NoLogo","-NoProfile","-NonInteractive","-Command","& {\n"+assembly+"\n} "+
      [stage,archive,join(out,"package-allowlist.txt")].map(psQuote).join(" ")]);
} else {
  // Deterministic-ish tar.gz: sorted allowlist entries, zeroed ownership and mtime,
  // gzip -n so no original filename or timestamp is embedded in the gzip header.
  runChecked("tar",["--sort=name","--format=gnu","--owner=0","--group=0","--numeric-owner",
    "--mtime=@0","--use-compress-program=gzip -9 -n","-cf",archive,
    "-C",stage,"-T",join(out,"package-allowlist.txt")]);
}
const installedBytes=files.reduce((sum,f)=>sum+f.size,statSync(manifest).size);
const record={schema:1,product:"veltris-studio",version,engineRelease,target,
  launcher:platform.launcher,runtime:platform.runtime,nativeWorker:platform.nativeWorker,
  manifestSha256:sha(manifest),asset:{name:archiveName,size:statSync(archive).size,sha256:sha(archive)}};
writeFileSync(join(out,"portable-release.pending.json"),encode(record),{flag:"wx"});
writeFileSync(join(out,"distribution-receipt.json"),encode({
  ...record,installedBytes,entries:1+files.length,dependencies,
  sourceHead:runChecked(git,["rev-parse","HEAD"]),
  nativeSha256:sha(native),bunSha256:bunExpected,bunVersion,threeVersion,
  licenses:files.filter(f=>f.path.startsWith("licenses/")),
  limitations:["Local fixture, not a public download.","No publisher signature asserted."],
}),{flag:"wx"});
console.log(encode({...record,installedBytes,entries:1+files.length}));
