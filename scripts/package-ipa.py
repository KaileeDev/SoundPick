#!/usr/bin/env python3
"""Package a device build, after checking every embedded Mach-O's real target."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile
import zipfile

parser = argparse.ArgumentParser()
parser.add_argument('app', type=Path)
parser.add_argument('output', type=Path)
parser.add_argument('--minimum-os', required=True)
parser.add_argument('--report', type=Path)
args = parser.parse_args()
info = plistlib.load((args.app / 'Info.plist').open('rb'))
assert info['CFBundleSupportedPlatforms'] == ['iPhoneOS'], 'IPA requires an iPhoneOS build'
assert info['MinimumOSVersion'] == args.minimum_os, (info['MinimumOSVersion'], args.minimum_os)
version = lambda s: tuple(map(int, s.split('.'))) + (0,) * (3 - len(s.split('.')))
magic = {b'\xcf\xfa\xed\xfe', b'\xfe\xed\xfa\xcf', b'\xca\xfe\xba\xbe', b'\xbe\xba\xfe\xca'}
binaries = []
for item in sorted(args.app.rglob('*')):
    if not item.is_file():
        continue
    with item.open('rb') as stream:
        if stream.read(4) not in magic:
            continue
    output = subprocess.check_output(['xcrun', 'vtool', '-show-build', str(item)], text=True)
    platforms = re.findall(r'^\s*platform (\S+)', output, re.M)
    assert all(p == 'IOS' for p in platforms), (item, platforms)
    minimums = re.findall(r'^\s*minos ([\d.]+)', output, re.M)
    if not minimums and 'LC_VERSION_MIN_IPHONEOS' in output:
        minimums = re.findall(r'^\s*version ([\d.]+)', output, re.M)
    assert minimums and all(version(s) <= version(args.minimum_os) for s in minimums), (item, minimums)
    archs = subprocess.check_output(['lipo', '-archs', str(item)], text=True).split()
    assert 'arm64' in archs and set(archs) <= {'arm64', 'arm64e'}, (item, archs)
    binaries.append({'file': str(item.relative_to(args.app)), 'architectures': archs, 'minimumOS': minimums})
assert binaries and (args.app / 'main.jsbundle').stat().st_size > 100000
args.output.parent.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(prefix='yinxinle-ipa-', dir='/tmp') as folder:
    payload = Path(folder) / 'Payload'
    payload.mkdir()
    shutil.copytree(args.app, payload / 'Yinxinle.app', symlinks=True)
    candidate = Path(folder) / 'result.ipa'
    subprocess.run(['ditto', '-c', '-k', '--keepParent', str(payload), str(candidate)], check=True)
    with zipfile.ZipFile(candidate) as archive:
        assert archive.testzip() is None
        assert archive.read('Payload/Yinxinle.app/main.jsbundle') == (args.app / 'main.jsbundle').read_bytes()
    with tempfile.NamedTemporaryFile(prefix='.' + args.output.name + '-', dir=args.output.parent, delete=False) as stage:
        staged = Path(stage.name)
    try:
        shutil.copyfile(candidate, staged)
        os.replace(staged, args.output)
    finally:
        staged.unlink(missing_ok=True)
report = {'file': str(args.output), 'version': info['CFBundleShortVersionString'], 'build': info['CFBundleVersion'], 'bundleIdentifier': info['CFBundleIdentifier'], 'platform': 'iPhoneOS', 'minimumOS': args.minimum_os, 'binaries': binaries, 'bytes': args.output.stat().st_size, 'sha256': hashlib.sha256(args.output.read_bytes()).hexdigest(), 'mainBundleSHA256': hashlib.sha256((args.app / 'main.jsbundle').read_bytes()).hexdigest(), 'physicalDeviceTested': False, 'installation': 'TrollStore signs this unsigned device build on import'}
if args.report:
    args.report.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False, indent=2))
