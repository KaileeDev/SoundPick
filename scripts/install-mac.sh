#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo 'Usage: bash scripts/install-mac.sh /path/to/拾音.app' >&2
  exit 1
fi

install_dir=${SOUNDPICK_MAC_INSTALL_DIR:-/Applications}
install_dir=$(cd "$install_dir" && pwd -P)
installed="$install_dir/拾音.app"
stage=$(mktemp -d "$install_dir/.soundpick-install.XXXXXX")
trap 'rm -rf -- "$stage"' EXIT
candidate="$stage/拾音.app"
ditto "$1" "$candidate"
codesign --verify --deep --strict "$candidate"

python3 - "$candidate" "$installed" <<'PY'
import ctypes
import fcntl
import os
from pathlib import Path
import plistlib
import sys

candidate, installed = map(Path, sys.argv[1:])
bundle_id = "app.yinxinle.music.mac"


def build_number(app):
    with (app / "Contents/Info.plist").open("rb") as stream:
        info = plistlib.load(stream)
    if info.get("CFBundleIdentifier") != bundle_id:
        raise SystemExit(f"Unexpected bundle identifier: {app}")
    build = info.get("CFBundleVersion")
    if not isinstance(build, str) or not build.isascii() or not build.isdecimal():
        raise SystemExit(f"Expected a numeric Mac build number: {app}")
    return int(build)


# Both bundles are on the same volume. An atomic swap keeps the current app
# available at its fixed path even if the update is interrupted.
rename = ctypes.CDLL(None, use_errno=True).renamex_np
rename.argtypes = [ctypes.c_char_p, ctypes.c_char_p, ctypes.c_uint]
rename.restype = ctypes.c_int
RENAME_SWAP = 0x00000002
RENAME_EXCL = 0x00000004

directory = os.open(installed.parent, os.O_RDONLY)
try:
    fcntl.flock(directory, fcntl.LOCK_EX)
    new_build = build_number(candidate)
    if installed.is_symlink():
        raise SystemExit(f"Refusing to replace a symbolic link: {installed}")
    flags = RENAME_EXCL
    if installed.exists():
        current_build = build_number(installed)
        if new_build <= current_build:
            raise SystemExit(f"Build {new_build} must be newer than installed build {current_build}.")
        flags = RENAME_SWAP
    if rename(os.fsencode(candidate), os.fsencode(installed), flags) != 0:
        error = ctypes.get_errno()
        raise OSError(error, os.strerror(error), str(installed))
finally:
    os.close(directory)
PY

registrar=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
if ! "$registrar" -f "$installed"; then
  echo "App installed at $installed, but Launch Services registration failed." >&2
fi
printf 'Mac app at %s\n' "$installed"
