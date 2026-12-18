#!/bin/sh
# Veltris Studio portable installer wrapper (Linux x64).
#
# The real installer is the compiled, self-contained binary
#   veltris-install-<version>-linux-x64
# (built with: bun build --compile tools/install-portable.ts
#               --outfile veltris-install-<version>-linux-x64)
# This wrapper only locates that binary next to itself (or via
# $VELTRIS_INSTALLER), refuses to run as root, and forwards every argument.
# It downloads nothing and needs no sudo: installs are per-user
# (~/.local/share/veltris-studio by default).
#
# Usage:
#   ./tools/install-portable.sh --record /abs/path/record.json \
#       [--archive /abs/path/veltris-studio-<version>-linux-x64.tar.gz] \
#       [--install-root /abs/path] [--output /abs/path/new-project] \
#       [--profile auto|cpu] [--skip-first]
set -eu

if [ "$(uname -s)" != "Linux" ] || [ "$(uname -m)" != "x86_64" ]; then
  echo "Veltris portable support is Linux x64 (x86_64) and Windows x64 only." >&2
  echo "This host is $(uname -s)/$(uname -m); use an x86_64 Linux machine (Ubuntu 24.04 x64 verified), Windows x64, or the documented source path." >&2
  exit 1
fi
if [ "$(id -u)" = "0" ]; then
  echo "Do not run the Veltris installer as root or with sudo." >&2
  echo "Run it as your standard user; it installs per-user under ~/.local/share/veltris-studio by default." >&2
  exit 1
fi

here=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
installer=${VELTRIS_INSTALLER:-}
if [ -z "$installer" ]; then
  # Prefer a binary beside this script, then one in the repository root.
  for candidate in "$here"/veltris-install-*-linux-x64 "$here"/../veltris-install-*-linux-x64; do
    if [ -f "$candidate" ]; then
      installer=$candidate
      break
    fi
  done
fi
if [ -z "$installer" ] || [ ! -f "$installer" ]; then
  echo "Compiled installer not found (looked for veltris-install-<version>-linux-x64 beside this script and in the repository root)." >&2
  echo "Download it from the official Veltris Studio release and verify its SHA-256, or build it from a trusted checkout:" >&2
  echo "  bun build --compile tools/install-portable.ts --outfile veltris-install-<version>-linux-x64" >&2
  echo "Then rerun, or point VELTRIS_INSTALLER at the binary." >&2
  exit 1
fi
if [ ! -x "$installer" ]; then
  echo "Installer is not executable: $installer" >&2
  echo "After verifying its SHA-256 against the release record, run: chmod +x \"$installer\"" >&2
  exit 1
fi

exec "$installer" "$@"
