/** Complete the local release record after the independent bootstrap asset is written. */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";

const [outArg, bootstrapArg] = process.argv.slice(2);
if(process.argv.length!==4||!outArg||!bootstrapArg)
  throw Error("Usage: bun tools/finalize-portable.ts RELEASE_FIXTURE VERIFIED_BOOTSTRAP_EXE");
const root=resolve(import.meta.dir,"..","..");
const out=resolve(outArg);
if(!out.toLowerCase().startsWith(root.toLowerCase()+sep))throw Error("Use an isolated output location.");
const pending=join(out,"portable-release.pending.json");
const data=JSON.parse(readFileSync(pending,"utf8"));
const expectedVersion="0.1.0-alpha.1-p1rc1";
if(data.version!==expectedVersion||data.engineRelease!=="0.1.0-alpha.1"||data.target!=="windows-x64"
  ||data.asset.name!=="veltris-studio-"+expectedVersion+"-windows-x64.zip")
  throw Error("Wrong pending distribution identity.");
const sha=(x:Buffer)=>createHash("sha256").update(x).digest("hex");
const packageBytes=readFileSync(join(out,data.asset.name));
if(packageBytes.length!==data.asset.size||sha(packageBytes)!==data.asset.sha256)
  throw Error("ZIP drift after packaging.");
const src=resolve(bootstrapArg);
const name="veltris-install-"+expectedVersion+"-windows-x64.exe";
if(basename(src)!==name||!src.toLowerCase().startsWith(root.toLowerCase()+sep))
  throw Error("Unexpected bootstrap input path.");
if(!lstatSync(src).isFile()||lstatSync(src).isSymbolicLink())throw Error("Bootstrap is not a regular file.");
const bin=readFileSync(src);
const at=bin.readUInt32LE(0x3c);
if(bin.readUInt16LE(0)!==0x5a4d||bin.readUInt32LE(at)!==0x4550||bin.readUInt16LE(at+4)!==0x8664)
  throw Error("Bootstrap is not a Windows x64 PE executable.");
const dest=join(out,name);
const rec=join(out,"portable-release.json");
if(existsSync(rec))throw Error("Existing final record is never overwritten.");
if(resolve(src).toLowerCase()!==resolve(dest).toLowerCase()){
  if(existsSync(dest))throw Error("Existing bootstrap artifact is never overwritten.");
  copyFileSync(src,dest);
}
data.bootstrap={name,size:bin.length,sha256:sha(bin)};
const content=JSON.stringify(data,null,2)+"\n";
writeFileSync(rec,content,{flag:"wx"});
console.log(JSON.stringify({...data,releaseRecordSha256:sha(Buffer.from(content))},null,2));
