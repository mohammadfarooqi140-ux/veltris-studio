# Copyright 2026 Veltris Studio contributors; Apache-2.0.
# Requires stock Windows PowerShell 5.1 or later. No PATH or policy changes.
#
# Veltris Studio script installer (Windows x64) -- the lightweight agent
# route. finalize-portable.ts stamps the PIN block below with the exact
# version, archive name/size/SHA-256, manifest SHA-256 and pinned HTTPS
# download URL for one release; the stamped script then downloads ONLY the
# portable ZIP (a few KB of script, versus the ~115 MB standalone .exe,
# which remains available for offline use). Nothing is extracted or
# executed until size and SHA-256 match the pins, every extracted file
# matches the hash-pinned manifest, and the payload passes its launcher
# health check; activation is an atomic rename, failures leave existing
# installs untouched, and a rerun is safe. A run killed outright cannot
# clean its staging directory, so each staging directory records its
# owner PID and the next run's recovery sweep removes staging whose
# owner is gone (or that is over an hour old), while sparing a
# concurrent install's live staging. An unstamped checkout copy
# refuses to guess: it requires -ReleaseRecord (maintainer/fixture mode),
# and a supplied record may only agree with stamped pins, never override
# them. Verify this script's own SHA-256 against the release
# SHA256SUMS.txt before running it. Detect the host policy first with
# the read-only Get-ExecutionPolicy command: stock Windows PowerShell
# 5.1 defaults to Restricted, where no script runs at all (AllSigned
# and RemoteSigned likewise block this unsigned/downloaded script).
# On such hosts use the standalone installer .exe route instead --
# never change the policy at any scope, pass a policy override,
# unblock files, or disable SmartScreen or any other protection. Hashes prove agreement with the published record, not
# publisher identity; no code signing is claimed.
[CmdletBinding()]
param(
  [string]$ReleaseRecord,
  [string]$Archive,
  [string]$InstallRoot,
  [string]$ProjectRoot,
  [ValidateSet('auto','cpu')][string]$Profile='auto',
  [switch]$SkipFirst
)
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Set-StrictMode -Version 2
$script:phase='HOST'
$stage=$null
$script:sw=[Diagnostics.Stopwatch]::StartNew()
$script:timings=[ordered]@{}
$script:tick=0.0
$script:cap=536870912L
$script:downloadBytes=0L
# --- PIN block: stamped by tools/finalize-portable.ts at release time. ---
# In a source checkout these are literal tokens and pin mode stays disabled.
$script:pinVersion='__VELTRIS_PIN_VERSION__'
$script:pinEngineRelease='__VELTRIS_PIN_ENGINE_RELEASE__'
$script:pinAssetName='__VELTRIS_PIN_ASSET_NAME__'
$script:pinAssetSize='__VELTRIS_PIN_ASSET_SIZE__'
$script:pinAssetSha256='__VELTRIS_PIN_ASSET_SHA256__'
$script:pinManifestSha256='__VELTRIS_PIN_MANIFEST_SHA256__'
$script:pinAssetUrl='__VELTRIS_PIN_ASSET_URL__'
# --- end PIN block ---
function Mark([string]$key) {
  $now=$script:sw.Elapsed.TotalMilliseconds
  $script:timings[$key]=[Math]::Round($now-$script:tick,2)
  $script:tick=$now
}
function Full([string]$path) {
  if ($path.StartsWith('\\') -or $path.StartsWith('//')) { throw 'Use a local drive path.' }
  return [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($path))
}
function NoLinks([string]$p) {
  $node=$p
  while ($node) {
    try { $item=Get-Item -LiteralPath $node -Force -ErrorAction Stop }
    catch [System.Management.Automation.ItemNotFoundException] { $item=$null }
    if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
      throw "Reparse points are not allowed in package paths: $node"
    }
    $parent=[IO.Path]::GetDirectoryName($node)
    if (-not $parent -or $parent -eq $node) { break }
    $node=$parent
  }
}
function Relative([string]$p) {
  if (-not $p -or $p.Length -gt 240 -or $p -match '\\|[\x00-\x1f\x7f:<>|?*"]') { throw 'Invalid portable archive path.' }
  foreach($piece in $p.Split('/')) {
    if (-not $piece -or $piece -eq '.' -or $piece -eq '..' -or $piece -match '^[ ]|[ .]$|^(CON|PRN|AUX|NUL|COM[0-9\u00b9\u00b2\u00b3]|LPT[0-9\u00b9\u00b2\u00b3])(?:\.|$)') {
      throw "Invalid portable archive path: $p"
    }
  }
  return $p
}
function Inside([string]$base,[string]$relativePath) {
  $p=[IO.Path]::GetFullPath([IO.Path]::Combine($base,(Relative $relativePath).Replace('/','\')))
  if (-not $p.StartsWith($base.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Path escapes package root.' }
  return $p
}
function Read-Json([string]$path,[long]$max=1048576) {
  $f=Get-Item -LiteralPath $path
  if ($f.PSIsContainer -or $f.Length -gt $max) { throw 'Invalid or excessive JSON file.' }
  $utf=[Text.UTF8Encoding]::new($false,$true)
  return ([IO.File]::ReadAllText($path,$utf) | ConvertFrom-Json -ErrorAction Stop)
}
function Sha([string]$p) { return (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }
function Pe-X64([string]$p) {
  $fs=[IO.File]::OpenRead($p)
  try {
    $b=[IO.BinaryReader]::new($fs)
    if ($fs.Length -lt 64 -or $b.ReadUInt16() -ne 0x5a4d) { throw 'Expected a Windows PE component.' }
    $fs.Position=60
    $o=$b.ReadInt32()
    if ($o -lt 64 -or $o -gt ($fs.Length-26)) { throw 'Malformed Windows PE component.' }
    $fs.Position=$o
    if ($b.ReadUInt32() -ne 0x00004550 -or $b.ReadUInt16() -ne 0x8664) { throw 'Expected an AMD64 Windows component.' }
    $fs.Position=$o+24
    if ($b.ReadUInt16() -ne 0x20b) { throw 'Expected a PE32+ component.' }
  } finally { $fs.Dispose() }
}
function Assert-AssetUri([uri]$u,[bool]$initial,[string]$assetName) {
  if ($u.Scheme -ne 'https' -or -not $u.IsDefaultPort -or $u.UserInfo -or $u.Fragment) { throw 'Only normal HTTPS release asset URLs are accepted.' }
  $repo='/mohammadfarooqi140-ux/veltris-studio/releases/download/'
  if ($u.Host -eq 'github.com') {
    $match=[regex]::Match($u.AbsolutePath,'^'+[regex]::Escape($repo)+'(?<tag>v?[a-zA-Z0-9][a-zA-Z0-9.-]{0,79})/(?<asset>[a-zA-Z0-9][a-zA-Z0-9._-]{0,127})$')
    if (-not $match.Success -or $match.Groups['asset'].Value -cne $assetName -or $u.Query -or $match.Groups['tag'].Value -notin @($record.version,('v'+$record.version))) { throw 'URL is not the pinned official release asset.' }
  } elseif ($initial -or $u.Host -notin @('release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com')) {
    throw 'Unapproved release asset host or redirect.'
  }
}
function Acquire-Official([uri]$u,[string]$destination,[long]$expected,[string]$assetName) {
  for ($hop=0;$hop -le 5;$hop++) {
    Assert-AssetUri $u ($hop -eq 0) $assetName
    $request=[Net.HttpWebRequest]::Create($u)
    $request.Method='GET'
    $request.AllowAutoRedirect=$false
    $request.Timeout=30000
    $request.ReadWriteTimeout=30000
    $request.UserAgent='Veltris-Studio-Portable/1'
    $response=$request.GetResponse()
    try {
      $code=[int]$response.StatusCode
      if ($code -in @(301,302,303,307,308)) {
        $location=$response.Headers['Location']
        if (-not $location) { throw 'Release redirect lacks a location.' }
        $u=[uri]::new($u,$location)
        continue
      }
      if ($code -ne 200 -or ($response.ContentLength -ge 0 -and $response.ContentLength -ne $expected)) { throw 'Asset response status or size does not match the trusted record.' }
      $src=$response.GetResponseStream()
      $sink=[IO.File]::Open($destination,[IO.FileMode]::CreateNew)
      try {
        $buf=New-Object byte[] 65536
        $count=0L
        while (($n=$src.Read($buf,0,$buf.Length)) -gt 0) {
          $count+=$n
          if ($count -gt $expected) { throw 'Download exceeds the pinned asset size.' }
          $sink.Write($buf,0,$n)
        }
        if ($count -ne $expected) { throw 'Interrupted or truncated download.' }
      } finally { $sink.Dispose(); $src.Dispose() }
      return
    } finally { $response.Dispose() }
  }
  throw 'Too many release asset redirects.'
}
function Expand-Checked([string]$zip,[string]$destination,[long]$available) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $z=[IO.Compression.ZipFile]::OpenRead($zip)
  try {
    if ($z.Entries.Count -lt 2 -or $z.Entries.Count -gt 16000) { throw 'Invalid archive entry count.' }
    $total=0L
    $seen=[Collections.Generic.Dictionary[string,bool]]::new([StringComparer]::OrdinalIgnoreCase)
    foreach($e in $z.Entries) {
      $name=$e.FullName
      $directory=$name.EndsWith('/')
      if ($directory) { $name=$name.Substring(0,$name.Length-1) }
      $null=Inside $destination $name
      $type=($e.ExternalAttributes -shr 16) -band 0xf000
      if (($type -notin @(0,0x4000,0x8000)) -or ($e.ExternalAttributes -band 0x400) -or ($type -eq 0x4000 -and -not $directory) -or ($directory -and $e.Length -ne 0)) {
        throw 'Archive symbolic links, special files and inconsistent directories are not allowed.'
      }
      if ($seen.ContainsKey($name)) { throw 'Duplicate or colliding archive entry.' }
      $seen.Add($name,$directory)
      if ($e.Length -lt 0 -or $e.Length -gt $script:cap) { throw 'Archive entry exceeds the size limit.' }
      $total+=$e.Length
      if ($total -gt $script:cap) { throw 'Archive exceeds the expansion limit.' }
    }
    foreach($name in $seen.Keys) {
      $i=$name.LastIndexOf('/')
      while ($i -ge 0) {
        $parent=$name.Substring(0,$i)
        if ($seen.ContainsKey($parent) -and -not $seen[$parent]) { throw 'An archive file conflicts with an ancestor directory.' }
        $i=$parent.LastIndexOf('/')
      }
    }
    if ($available -lt ($total+33554432)) { throw 'Insufficient free disk space for the extracted archive.' }
    foreach($e in $z.Entries) {
      if ($e.FullName.EndsWith('/')) { continue }
      $path=Inside $destination $e.FullName
      $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path))
      [IO.Compression.ZipFileExtensions]::ExtractToFile($e,$path,$false)
      if ((Get-Item -LiteralPath $path).Length -ne $e.Length) { throw 'Extracted file size does not match the archive.' }
    }
  } finally { $z.Dispose() }
}
function Assert-Installed([string]$folder) {
  NoLinks $folder
  $m=Join-Path $folder 'release-files.json'
  NoLinks $m
  if ((Sha $m) -ne $record.manifestSha256) { throw 'Installed manifest hash mismatch.' }
  $manifest=Read-Json $m 4194304
  if ($manifest.schema -ne 1 -or @($manifest.files).Count -lt 3 -or @($manifest.files).Count -gt 16000) { throw 'Invalid installed manifest.' }
  $seen=[Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  $null=$seen.Add('release-files.json')
  $total=0L
  foreach($e in $manifest.files) {
    $file=Inside $folder ([string]$e.path)
    if (-not $seen.Add($e.path) -or $e.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $e.size -isnot [ValueType] -or $e.size -ne [long]$e.size -or $e.size -lt 0) {
      throw 'Invalid or duplicate release-file record.'
    }
    $total+=[long]$e.size
    if ($total -gt $script:cap) { throw 'Release manifest exceeds the size limit.' }
    NoLinks $file
    $actual=Get-Item -LiteralPath $file -Force
    if ($actual.PSIsContainer -or $actual.Length -ne $e.size -or (Sha $file) -ne $e.sha256) { throw "Missing or changed installed file: $($e.path)" }
  }
  foreach ($required in @($record.launcher,$record.runtime,$record.nativeWorker)) {
    if (-not $seen.Contains($required)) { throw "Required component missing from release: $required" }
  }
  $queue=[Collections.Generic.Queue[string]]::new()
  $queue.Enqueue($folder)
  $prefix=$folder.TrimEnd('\')+'\'
  while ($queue.Count) {
    $dir=$queue.Dequeue()
    foreach ($item in (Get-ChildItem -LiteralPath $dir -Force)) {
      if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected installed reparse point.' }
      if ($item.PSIsContainer) { $queue.Enqueue($item.FullName); continue }
      $rel=$item.FullName.Substring($prefix.Length).Replace('\','/')
      if (-not $seen.Contains($rel)) { throw "Unexpected installed file: $rel" }
    }
  }
  Pe-X64 (Inside $folder $record.runtime)
  Pe-X64 (Inside $folder $record.nativeWorker)
  return ($total+(Get-Item -LiteralPath $m).Length)
}
function Remove-StaleStages([string]$versions) {
  # Recovery sweep for staging a previous run could not clean up itself
  # (killed process, closed window, power loss): without it the
  # downloaded archive sat in versions\ forever, because each run only
  # removed its own staging. A staging directory is installer-owned
  # scratch, never an installed version or a project. Remove it when
  # its recorded owner process is gone, or when it is over an hour old
  # (the backstop for staging left by older installers with no owner
  # record, and for a recycled PID). A fresh staging directory with a
  # live owner -- or no owner record yet, the window between a
  # concurrent run creating it and recording its PID -- is left alone.
  # Only direct children matching the installers' staging name shape
  # are ever touched; installed versions and projects cannot match it.
  $now=[DateTime]::UtcNow
  foreach ($item in @(Get-ChildItem -LiteralPath $versions -Force -ErrorAction SilentlyContinue)) {
    if ($item.Name -notmatch '^\.veltris-stage-[A-Za-z0-9]{6,32}$') { continue }
    try {
      $remove=($now-$item.LastWriteTimeUtc).TotalSeconds -ge 3600
      $isDir=$item.PSIsContainer -and -not ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)
      if (-not $remove -and $isDir) {
        $marker=Join-Path $item.FullName '.veltris-owner'
        $m=Get-Item -LiteralPath $marker -Force -ErrorAction SilentlyContinue
        if ($m -and -not $m.PSIsContainer -and -not ($m.Attributes -band [IO.FileAttributes]::ReparsePoint) -and $m.Length -le 32) {
          $owner=0
          if ([int]::TryParse(([IO.File]::ReadAllText($marker)).Trim(),[ref]$owner) -and $owner -gt 1) {
            # Pre-existing staging claiming our PID cannot be ours (the
            # sweep runs before we create any staging): its owner is a
            # dead earlier process whose PID was recycled to us.
            if ($owner -eq $PID -or -not (Get-Process -Id $owner -ErrorAction SilentlyContinue)) { $remove=$true }
          }
        }
      }
      if ($remove) {
        if ($isDir) {
          # Never recurse through a reparse point planted inside
          # staging; leave such a directory for a human instead.
          $link=Get-ChildItem -LiteralPath $item.FullName -Recurse -Force -ErrorAction SilentlyContinue |
            Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint } |
            Select-Object -First 1
          if ($link) {
            [Console]::Error.WriteLine("Veltris installer: stale staging $($item.FullName) contains a reparse point and was left in place; existing installs were not removed.")
            continue
          }
          Remove-Item -LiteralPath $item.FullName -Recurse -Force -ErrorAction Stop
        } else {
          Remove-Item -LiteralPath $item.FullName -Force -ErrorAction Stop
        }
      }
    } catch {
      [Console]::Error.WriteLine("Veltris installer: could not remove stale staging $($item.FullName); existing installs were not removed. Rerun to retry.")
    }
  }
}
function Invoke-Launcher([string]$folder,[string]$verb,[string]$outputPath) {
  $entry=Inside $folder $record.launcher
  # Windows PowerShell dispatches .cmd via cmd.exe. Keep shell syntax out of input paths.
  foreach ($p in @($entry,$outputPath)) {
    if ($p -match '[&|<>^%!()"`\r\n]') { throw 'The launcher path contains unsupported Windows command-shell metacharacters. Choose a local path using ordinary characters, spaces, or Unicode.' }
  }
  if ($verb -eq 'first') {
    $rows=& $entry first --output $outputPath --profile $Profile
  } else {
    $rows=& $entry version
  }
  $code=$LASTEXITCODE
  if ($code -ne 0) { throw "Launcher $verb failed (exit $code). The runtime/DLL or native worker may not be compatible; inspect its diagnostics." }
  $json=($rows -join [Environment]::NewLine) | ConvertFrom-Json -ErrorAction Stop
  if ($null -eq $json -or ($json.PSObject.Properties['ok'] -and $json.ok -ne $true)) { throw "Launcher $verb did not report success." }
  if ($verb -eq 'version' -and ($json.version -cne $record.engineRelease -or $json.native.reachable -ne $true)) { throw 'The running native engine did not match the trusted engine release or did not answer its health probe.' }
  return $json
}
try {
  $arch=$env:PROCESSOR_ARCHITEW6432
  if (-not $arch) { $arch=$env:PROCESSOR_ARCHITECTURE }
  try {
    $reported=[Runtime.InteropServices.RuntimeInformation]::OSArchitecture.ToString()
    if ($reported -eq 'X64') { $arch='AMD64' } else { $arch=$reported }
  } catch { }
  if ($env:OS -ne 'Windows_NT' -or $arch -ne 'AMD64' -or -not [Environment]::Is64BitProcess) {
    throw 'Portable support is Windows x64 in 64-bit PowerShell only. See docs/setup.md for the separate source workflow.'
  }
  $script:phase='RECORD'
  $stamped = $script:pinVersion -notlike '__VELTRIS_PIN_*'
  if ($stamped) {
    if ($script:pinVersion -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$' -or $script:pinEngineRelease -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$' -or $script:pinAssetSha256 -notmatch '^[a-f0-9]{64}$' -or $script:pinManifestSha256 -notmatch '^[a-f0-9]{64}$' -or $script:pinAssetSize -notmatch '^[0-9]+$' -or [long]$script:pinAssetSize -le 0 -or [long]$script:pinAssetSize -gt $script:cap -or $script:pinAssetName -cne ('veltris-studio-'+$script:pinVersion+'-windows-x64.zip') -or $script:pinAssetUrl -cne ('https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v'+$script:pinVersion+'/'+$script:pinAssetName)) {
      throw 'Stamped pins are malformed; download the script again from the official release and verify its SHA-256.'
    }
  }
  if ($ReleaseRecord) {
    $record=Read-Json (Full $ReleaseRecord)
  } elseif ($stamped) {
    $record=[pscustomobject]@{schema=1;product='veltris-studio';version=$script:pinVersion;target='windows-x64';engineRelease=$script:pinEngineRelease;manifestSha256=$script:pinManifestSha256;launcher='veltris.cmd';runtime='runtime/bun.exe';nativeWorker='bin/veltris-core.exe';asset=[pscustomobject]@{name=$script:pinAssetName;size=[long]$script:pinAssetSize;sha256=$script:pinAssetSha256;url=$script:pinAssetUrl}}
  } else {
    throw 'This is an unstamped source-checkout script: it has no pinned version, URL or hashes and will not guess them. Download the stamped script from the official release (verify its SHA-256 against SHA256SUMS.txt), or pass -ReleaseRecord with a trusted record.'
  }
  if ($record.schema -ne 1 -or $record.product -cne 'veltris-studio' -or $record.target -cne 'windows-x64' -or $record.version -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$' -or $record.asset.name -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]{0,123}\.zip$' -or $record.asset.size -isnot [ValueType] -or $record.asset.size -ne [long]$record.asset.size -or $record.asset.size -le 0 -or $record.asset.size -gt $script:cap -or $record.asset.sha256 -notmatch '^[a-fA-F0-9]{64}$' -or $record.manifestSha256 -notmatch '^[a-fA-F0-9]{64}$' -or $record.engineRelease -notmatch '^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$' -or $record.launcher -cne 'veltris.cmd' -or $record.runtime -notmatch '\.exe$' -or $record.nativeWorker -notmatch '\.exe$') {
    throw 'The supplied release record does not match the Windows x64 package schema.'
  }
  $null=Relative $record.runtime
  $null=Relative $record.nativeWorker
  if ($stamped -and ($record.version -cne $script:pinVersion -or $record.engineRelease -cne $script:pinEngineRelease -or $record.asset.name -cne $script:pinAssetName -or [long]$record.asset.size -ne [long]$script:pinAssetSize -or $record.asset.sha256 -cne $script:pinAssetSha256 -or $record.manifestSha256 -cne $script:pinManifestSha256)) {
    throw 'Supplied record disagrees with this script''s stamped pins; nothing was downloaded or executed.'
  }
  Mark 'hostAndRecord'
  $script:phase='DESTINATION'
  if (-not $InstallRoot) { $InstallRoot=Join-Path $env:LOCALAPPDATA 'Veltris Studio' }
  $root=Full $InstallRoot
  $versions=Join-Path $root 'versions'
  $folder=Join-Path $versions ($record.version+'-'+$record.asset.sha256.Substring(0,24).ToLowerInvariant())
  NoLinks $versions
  if (-not $SkipFirst) {
    if (-not $ProjectRoot) {
      $ProjectRoot=Join-Path (Join-Path $root 'Projects') ('Lantern Isle '+[DateTime]::UtcNow.ToString('yyyyMMdd-HHmmss')+' '+[guid]::NewGuid().ToString('N').Substring(0,8))
    }
    $project=Full $ProjectRoot
    $vp=$versions.TrimEnd('\')+'\'
    $rp=$root.TrimEnd('\')+'\'
    if ($project -eq $versions -or $project.StartsWith($vp,[StringComparison]::OrdinalIgnoreCase) -or $root -eq $project -or $rp.StartsWith($project.TrimEnd('\')+'\',[StringComparison]::OrdinalIgnoreCase)) { throw 'Project and application version directories must be separate.' }
    NoLinks $project
    if (Test-Path -LiteralPath $project) { throw 'Choose a new project output directory. Existing projects are never overwritten.' }
    $null=[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($project))
  } else { $project=$null }
  $null=[IO.Directory]::CreateDirectory($versions)
  # Recover staging left by an interrupted earlier run before creating
  # our own; this also runs on the reuse path, so a rerun that only
  # revalidates an existing install still leaves zero staging behind.
  Remove-StaleStages $versions
  Mark 'destination'
  $reused=Test-Path -LiteralPath $folder
  if ($reused) {
    $script:phase='REUSE_VALIDATION'
    $installedBytes=Assert-Installed $folder
    Mark 'installedVerification'
    $script:phase='LAUNCHER_HEALTH'
    $health=Invoke-Launcher $folder 'version' ''
    Mark 'nativeHealth'
  } else {
    $drive=[IO.DriveInfo]::new([IO.Path]::GetPathRoot($versions))
    if ($drive.AvailableFreeSpace -lt ([long]$record.asset.size+33554432)) { throw 'Insufficient free disk space for the pinned archive.' }
    $stage=Join-Path $versions ('.veltris-stage-'+[guid]::NewGuid().ToString('N'))
    $null=[IO.Directory]::CreateDirectory($stage)
    [IO.File]::WriteAllText((Join-Path $stage '.veltris-owner'),"$PID`n")
    $z=Join-Path $stage 'asset.zip'
    $script:phase='ACQUISITION'
    if ($Archive) {
      $local=Full $Archive
      NoLinks $local
      $f=Get-Item -LiteralPath $local
      if ($f.PSIsContainer -or $f.Name -cne $record.asset.name -or $f.Length -ne $record.asset.size) { throw 'Local fixture name or size does not match the pinned record.' }
      [IO.File]::Copy($local,$z,$false)
    } else {
      if (-not $record.asset.PSObject.Properties['url']) { throw 'The trusted record has no published asset URL; pass the verified local fixture with -Archive.' }
      [Console]::Error.WriteLine("Veltris $($record.version) (windows-x64): downloading only the archive ($($record.asset.size) bytes) from the pinned official release URL. The script route does not download the ~115 MB standalone installer.")
      Acquire-Official ([uri]$record.asset.url) $z $record.asset.size $record.asset.name
      $script:downloadBytes=[long]$record.asset.size
    }
    Mark 'acquisition'
    $script:phase='ASSET_VERIFICATION'
    if ((Get-Item -LiteralPath $z).Length -ne $record.asset.size -or (Sha $z) -ne $record.asset.sha256) { throw 'Asset size or SHA-256 does not match the trusted record; nothing was executed.' }
    Mark 'archiveVerification'
    $script:phase='EXTRACTION'
    $payload=Join-Path $stage 'payload'
    $null=[IO.Directory]::CreateDirectory($payload)
    Expand-Checked $z $payload $drive.AvailableFreeSpace
    Mark 'extraction'
    $script:phase='PAYLOAD_VERIFICATION'
    $installedBytes=Assert-Installed $payload
    Mark 'installedVerification'
    $script:phase='LAUNCHER_HEALTH'
    $health=Invoke-Launcher $payload 'version' ''
    Mark 'nativeHealth'
    $script:phase='ACTIVATION'
    [IO.Directory]::Move($payload,$folder)
    Mark 'activation'
  }
  $scene=$null
  if (-not $SkipFirst) {
    $script:phase='FIRST_SCENE'
    $scene=Invoke-Launcher $folder 'first' $project
    Mark 'firstScene'
  }
  $result=[ordered]@{schema=1;ok=$true;route='script';version=$record.version;engineRelease=$record.engineRelease;target=$record.target;reused=$reused;installPath=$folder;installedBytes=$installedBytes;archiveSha256=$record.asset.sha256;archiveBytes=[long]$record.asset.size;downloadBytes=$script:downloadBytes;health=$health;scene=$scene;timingsMs=$script:timings;totalMs=[Math]::Round($script:sw.Elapsed.TotalMilliseconds,2)}
  $result | ConvertTo-Json -Depth 100 -Compress
} catch {
  $message=$_.Exception.Message
  [Console]::Error.WriteLine("Veltris installer [$script:phase]: $message")
  [ordered]@{schema=1;ok=$false;errorCode=$script:phase;message=$message;timingsMs=$script:timings} | ConvertTo-Json -Depth 6 -Compress
  exit 1
} finally {
  if ($stage -and (Test-Path -LiteralPath $stage)) {
    try {
      $resolved=(Resolve-Path -LiteralPath $stage).ProviderPath
      NoLinks $resolved
      if ([IO.Path]::GetDirectoryName($resolved) -eq $versions -and [IO.Path]::GetFileName($resolved) -match '^\.veltris-stage-[a-f0-9]{32}$') {
        Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
      }
    } catch { [Console]::Error.WriteLine('Could not remove the owned staging directory; existing installs were not removed.') }
  }
}
