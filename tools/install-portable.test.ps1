# Portable bootstrap contract tests; no real engine, downloads, system writes or developer dependencies.
[CmdletBinding()]
param([string]$Installer=(Join-Path $PSScriptRoot 'install-portable.ps1'),[string]$EvidenceRoot,[string]$Executable)
Set-StrictMode -Version 2
$ErrorActionPreference='Stop'
if (-not $EvidenceRoot) { $EvidenceRoot=Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) ('Installer fixtures '+[Guid]::NewGuid().ToString('N').Substring(0,8)) }
$EvidenceRoot=[IO.Path]::GetFullPath($EvidenceRoot)
if (Test-Path -LiteralPath $EvidenceRoot) { throw 'Provide a fresh fixture output path.' }
$null=[IO.Directory]::CreateDirectory($EvidenceRoot)
Add-Type -AssemblyName System.IO.Compression.FileSystem
$utf8=[Text.UTF8Encoding]::new($false)
$ps=(Get-Process -Id $PID).Path
$fixture=Join-Path $EvidenceRoot 'payload'
$null=[IO.Directory]::CreateDirectory((Join-Path $fixture 'runtime'))
$cmd=Join-Path $env:SystemRoot 'System32\cmd.exe'
[IO.File]::Copy($cmd,(Join-Path $fixture 'runtime\bun.exe'),$false)
[IO.File]::Copy($cmd,(Join-Path $fixture 'runtime\worker.exe'),$false)
$mock=@'
@echo off
if /I not "%~1"=="first" goto version
if exist "%~3" exit /b 30
mkdir "%~3" || exit /b 31
echo origin>"%~3\project.txt"
echo {"ok":true,"command":"first"}
exit /b 0
:version
echo {"ok":true,"command":"version","version":"0.1.0-alpha.1","native":{"reachable":true}}
exit /b 0
'@
[IO.File]::WriteAllText((Join-Path $fixture 'veltris.cmd'),$mock.Replace([string][char]10,([string][char]13+[char]10)),$utf8)
function Sha([string]$path){(Get-FileHash -Algorithm SHA256 -LiteralPath $path).Hash.ToLowerInvariant()}
function Json([string]$path,$value){[IO.File]::WriteAllText($path,($value|ConvertTo-Json -Depth 20 -Compress),$utf8)}
$rows=@(foreach($p in @('runtime/bun.exe','runtime/worker.exe','veltris.cmd')) {
  $f=Join-Path $fixture $p
  [ordered]@{path=$p;size=(Get-Item -LiteralPath $f).Length;sha256=(Sha $f)}
})
Json (Join-Path $fixture 'release-files.json') ([ordered]@{schema=1;files=$rows})
$goodZip=Join-Path $EvidenceRoot 'good-fixture.zip'
[IO.Compression.ZipFile]::CreateFromDirectory($fixture,$goodZip)
$seed=[ordered]@{schema=1;product='veltris-studio';version='0.1.0-alpha.1-p1.1';target='windows-x64';engineRelease='0.1.0-alpha.1';asset=[ordered]@{name='good-fixture.zip';size=(Get-Item -LiteralPath $goodZip).Length;sha256=(Sha $goodZip)};launcher='veltris.cmd';runtime='runtime/bun.exe';nativeWorker='runtime/worker.exe';manifestSha256=(Sha (Join-Path $fixture 'release-files.json'))}
function New-Record([string]$name,[scriptblock]$edit) {
 $copy=($seed|ConvertTo-Json -Depth 20|ConvertFrom-Json)
 & $edit $copy
 $path=Join-Path $EvidenceRoot ($name+'.json'); Json $path $copy; return $path
}
$tests=[Collections.Generic.List[object]]::new()
function Trial([string]$name,[string]$record,[string]$zip,[string]$install,[string]$project,[string]$expected,[bool]$skip=$true){
 $stderr=Join-Path $EvidenceRoot ($name+'.stderr.txt')
 if ($Executable) {
   $program=$Executable
   $argv=@('--record',$record,'--install-root',$install)
   if ($zip) {$argv+=@('--archive',$zip)}
   if ($project) {$argv+=@('--output',$project)}
   if ($skip) {$argv+='--skip-first'}
 } else {
   $program=$ps
   $argv=@('-NoProfile','-File',$Installer,'-ReleaseRecord',$record,'-InstallRoot',$install)
   if ($zip) {$argv+=@('-Archive',$zip)}
   if ($project) {$argv+=@('-ProjectRoot',$project)}
   if ($skip) {$argv+='-SkipFirst'}
 }
 $out=& $program @argv 2> $stderr
 $code=$LASTEXITCODE
 $txt=$out -join [Environment]::NewLine
 $report=$txt|ConvertFrom-Json
 Json (Join-Path $EvidenceRoot ($name+'.receipt.json')) $report
 if (($expected -eq 'OK' -and ($code -ne 0 -or -not $report.ok)) -or ($expected -ne 'OK' -and ($code -eq 0 -or $report.ok -or $report.errorCode -ne $expected))) { throw "$name returned $code / $($txt) instead of $expected" }
 $tests.Add([ordered]@{name=$name;exit=$code;expected=$expected})
 return $report
}
$oldPath=$env:PATH
try {
 $env:PATH=Join-Path $env:SystemRoot 'System32'
 $ins=Join-Path $EvidenceRoot ('App with space '+[char]0x00fc)
 $project=Join-Path $EvidenceRoot ('First '+[char]0x00ef)
 $second=Join-Path $EvidenceRoot ('Second '+[char]0x00ef)
 $good=New-Record 'good' {param($v)}
 $cold=Trial 'cold' $good $goodZip $ins $project 'OK' $false
 $marker=Join-Path $project 'project.txt'
 [IO.File]::WriteAllText($marker,'Hand edit',$utf8)
 $warm=Trial 'warm-no-asset' $good '' $ins $second 'OK' $false
 if ($cold.reused -or -not $warm.reused -or $warm.installPath -ne $cold.installPath -or [IO.File]::ReadAllText($marker) -cne 'Hand edit') {throw 'Warm reuse did not preserve the installed version or the original project.'}
 $null=Trial 'existing-project' $good '' $ins $project 'DESTINATION' $false
 $badDigest=New-Record 'wrong-digest' {param($v) $v.version='0.1.0-alpha.1-p1.2'; $v.asset.sha256='a'*64}
 $null=Trial 'wrong-digest' $badDigest $goodZip $ins '' 'ASSET_VERIFICATION'
 $arch=New-Record 'wrong-target' {param($v) $v.target='windows-arm64'}
 $null=Trial 'wrong-target' $arch $goodZip $ins '' 'RECORD'
 $wrongNative=New-Record 'wrong-engine-version' {param($v) $v.version='0.1.0-alpha.1-p1.3'; $v.engineRelease='9.9.9'}
 $null=Trial 'wrong-engine-version' $wrongNative $goodZip $ins '' 'LAUNCHER_HEALTH'
 $denied=Join-Path $EvidenceRoot 'file not directory'
 [IO.File]::WriteAllText($denied,'fixture',$utf8)
 $null=Trial 'blocked-install-destination' $good $goodZip $denied '' 'DESTINATION'
 $partialDir=Join-Path $EvidenceRoot 'partial'
 $null=[IO.Directory]::CreateDirectory($partialDir)
 $short=Join-Path $partialDir 'good-fixture.zip'
 [IO.File]::WriteAllBytes($short,[byte[]]@(80,75,3,4,0,0))
 $partial=New-Record 'partial' {param($v) $v.version='0.1.0-alpha.1-p1.4'; $v.asset.size=(Get-Item -LiteralPath $short).Length; $v.asset.sha256=Sha $short}
 $null=Trial 'partial' $partial $short $ins '' 'EXTRACTION'
 $blockedZip=Join-Path $EvidenceRoot 'blocked-name.zip'
 [IO.File]::Copy($goodZip,$blockedZip)
 $z=[IO.Compression.ZipFile]::Open($blockedZip,[IO.Compression.ZipArchiveMode]::Update)
 try {
   $e=$z.CreateEntry('../blocked-fixture-marker.txt')
   $s=$e.Open(); try {$s.WriteByte(42)} finally {$s.Dispose()}
 } finally {$z.Dispose()}
 $unsafe=New-Record 'unsafe-entry' {param($v) $v.version='0.1.0-alpha.1-p1.5';$v.asset.name='blocked-name.zip';$v.asset.size=(Get-Item -LiteralPath $blockedZip).Length;$v.asset.sha256=Sha $blockedZip}
 $null=Trial 'unsafe-entry' $unsafe $blockedZip $ins '' 'EXTRACTION'
 $null=Trial 'old-version-after-failures' $good '' $ins '' 'OK'
 if (@(Get-ChildItem -LiteralPath (Join-Path $ins 'versions') -Force).Count -ne 1) {throw 'Failed version activated or owned staging was not removed.'}
 # Recovery sweep (Dots, Alpha.5 HOLD): staging left by an interrupted
 # run must not survive the next run. Dead-owner and over-an-hour-old
 # staging is removed; a live owner's and a fresh unrecorded staging
 # (concurrent install) and existing installs are left untouched.
 $sweepIns=Join-Path $EvidenceRoot 'Sweep install'
 $sweepVersions=Join-Path $sweepIns 'versions'
 $deadProc=Start-Process -FilePath $env:ComSpec -ArgumentList '/c','exit' -PassThru -Wait -NoNewWindow
 $planted=@{}
 foreach ($spec in @(
   @('deadOwner',('.veltris-stage-'+'b'*32),"$($deadProc.Id)"),
   @('liveOwner',('.veltris-stage-'+'c'*32),"$PID"),
   @('fresh',('.veltris-stage-'+'d'*8),$null),
   @('old',('.veltris-stage-'+'e'*6),$null),
   @('keep','keep-existing',$null))) {
   $dir=Join-Path $sweepVersions $spec[1]
   $null=[IO.Directory]::CreateDirectory($dir)
   [IO.File]::WriteAllText((Join-Path $dir 'asset.zip'),'interrupted download',$utf8)
   if ($spec[2]) { [IO.File]::WriteAllText((Join-Path $dir '.veltris-owner'),$spec[2],$utf8) }
   $planted[$spec[0]]=$dir
 }
 [IO.File]::WriteAllText((Join-Path $planted.keep 'keep.txt'),'existing install',$utf8)
 (Get-Item -LiteralPath $planted.old).LastWriteTimeUtc=[DateTime]::UtcNow.AddHours(-2)
 $null=Trial 'sweep-recovery' $good $goodZip $sweepIns '' 'OK'
 if (Test-Path -LiteralPath $planted.deadOwner) {throw 'Dead-owner staging survived the recovery sweep.'}
 if (Test-Path -LiteralPath $planted.old) {throw 'Old staging survived the recovery sweep.'}
 if (-not (Test-Path -LiteralPath $planted.liveOwner)) {throw 'Live-owner staging was removed by the sweep.'}
 if (-not (Test-Path -LiteralPath $planted.fresh)) {throw 'Fresh unrecorded staging was removed by the sweep.'}
 if ((Get-Content -LiteralPath (Join-Path $planted.keep 'keep.txt') -Raw) -cne 'existing install') {throw 'Existing install changed during the sweep.'}
 Remove-Item -LiteralPath $planted.liveOwner,$planted.fresh -Recurse -Force
 if (@(Get-ChildItem -LiteralPath $sweepVersions -Force | Where-Object { $_.Name -like '.veltris-stage-*' }).Count -ne 0) {throw 'Staging remained after the recovery sweep.'}
 $worker=Join-Path $cold.installPath 'runtime\worker.exe'
 [IO.File]::WriteAllText($worker,'corrupted fixture',$utf8)
 $null=Trial 'tainted-existing-version' $good '' $ins '' 'REUSE_VALIDATION'
 if ((Get-Content -LiteralPath $marker -Raw) -cne 'Hand edit') { throw 'First project hand edit changed.' }
 Json (Join-Path $EvidenceRoot 'results.json') ([ordered]@{schema=1;ok=$true;kind='Harmless isolated fixtures with restricted PATH, not a clean VM';tests=$tests.ToArray()})
 Get-Content -Raw -LiteralPath (Join-Path $EvidenceRoot 'results.json')
} finally { $env:PATH=$oldPath }
