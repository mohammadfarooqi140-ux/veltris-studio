/** Complete the local release record after the independent bootstrap asset is written. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import { portablePlatform } from "./portable-platform";
import { ENGINE_RELEASE, RELEASE_VERSION } from "./release-identity";
import { scriptInstallerName, stampScriptInstaller } from "./script-installer";

const [outArg, bootstrapArg] = process.argv.slice(2);
if(process.argv.length!==4||!outArg||!bootstrapArg)
  throw Error("Usage: bun tools/finalize-portable.ts RELEASE_FIXTURE VERIFIED_BOOTSTRAP");
const root=resolve(import.meta.dir,"..","..");
const out=resolve(outArg);
// Windows paths compare case-insensitively; Linux paths are case-sensitive.
const under=(candidate:string,directory:string)=>process.platform==="win32"
  ? candidate.toLowerCase().startsWith(directory.toLowerCase()+sep)
  : candidate.startsWith(directory+sep);
if(!under(out,root))throw Error("Use an isolated output location.");
const pending=join(out,"portable-release.pending.json");
const data=JSON.parse(readFileSync(pending,"utf8"));
// The pending record names its own target and version (the builder's
// VELTRIS_PORTABLE_VERSION override); every other identity field must match
// that target's descriptor exactly.
const platform=data.target==="windows-x64" ? portablePlatform("win32","x64")
  : data.target==="linux-x64" ? portablePlatform("linux","x64") : null;
if(!platform||data.schema!==1||data.product!=="veltris-studio"
  ||!/^[0-9A-Za-z][0-9A-Za-z.+-]*$/.test(data.version??"")
  ||data.version!==RELEASE_VERSION||data.engineRelease!==ENGINE_RELEASE
  ||data.launcher!==platform.launcher||data.runtime!==platform.runtime
  ||data.nativeWorker!==platform.nativeWorker
  ||data.asset?.name!=="veltris-studio-"+data.version+"-"+data.target+platform.archiveExtension)
  throw Error("Wrong pending distribution identity.");
const sha=(x:Buffer)=>createHash("sha256").update(x).digest("hex");
const packageBytes=readFileSync(join(out,data.asset.name));
if(packageBytes.length!==data.asset.size||sha(packageBytes)!==data.asset.sha256)
  throw Error("Archive drift after packaging.");
const src=resolve(bootstrapArg);
const name="veltris-install-"+data.version+"-"+data.target+(data.target==="windows-x64"?".exe":"");
if(basename(src)!==name||!under(src,root))
  throw Error("Unexpected bootstrap input path.");
if(!lstatSync(src).isFile()||lstatSync(src).isSymbolicLink())throw Error("Bootstrap is not a regular file.");
const bin=readFileSync(src);
if(data.target==="windows-x64"){
  const at=bin.readUInt32LE(0x3c);
  if(bin.readUInt16LE(0)!==0x5a4d||bin.readUInt32LE(at)!==0x4550||bin.readUInt16LE(at+4)!==0x8664)
    throw Error("Bootstrap is not a Windows x64 PE executable.");
} else {
  if(bin.length<64||bin[0]!==0x7f||bin.toString("ascii",1,4)!=="ELF"
    ||bin[4]!==2||bin[5]!==1||bin.readUInt16LE(18)!==0x3e)
    throw Error("Bootstrap is not a Linux x86-64 ELF executable.");
  if(!(lstatSync(src).mode&0o111))throw Error("Bootstrap is not executable.");
}
const dest=join(out,name);
const rec=join(out,"portable-release.json");
if(existsSync(rec))throw Error("Existing final record is never overwritten.");
const samePath=process.platform==="win32"
  ? resolve(src).toLowerCase()===resolve(dest).toLowerCase()
  : resolve(src)===resolve(dest);
if(!samePath){
  if(existsSync(dest))throw Error("Existing bootstrap artifact is never overwritten.");
  copyFileSync(src,dest);
}
data.bootstrap={name,size:bin.length,sha256:sha(bin)};
// Stamp the lightweight script installer for this target from the checkout
// template and record it alongside the standalone bootstrap, so the
// preferred agent route (script + archive only) is hash-pinned in the
// same record. Refuses to overwrite an existing script artifact.
const scriptName=scriptInstallerName(data);
const scriptDest=join(out,scriptName);
if(existsSync(scriptDest))throw Error("Existing script installer artifact is never overwritten.");
const templatePath=join(resolve(import.meta.dir,".."),"tools",
  data.target==="windows-x64"?"install-portable.ps1":"install-portable.sh");
const stamped=stampScriptInstaller(readFileSync(templatePath,"utf8"),data);
writeFileSync(scriptDest,stamped,{flag:"wx",mode:data.target==="linux-x64"?0o755:0o644});
const scriptBytes=Buffer.from(stamped,"utf8");
data.scriptInstaller={name:scriptName,size:scriptBytes.length,sha256:sha(scriptBytes)};
const content=JSON.stringify(data,null,2)+"\n";
writeFileSync(rec,content,{flag:"wx"});
console.log(JSON.stringify({...data,releaseRecordSha256:sha(Buffer.from(content))},null,2));
