#!/bin/sh
# Veltris Studio script installer (Linux x64) -- the lightweight agent route.
#
# Two modes, both fail-closed:
#   1. Stamped release script (preferred): finalize-portable.ts stamps the
#      PIN block below with the exact version, archive name/size/SHA-256,
#      manifest SHA-256 and pinned HTTPS download URL for one release.
#      Running it downloads ONLY the portable archive (the script itself is
#      a few KB; compare the standalone installer binary at ~110 MB, which
#      remains available for offline use). Nothing is extracted or executed
#      until the archive's size and SHA-256 match the pins, every extracted
#      file matches the hash-pinned release-files.json manifest, and the
#      payload passes its launcher health check; activation is an atomic
#      rename, so a failure leaves any existing install untouched and a
#      rerun is safe. Interrupts clean up the staging directory; a run
#      killed outright (SIGKILL, power loss) cannot, so each staging
#      directory records its owner PID and the next run's recovery sweep
#      removes staging whose owner is gone (or that is over an hour
#      old), while sparing a concurrent install's live staging.
#   2. Maintainer/fixture mode: pass --record <schema-1 record.json> with an
#      unstamped checkout copy. The record is then the trust root, exactly
#      as with the standalone installer. An unstamped script with no record
#      refuses to run -- it never guesses a version, URL or hash.
#
# No sudo/root (refused), no package installation, no toolchain, and no OS
# security setting is changed or bypassed. Verify this script's own SHA-256
# against the release SHA256SUMS.txt before running it; hashes prove the
# files match the published record, not publisher identity (no code
# signing is claimed).
#
# Usage:
#   sh veltris-install-<version>-linux-x64.sh \
#       [--archive /abs/path/veltris-studio-<version>-linux-x64.tar.gz] \
#       [--install-root /abs/path] [--output /abs/path/new-project] \
#       [--profile auto|cpu] [--skip-first]
#   sh tools/install-portable.sh --record /abs/path/record.json [same options]
set -u

# --- PIN block: stamped by tools/finalize-portable.ts at release time. ---
# In a source checkout these are literal tokens and mode 1 stays disabled.
PIN_VERSION='__VELTRIS_PIN_VERSION__'
PIN_ENGINE_RELEASE='__VELTRIS_PIN_ENGINE_RELEASE__'
PIN_ASSET_NAME='__VELTRIS_PIN_ASSET_NAME__'
PIN_ASSET_SIZE='__VELTRIS_PIN_ASSET_SIZE__'
PIN_ASSET_SHA256='__VELTRIS_PIN_ASSET_SHA256__'
PIN_MANIFEST_SHA256='__VELTRIS_PIN_MANIFEST_SHA256__'
PIN_ASSET_URL='__VELTRIS_PIN_ASSET_URL__'
# --- end PIN block ---

CAP=536870912
HEADROOM=33554432
phase=ARGS
stage=''
versions=''
download_bytes=0

fail() {
  printf 'Veltris installer [%s]: %s\n' "$phase" "$1" >&2
  # Escape for JSON: an unescaped quote/backslash in a message (e.g. an
  # unknown argument) could inject a duplicate "ok":true that JSON
  # parsers honour last-wins (independent QA).
  msg=$(printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g' | tr -d '\000-\037\177')
  printf '{"schema":1,"ok":false,"errorCode":"%s","message":"%s"}\n' "$phase" "$msg"
  exit 1
}
cleanup() {
  # Remove only our own staging directory; existing installs and projects
  # are never removed, including after a failure (safe to rerun).
  if [ -n "$stage" ] && [ -d "$stage" ] && [ ! -L "$stage" ]; then
    case $stage in
      "$versions"/.veltris-stage-*) rm -rf -- "$stage" ;;
    esac
  fi
}
trap cleanup EXIT
# An interrupt must stop the install, not just delete its staging and let
# the script carry on into the next phase (the old trap did exactly
# that). Exit with the conventional 128+signal status.
trap 'cleanup; exit 129' HUP
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM

# Recovery sweep for staging a previous run could not clean up itself
# (SIGKILL, power loss, closed terminal): without it the downloaded
# archive sat in versions/ forever, because each run only removed its
# own staging. A staging directory is installer-owned scratch, never an
# installed version or a project. Remove it when its recorded owner
# process is gone, or when it is over an hour old (the backstop for
# staging left by older installers with no owner record, and for a
# recycled PID; one hour exceeds every timeout this script allows
# itself). A fresh staging directory with a live owner -- or no owner
# record yet, the window between a concurrent run creating it and
# recording its PID -- is left alone. Only entries owned by this user
# and matching the installers' staging name shape are ever touched;
# installed versions and projects cannot match that shape.
sweep_stale_stages() {
  now=$(date +%s)
  for entry in "$versions"/.veltris-stage-*; do
    [ -e "$entry" ] || [ -L "$entry" ] || continue
    suffix=${entry##*/.veltris-stage-}
    case $suffix in ''|*[!A-Za-z0-9]*) continue ;; esac
    [ "${#suffix}" -ge 6 ] && [ "${#suffix}" -le 32 ] || continue
    [ -O "$entry" ] || continue
    mtime=$(stat -c %Y -- "$entry" 2>/dev/null) || continue
    remove=0
    if [ $((now - mtime)) -ge 3600 ]; then
      remove=1
    elif [ -d "$entry" ] && [ ! -L "$entry" ] &&
        [ -f "$entry/.veltris-owner" ] && [ ! -L "$entry/.veltris-owner" ]; then
      owner=$(head -n 1 -- "$entry/.veltris-owner" 2>/dev/null)
      case $owner in ''|*[!0-9]*) ;;
        *)
          if [ "$owner" -gt 1 ]; then
            if [ "$owner" = "$$" ]; then
              # Pre-existing staging claiming our PID: it cannot be
              # ours (the sweep runs before we create any staging),
              # so its owner is a dead earlier process whose PID was
              # recycled to us.
              remove=1
            elif [ ! -d "/proc/$owner" ]; then
              # /proc existence, not kill -0: kill also fails with
              # EPERM for a live process owned by another user.
              remove=1
            elif [ -r "/proc/$owner/stat" ] &&
                [ "$(sed 's/^.*) //' "/proc/$owner/stat" 2>/dev/null |
                     awk '{print $1}')" = Z ]; then
              remove=1
            fi
          fi ;;
      esac
    fi
    if [ "$remove" = 1 ]; then
      if [ -d "$entry" ] && [ ! -L "$entry" ]; then
        rm -rf -- "$entry" 2>/dev/null ||
          printf 'Veltris installer: could not remove stale staging %s; existing installs were not removed. Rerun to retry.\n' "$entry" >&2
      else
        rm -f -- "$entry" 2>/dev/null ||
          printf 'Veltris installer: could not remove stale staging %s; existing installs were not removed. Rerun to retry.\n' "$entry" >&2
      fi
    fi
  done
}

record='' archive='' install_root='' output='' profile=auto skip_first=0
seen=' '
while [ $# -gt 0 ]; do
  case $1 in
    --record|--archive|--install-root|--output|--profile)
      case $seen in *" $1 "*) fail "Duplicate argument: $1" ;; esac
      seen="$seen$1 "
      [ $# -ge 2 ] || fail "Missing value for $1"
      case $2 in --*) fail "Missing value for $1" ;; esac
      case $1 in
        --record) record=$2 ;;
        --archive) archive=$2 ;;
        --install-root) install_root=$2 ;;
        --output) output=$2 ;;
        --profile) profile=$2 ;;
      esac
      shift 2 ;;
    --skip-first)
      case $seen in *" $1 "*) fail "Duplicate argument: $1" ;; esac
      seen="$seen$1 "; skip_first=1; shift ;;
    --help)
      sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *) fail "Unknown argument: $1" ;;
  esac
done
case $profile in auto|cpu) ;; *) fail "Profile must be auto or cpu." ;; esac

phase=HOST
[ "$(uname -s)" = Linux ] && [ "$(uname -m)" = x86_64 ] ||
  fail "Portable support is Linux x64 (x86_64, Ubuntu 24.04 x64 verified) and Windows x64 only; this host is $(uname -s)/$(uname -m). Use a supported machine or the documented source path; do not emulate the x64 package."
[ "$(id -u)" != 0 ] ||
  fail "Do not run the Veltris installer as root or with sudo. Run it as your standard user; it installs per-user under ~/.local/share/veltris-studio by default."
for tool in tar gzip sha256sum awk sed grep sort find df stat; do
  command -v "$tool" >/dev/null 2>&1 || fail "Required stock tool missing: $tool. Install nothing on this script's say-so; use the standalone installer or a stock Ubuntu 24.04 x64 host."
done

# Sets ABS_PATH. Never call in $(...) -- fail() inside a command
# substitution only exits the subshell and the script would continue
# with the error JSON as the "path" (independent QA).
abs_path() {
  case $1 in
    /*) ;;
    *) fail "Use an absolute POSIX path: $1" ;;
  esac
  case $1 in
    //*|*//*|/proc/*|/sys/*|/dev/*|*'"'*|*'\'*) fail "Choose a normal per-user filesystem path without quotes or backslashes: $1" ;;
  esac
  # No dot components: string-based separation checks below must describe
  # the real destination, so /a/b/../versions must not pose as outside
  # the versions tree (independent QA). Fail closed, don't normalise.
  case $1 in
    */./*|*/.|*/../*|*/..) fail "Use a path without . or .. components: $1" ;;
  esac
  ABS_PATH=$1
}
no_links() {
  p=$1
  while :; do
    [ ! -L "$p" ] || fail "Symlinks are not allowed in installer paths: $p"
    parent=$(dirname -- "$p")
    [ "$parent" != "$p" ] || break
    p=$parent
  done
}
file_size() { wc -c < "$1" | tr -d ' '; }
file_sha() { sha256sum -- "$1" | awk '{print $1}'; }
is_digest() { printf '%s' "$1" | grep -Eq '^[a-f0-9]{64}$'; }
is_release() { printf '%s' "$1" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z][0-9A-Za-z.-]{0,59})?$'; }

# Resolve the trust root: stamped pins, or a maintainer-supplied record.
phase=RECORD
stamped=0
case $PIN_VERSION in __VELTRIS_PIN_*) ;; *) stamped=1 ;; esac
if [ "$stamped" = 1 ]; then
  is_release "$PIN_VERSION" && is_release "$PIN_ENGINE_RELEASE" ||
    fail "Stamped pin version is malformed; download the script again from the official release and verify its SHA-256."
  is_digest "$PIN_ASSET_SHA256" && is_digest "$PIN_MANIFEST_SHA256" ||
    fail "Stamped pin digest is malformed; download the script again from the official release and verify its SHA-256."
  printf '%s' "$PIN_ASSET_SIZE" | grep -Eq '^[0-9]+$' ||
    fail "Stamped pin size is malformed; download the script again from the official release."
  [ "$PIN_ASSET_SIZE" -gt 0 ] && [ "$PIN_ASSET_SIZE" -le "$CAP" ] ||
    fail "Stamped pin size is outside the accepted range."
  [ "$PIN_ASSET_NAME" = "veltris-studio-$PIN_VERSION-linux-x64.tar.gz" ] ||
    fail "Stamped pin asset name does not match the pinned version."
  [ "$PIN_ASSET_URL" = "https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v$PIN_VERSION/$PIN_ASSET_NAME" ] ||
    fail "Stamped pin URL is not the pinned official release asset."
  version=$PIN_VERSION engine_release=$PIN_ENGINE_RELEASE
  asset_name=$PIN_ASSET_NAME asset_size=$PIN_ASSET_SIZE
  asset_sha=$PIN_ASSET_SHA256 manifest_sha=$PIN_MANIFEST_SHA256
  asset_url=$PIN_ASSET_URL
fi
if [ -n "$record" ]; then
  abs_path "$record"; record=$ABS_PATH; no_links "$record"
  [ -f "$record" ] || fail "Release record not found: $record"
  [ "$(file_size "$record")" -le 1048576 ] || fail "Release record is excessive."
  # Duplicate keys would make first-occurrence extraction here disagree
  # with JSON parsers (last-wins) elsewhere; reject them outright.
  for key in schema product target launcher runtime nativeWorker version \
      engineRelease name size sha256 manifestSha256 url; do
    count=$(grep -c "\"$key\"[[:space:]]*:" "$record" || true)
    [ "$count" -le 1 ] || fail "Release record has duplicate \"$key\" keys; refusing to guess which wins."
  done
  # Strict field extraction from the builder's pretty-printed schema-1
  # record. Anything unexpected fails closed rather than being guessed.
  json_str() { sed -n 's/^[[:space:]]*"'$1'":[[:space:]]*"\([^"]*\)".*/\1/p' "$record" | head -n 1; }
  json_num() { sed -n 's/^[[:space:]]*"'$1'":[[:space:]]*\([0-9][0-9]*\).*/\1/p' "$record" | head -n 1; }
  [ "$(json_num schema)" = 1 ] ||
    fail "Record mode needs a schema-1 single-target record. For a published release use the stamped script (no --record) or the standalone installer, which reads the combined record."
  [ "$(json_str product)" = veltris-studio ] || fail "Record product mismatch."
  [ "$(json_str target)" = linux-x64 ] ||
    fail "This record is not for linux-x64; download the linux-x64 script, archive and record for this machine."
  [ "$(json_str launcher)" = veltris ] && [ "$(json_str runtime)" = runtime/bun ] &&
    [ "$(json_str nativeWorker)" = bin/veltris-core ] ||
    fail "Record component identity mismatch."
  r_version=$(json_str version) r_engine=$(json_str engineRelease)
  r_name=$(json_str name) r_size=$(json_num size) r_sha=$(json_str sha256)
  r_manifest=$(json_str manifestSha256) r_url=$(json_str url)
  is_release "$r_version" && is_release "$r_engine" || fail "Record version is malformed."
  is_digest "$r_sha" && is_digest "$r_manifest" || fail "Record digest is malformed."
  [ -n "$r_size" ] && [ "$r_size" -gt 0 ] && [ "$r_size" -le "$CAP" ] || fail "Record asset size is outside the accepted range."
  [ "$r_name" = "veltris-studio-$r_version-linux-x64.tar.gz" ] || fail "Record asset name does not match its version."
  if [ "$stamped" = 1 ]; then
    # A supplied record may only agree with the pins, never override them.
    [ "$r_version" = "$version" ] && [ "$r_engine" = "$engine_release" ] &&
      [ "$r_name" = "$asset_name" ] && [ "$r_size" = "$asset_size" ] &&
      [ "$r_sha" = "$asset_sha" ] && [ "$r_manifest" = "$manifest_sha" ] ||
      fail "Supplied record disagrees with this script's stamped pins; nothing was downloaded or executed."
  else
    version=$r_version engine_release=$r_engine asset_name=$r_name
    asset_size=$r_size asset_sha=$r_sha manifest_sha=$r_manifest asset_url=$r_url
  fi
elif [ "$stamped" != 1 ]; then
  fail "This is an unstamped source-checkout script: it has no pinned version, URL or hashes and will not guess them. Download the stamped script from the official release (verify its SHA-256 against SHA256SUMS.txt), or pass --record with a trusted schema-1 record."
fi

phase=DESTINATION
if [ -z "$install_root" ]; then
  [ -n "${HOME:-}" ] ||
    fail "HOME is not set; pass --install-root with a writable per-user directory (no elevation needed)."
  install_root="$HOME/.local/share/veltris-studio"
fi
abs_path "$install_root"; install_root=$ABS_PATH; no_links "$install_root"
versions="$install_root/versions"
folder="$versions/$version-$(printf '%s' "$asset_sha" | cut -c1-24)"
no_links "$versions"
project=''
if [ "$skip_first" != 1 ]; then
  if [ -z "$output" ]; then
    output="$install_root/Projects/Lantern Isle $(date -u +%Y%m%d-%H%M%S)"
  fi
  abs_path "$output"; project=$ABS_PATH; no_links "$project"
  case $project in
    "$versions"|"$versions"/*) fail "Project and application version directories must be separate." ;;
  esac
  case $install_root in
    "$project"|"$project"/*) fail "Project and application version directories must be separate." ;;
  esac
  [ ! -e "$project" ] || fail "Choose a new project output directory. Existing projects are never overwritten."
  mkdir -p -- "$(dirname -- "$project")" || fail "Could not create the project parent directory."
fi
mkdir -p -- "$versions" || fail "Could not create the install versions directory."
no_links "$versions"

# Verify an extracted/installed payload against the pinned manifest.
# Sets INSTALLED_BYTES. Executes nothing.
verify_payload() {
  payload=$1
  manifest="$payload/release-files.json"
  [ -f "$manifest" ] && [ ! -L "$manifest" ] || fail "Payload manifest is missing."
  [ "$(file_sha "$manifest")" = "$manifest_sha" ] ||
    fail "Installed manifest hash mismatch; nothing was executed."
  list="$stage/manifest.tsv"
  awk '
    /"path":/ { gsub(/.*: "|",?$/, ""); path=$0 }
    /"size":/ { gsub(/[^0-9]/, ""); size=$0 }
    /"sha256":/ { gsub(/.*: "|",?$/, ""); print path "\t" size "\t" $0 }
  ' "$manifest" > "$list"
  declared=$(grep -c '"path":' "$manifest")
  parsed=$(wc -l < "$list" | tr -d ' ')
  [ "$declared" = "$parsed" ] && [ "$parsed" -ge 3 ] && [ "$parsed" -le 16000 ] ||
    fail "Installed manifest could not be parsed completely."
  total=0
  while IFS="$(printf '\t')" read -r rel size sha; do
    printf '%s' "$rel" | grep -Eq '^[A-Za-z0-9._/-]+$' || fail "Invalid manifest path: $rel"
    case /$rel/ in */../*|*/./*) fail "Unsafe manifest path: $rel" ;; esac
    is_digest "$sha" || fail "Invalid manifest digest for $rel"
    printf '%s' "$size" | grep -Eq '^[0-9]+$' || fail "Invalid manifest size for $rel"
    total=$((total + size))
    [ "$total" -le "$CAP" ] || fail "Release manifest exceeds the size limit."
    f="$payload/$rel"
    [ -f "$f" ] && [ ! -L "$f" ] || fail "Missing or linked installed file: $rel"
    [ "$(file_size "$f")" = "$size" ] || fail "Installed file size mismatch: $rel"
    [ "$(file_sha "$f")" = "$sha" ] || fail "Installed file hash mismatch: $rel"
  done < "$list"
  for required in veltris runtime/bun bin/veltris-core; do
    grep -q "^$required$(printf '\t')" "$list" ||
      fail "Required component missing from release: $required"
  done
  # No extra, linked or special files beyond the manifest.
  [ -z "$(find "$payload" ! -type f ! -type d -print | head -n 1)" ] ||
    fail "Unexpected linked or special file in payload."
  { cut -f1 "$list"; printf 'release-files.json\n'; } | sort > "$stage/expected.txt"
  (cd "$payload" && find . -type f | sed 's|^\./||' | sort) > "$stage/actual.txt"
  cmp -s "$stage/expected.txt" "$stage/actual.txt" ||
    fail "Payload contains files outside the pinned manifest."
  # ELF64 x86-64 check for the two native components (magic/class/data/machine).
  for native in runtime/bun bin/veltris-core; do
    magic=$(od -An -tx1 -N20 -- "$payload/$native" | tr -d ' \n')
    case $magic in 7f454c46020101*) ;; *) fail "Native component is not an ELF64 x86-64 binary: $native" ;; esac
    case $magic in *3e00) ;; *) fail "Native component is not an ELF64 x86-64 binary: $native" ;; esac
  done
  INSTALLED_BYTES=$((total + $(file_size "$manifest")))
}

health_check() {
  payload=$1
  chmod +x -- "$payload/veltris" "$payload/runtime/bun" "$payload/bin/veltris-core" ||
    fail "Could not mark the verified launcher and native components executable."
  out=$("$payload/veltris" version 2>"$stage/health.err") ||
    fail "Launcher version health check failed. The runtime or native worker may not be compatible with this host; inspect $stage/health.err before it is cleaned, or rerun. Existing installs were not touched."
  printf '%s' "$out" | grep -q '"ok":true' || fail "Launcher did not report success."
  printf '%s' "$out" | grep -q "\"version\":\"$engine_release\"" ||
    fail "Running engine release does not match the pinned engine release $engine_release."
  printf '%s' "$out" | grep -q '"reachable":true' ||
    fail "Bundled native worker did not answer its health probe."
  HEALTH=$out
}

# Recover staging left by an interrupted earlier run before creating
# our own; this also runs on the reuse path, so a rerun that only
# revalidates an existing install still leaves zero staging behind.
sweep_stale_stages
stage=$(mktemp -d "$versions/.veltris-stage-XXXXXXXX") ||
  fail "Could not create a staging directory under $versions."
printf '%s\n' "$$" > "$stage/.veltris-owner" ||
  fail "Could not record staging ownership under $versions."
reused=0
if [ -d "$folder" ] && [ ! -L "$folder" ]; then
  reused=1
  phase=REUSE_VALIDATION
  verify_payload "$folder"; installed_bytes=$INSTALLED_BYTES
  phase=LAUNCHER_HEALTH
  health_check "$folder"; health=$HEALTH
else
  [ ! -e "$folder" ] || fail "Install destination exists but is not a directory: $folder"
  free_kb=$(df -Pk "$versions" | awk 'NR==2 {print $4}')
  [ $((free_kb * 1024)) -ge $((asset_size + HEADROOM)) ] ||
    fail "Insufficient free disk space for the pinned archive."
  phase=ACQUISITION
  printf 'Veltris %s (linux-x64): archive %s, %s bytes pinned.\n' "$version" "$asset_name" "$asset_size" >&2
  if [ -n "$archive" ]; then
    abs_path "$archive"; archive=$ABS_PATH; no_links "$archive"
    [ -f "$archive" ] || fail "Local archive not found: $archive"
    [ "$(basename -- "$archive")" = "$asset_name" ] ||
      fail "Local archive name does not match the pinned asset $asset_name."
    [ "$(file_size "$archive")" = "$asset_size" ] ||
      fail "Local archive size does not match the pinned size; nothing was extracted or executed."
    cp -- "$archive" "$stage/asset.tar.gz" || fail "Could not stage the local archive."
    printf 'Offline route: using the verified local archive; download total 0 bytes.\n' >&2
  else
    [ -n "$asset_url" ] ||
      fail "No pinned download URL is available; pass --archive with the verified local archive (offline route)."
    [ "$asset_url" = "https://github.com/mohammadfarooqi140-ux/veltris-studio/releases/download/v$version/$asset_name" ] ||
      fail "Download URL is not the pinned official release asset; refusing to fetch it."
    printf 'Downloading only the archive (%s bytes) from the pinned official release URL. The script route does not download the ~110 MB standalone installer.\n' "$asset_size" >&2
    if command -v curl >/dev/null 2>&1; then
      curl --fail --location --proto '=https' --proto-redir '=https' --tlsv1.2 \
        --max-filesize "$asset_size" --connect-timeout 30 --max-time 1800 \
        --user-agent 'Veltris-Studio-Portable/1' \
        --output "$stage/asset.tar.gz" -- "$asset_url" ||
        fail "Download failed or exceeded the pinned size. Nothing was extracted or executed; check the connection and rerun -- the partial file is discarded and existing installs are untouched."
    elif command -v wget >/dev/null 2>&1; then
      # wget has no --max-filesize: bound the stream with head so a
      # hostile or broken response cannot fill the disk before the
      # size/SHA-256 verification below (which remains authoritative).
      wget --https-only --max-redirect=5 --timeout=30 --tries=1 \
        --user-agent='Veltris-Studio-Portable/1' \
        --output-document=- -- "$asset_url" 2>/dev/null |
        head -c $((asset_size + 1)) > "$stage/asset.tar.gz" ||
        fail "Download failed. Nothing was extracted or executed; check the connection and rerun -- the partial file is discarded and existing installs are untouched."
    else
      fail "Neither curl nor wget is available. Download the pinned archive in a browser, verify its SHA-256, and rerun with --archive (offline route); or use the standalone installer."
    fi
    download_bytes=$asset_size
  fi
  phase=ASSET_VERIFICATION
  [ "$(file_size "$stage/asset.tar.gz")" = "$asset_size" ] &&
    [ "$(file_sha "$stage/asset.tar.gz")" = "$asset_sha" ] ||
    fail "Archive size or SHA-256 does not match the pinned record; nothing was extracted or executed. Delete the download and fetch it again only from the official release."
  phase=EXTRACTION
  tar -tzf "$stage/asset.tar.gz" > "$stage/entries.txt" ||
    fail "Archive listing failed; nothing was extracted."
  entry_count=$(wc -l < "$stage/entries.txt" | tr -d ' ')
  [ "$entry_count" -ge 2 ] && [ "$entry_count" -le 16000 ] ||
    fail "Invalid archive entry count."
  while IFS= read -r entry; do
    printf '%s' "$entry" | grep -Eq '^[A-Za-z0-9._/-]+$' ||
      fail "Unsafe archive entry name: $entry"
    # Absolute and empty-component entries must not rely on tar's
    # leading-slash stripping to stay inside the payload directory.
    case $entry in /*|*//*) fail "Unsafe archive entry path: $entry" ;; esac
    case /$entry/ in */../*|*/./*) fail "Unsafe archive entry path: $entry" ;; esac
  done < "$stage/entries.txt"
  sort "$stage/entries.txt" | uniq -d | grep -q . &&
    fail "Duplicate archive entry."
  # Only regular files and directories; no symlinks, hardlinks or devices.
  tar -tvzf "$stage/asset.tar.gz" > "$stage/entries-verbose.txt" ||
    fail "Archive listing failed; nothing was extracted."
  awk '{ t=substr($1,1,1); if (t != "-" && t != "d") bad=1; total += $3 }
       END { if (bad) exit 2; print total }' "$stage/entries-verbose.txt" \
    > "$stage/expanded.txt" ||
    fail "Archive symbolic links, hardlinks and special files are not allowed."
  expanded=$(cat "$stage/expanded.txt")
  [ "$expanded" -le "$CAP" ] || fail "Archive exceeds the expansion limit."
  free_kb=$(df -Pk "$versions" | awk 'NR==2 {print $4}')
  [ $((free_kb * 1024)) -ge $((expanded + HEADROOM)) ] ||
    fail "Insufficient free disk space for the extracted archive."
  mkdir -- "$stage/payload" || fail "Could not create the payload staging directory."
  tar --no-same-owner --no-same-permissions -xzf "$stage/asset.tar.gz" -C "$stage/payload" ||
    fail "Extraction failed; existing installs were not touched and the staging directory is discarded. Rerun to retry."
  phase=PAYLOAD_VERIFICATION
  verify_payload "$stage/payload"; installed_bytes=$INSTALLED_BYTES
  phase=LAUNCHER_HEALTH
  health_check "$stage/payload"; health=$HEALTH
  phase=ACTIVATION
  # Atomic same-filesystem rename: the install appears complete or not at
  # all. Re-check the destination first: mv onto an existing directory
  # (a concurrent install that won the race) would nest the payload
  # inside it and still report success (independent QA).
  [ ! -e "$folder" ] ||
    fail "Another install used this version path first; rerun to verify and reuse it."
  mv -- "$stage/payload" "$folder" ||
    fail "Activation rename failed; existing installs were not touched. Rerun to retry."
  [ ! -e "$stage/payload" ] ||
    fail "Activation did not move the payload cleanly; rerun to verify the install."
  verify_payload "$folder"; installed_bytes=$INSTALLED_BYTES
fi

scene_json=null
if [ "$skip_first" != 1 ]; then
  phase=FIRST_SCENE
  scene_json=$("$folder/veltris" first --output "$project" --profile "$profile") ||
    fail "First-scene creation failed. The verified install at $folder is intact; rerun with --skip-first or choose a new --output."
  printf '%s' "$scene_json" | grep -q '"ok":true' ||
    fail "First-scene creation did not report success. The verified install at $folder is intact."
fi

printf '{"schema":1,"ok":true,"route":"script","version":"%s","engineRelease":"%s","target":"linux-x64","reused":%s,"installPath":"%s","installedBytes":%s,"archiveSha256":"%s","downloadBytes":%s,"health":%s,"scene":%s}\n' \
  "$version" "$engine_release" "$([ "$reused" = 1 ] && printf true || printf false)" \
  "$folder" "$installed_bytes" "$asset_sha" "$download_bytes" "$health" "$scene_json"
