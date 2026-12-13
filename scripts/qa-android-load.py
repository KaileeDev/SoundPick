"""Time-bound two CPU workers on the dedicated demo AVD, never on the host.

python3 scripts/qa-android-load.py emulator-5588 --minutes 15 --order SONG1 ... SONG6
Add --quiet to measure with no guest workers for up to 360 minutes. Use the same AVD and queue for both.
"""
import argparse
from pathlib import Path
import re
import subprocess
import sys
import time


def run(args):
    if not re.fullmatch(r'emulator-\d+', args.serial):
        raise ValueError('Dedicated emulator required')
    adb = ['adb', '-s', args.serial]

    def shell(command):
        return subprocess.check_output([*adb, 'shell', command], timeout=15, text=True).strip()

    if shell('getprop ro.kernel.qemu') != '1' or shell('getconf _NPROCESSORS_ONLN') != '2':
        raise RuntimeError('Requires a two-core test emulator')
    if shell('pidof yes || true') or '原创试听' not in shell('dumpsys media_session'):
        raise RuntimeError('Use only a dedicated AVD playing the SoundPick demo queue')
    if shell('getconf CLK_TCK') != '100':
        raise RuntimeError('Unexpected guest clock')
    pid = shell('pidof app.yinxinle.music')
    if not pid.isdigit():
        raise RuntimeError('Expected one SoundPick process')
    js = shell(f'grep -l "^mqt_v_js" /proc/{pid}/task/*/comm | head -1')
    if not re.fullmatch(r'/proc/\d+/task/\d+/comm', js):
        raise RuntimeError('Unable to identify the JS thread')

    def sample():
        raw = shell(f'cat /proc/uptime; head -1 /proc/stat; '
                    f'cat /proc/{pid}/stat {js[:-4]}stat | cut -d" " -f 1,14,15; '
                    f'grep "^voluntary_ctxt_switches" {js[:-4]}status').splitlines()
        if len(raw) != 5:
            raise RuntimeError('Process or thread changed')
        uptime = float(raw[0].split()[0])
        cpu = list(map(int, raw[1].split()[1:9]))
        ticks = [sum(map(int, line.split()[1:])) for line in raw[2:4]]
        return uptime, sum(cpu), cpu[3], *ticks, int(raw[4].split()[-1])

    command = [sys.executable, str(Path(__file__).with_name('qa-android-interruption.py')),
               args.serial, '--minutes', str(args.minutes)]
    if args.order:
        command += ['--order', *args.order]
    worker = None
    try:
        if not args.quiet:
            limit = 60 * args.minutes + 45
            # A closed pipe ends the workers. The guest-side deadline covers
            # an unresponsive host even if this Python process is interrupted.
            worker = subprocess.Popen([*adb, 'shell', '-T',
                'nice -n 5 yes >/dev/null & first=$!; nice -n 5 yes >/dev/null & second=$!; '
                f'read -t {limit} stop; kill "$first" "$second" 2>/dev/null; wait'],
                stdin=subprocess.PIPE, text=True)
            time.sleep(1)
            if worker.poll() is not None or len(shell('pidof yes').split()) != 2:
                raise RuntimeError('Could not start both guest workers')
        print('Guest workers', 0 if args.quiet else 2, flush=True)
        before = sample()
        result = subprocess.run(command, timeout=60 * args.minutes + 90)
        elapsed, total, idle, app, js_ticks, switches = (b - a for a, b in zip(before, sample()))
        print(f'Guest {elapsed:.2f}s, non-idle {100*(total-idle)/total:.2f}%, '
              f'app CPU {app/100:.2f}s, JS CPU {js_ticks/100:.2f}s, JS voluntary switches {switches}')
        result.check_returncode()
        if worker and (worker.poll() is not None or len(shell('pidof yes').split()) != 2):
            raise RuntimeError('Guest load ended early')
    finally:
        if worker:
            worker.communicate('stop\n', timeout=15)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('--minutes', type=int, choices=range(1, 361), default=15, metavar='1..360')
    parser.add_argument('--order', nargs=6, metavar='TITLE')
    parser.add_argument('--quiet', action='store_true')
    options = parser.parse_args()
    if options.minutes > 60 and not options.quiet:
        parser.error('Guest CPU load is limited to 60 minutes. Use --quiet for longer playback.')
    run(options)
