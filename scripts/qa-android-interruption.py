"""Call and screen-off checks for a disposable emulator, playing built-in demos only.

Start a 48 s demo in the normal sequential demo queue. Example:
python3 scripts/qa-android-interruption.py emulator-5586 --calls
python3 scripts/qa-android-interruption.py emulator-5586 --calls-from-sleep
python3 scripts/qa-android-interruption.py emulator-5586 --minutes 15
For a recommendation queue use --order with the six displayed titles in order.
The emulator console simulates incoming calls, without using a real phone.
"""
import argparse
import re
import subprocess
import time

PACKAGE = 'app.yinxinle.music'
DEMOS = ['海风来信', '日光落在窗边', '走进一片绿', '远山与回声', '晚安，月亮', '风经过的地方']
NUMBER = '5550100'


def run(serial, calls, minutes, order, focus, calls_from_sleep=False):
    if not re.fullmatch(r'emulator-\d+', serial):
        raise ValueError('Only a disposable Android emulator is supported')

    def adb(*args, stdin=None):
        return subprocess.check_output(['adb', '-s', serial, *args], input=stdin, text=True, timeout=20)

    def shell(*args):
        return adb('shell', *args)

    if shell('getprop', 'ro.kernel.qemu').strip() != '1':
        raise RuntimeError('Emulator required')

    def media():
        dump = shell('dumpsys', 'media_session')
        data = dump.partition('package=' + PACKAGE)[2].split('package=', 1)[0]
        song = re.search(r'metadata: .*?description=(.*?), 拾音, .*?原创试听', data)
        status = re.search(r'state=PlaybackState \{state=(\w+)\(\d+\), position=(\d+)', data)
        if not song or song[1] not in DEMOS or not status:
            raise RuntimeError('Expected the SoundPick demo session')
        return song[1], status[1], int(status[2])

    def require(condition, description):
        if not condition:
            raise RuntimeError(description)

    def dispatch(key):
        require('Media button session is ' + PACKAGE + '/' in shell('dumpsys', 'media_session'),
                'SoundPick is not the active session')
        shell('cmd', 'media_session', 'dispatch', key)

    def expect(state, seconds=12):
        deadline = time.monotonic() + seconds
        while True:
            current = media()
            if current[1] == state:
                return current
            require(time.monotonic() < deadline, f'Expected {state}, got {current}')
            time.sleep(.5)

    def read_power():
        dump = shell('dumpsys', 'power')
        return 'mWakefulness=Asleep' in dump, bool(re.search(r'PARTIAL_WAKE_LOCK\s+.*ExoPlayer:WakeLockManager', dump))

    def wait_asleep():
        deadline = time.monotonic() + 15
        while not read_power()[0]:
            require(time.monotonic() < deadline, 'Screen did not reach Asleep')
            time.sleep(.25)

    def gsm(action):
        require('OK' in adb('emu', 'gsm', action, NUMBER).splitlines(), 'GSM ' + action + ' failed')

    def direct_pause():
        match = re.search(r'tag=([^,]+), package=app\.yinxinle\.music\b', shell('cmd', 'media_session', 'list-sessions'))
        require(match is not None, 'Missing session tag')
        adb('shell', 'cmd', 'media_session', 'monitor', match[1], stdin='pause\nq\n')

    def check_call(mode):
        initial = expect('PLAYING')
        uid = re.search(r'uid:(\d+)', shell('cmd', 'package', 'list', 'packages', '-U', PACKAGE))
        require(uid is not None, 'Missing SoundPick UID')

        def audio_states():
            # Only this emulator's SoundPick AudioTracks, excluding the dialer.
            return re.findall(r'AudioPlaybackConfiguration .*?type:android\.media\.AudioTrack '
                              rf'u/pid:{uid[1]}/\d+ state:(\w+)', shell('dumpsys', 'audio'))

        def paused_sample():
            states = audio_states()
            require('paused' in states and 'started' not in states, f'Unexpected AudioTrack states {states}')
            current = media()
            require(current[:2] == stopped[:2], f'Song or pause changed during call: {current}')
            return current

        require('started' in audio_states(), 'No active SoundPick AudioTrack before call')
        gsm('call')
        try:
            stopped = expect('PAUSED')
            require(stopped[0] == initial[0], 'Song changed during focus loss')
            if mode == 'resume':
                gsm('accept')
                # Telecom switches from ringtone to voice. MediaSession can publish
                # a final millisecond-scale correction while AudioTrack stays paused.
                first = stopped
                for _ in range(4):
                    time.sleep(.4)
                    observed = paused_sample()
                    require(abs(observed[2] - first[2]) <= 20,
                            f'Progress during call setup: {first} -> {observed}')
                stopped = observed
                print('Call setup, AudioTrack paused, position ms', first[2], '->', stopped[2], flush=True)
            # Require both the actual output and the exact position to stay paused
            # for four more seconds. Explicit pause and hangup use the same position.
            for i in range(8):
                if i == 4 and mode == 'controller':
                    direct_pause()
                time.sleep(.5)
                current = paused_sample()
                require(stopped == current, f'Time changed during call: {stopped} -> {current}')
        finally:
            gsm('cancel')
        if mode == 'resume':
            require(expect('PLAYING')[0] == stopped[0], 'Different song resumed')
            time.sleep(2)
            dispatch('pause')
            end = expect('PAUSED')
            require(end[0] == stopped[0] and 1000 < end[2] - stopped[2] < 9000, f'Bad resume {end}')
        else:
            time.sleep(5)
            end = media()
            require(stopped == end, f'Unexpected restart after {mode} pause: {stopped} -> {end}')
        print(f'PASS {mode}: {stopped} -> {end}', flush=True)

    if calls_from_sleep:
        require(not re.search(r'inbound|outbound', adb('emu', 'gsm', 'list')), 'Existing simulated call')
        require(read_power()[0] is False, 'Start with screen on')
        if media()[1] == 'PAUSED':
            dispatch('play')
        initial = expect('PLAYING')
        shell('input', 'keyevent', 'KEYCODE_SLEEP')
        try:
            wait_asleep()
            time.sleep(2)
            require(read_power()[0] and media()[:2] == initial[:2], 'Playback changed before ring')
            print('PASS Asleep before incoming call', initial, flush=True)
            # Telecom may wake the display to show the incoming call.
            check_call('resume')
            paused = media()
        finally:
            shell('input', 'keyevent', 'KEYCODE_WAKEUP')
        time.sleep(3)
        require(not read_power()[0] and media() == paused, 'Pause changed after waking')
        print('PASS stable after wake', paused, flush=True)
    if calls:
        require(not re.search(r'inbound|outbound', adb('emu', 'gsm', 'list')), 'Existing simulated call')
        # During a GSM call Android gives Telecom global media key priority.
        # Target the music session directly for the explicit pause.
        for mode in ['resume', 'controller']:
            if media()[1] == 'PAUSED':
                dispatch('play')
            time.sleep(1)
            check_call(mode)
        # A new call while paused must not resume a previously interrupted song.
        paused = media()
        gsm('call')
        try:
            time.sleep(3)
        finally:
            gsm('cancel')
        time.sleep(4)
        require(paused == media(), 'An already paused session was resumed')
        print('PASS already paused', paused, flush=True)
    if focus:
        # Use a silent test activity instead of Telecom so global pause is delivered.
        helper = 'app.soundpick.qa.focus'
        def has_window(package):
            return any('mCurrentFocus=' in line and package + '/' in line
                       for line in shell('dumpsys', 'window').splitlines())

        require(shell('pm', 'path', helper).startswith('package:'), 'Run via qa-android-focus.sh')
        require(not read_power()[0] and has_window(PACKAGE),
                'Unlock the emulator and bring SoundPick to the foreground before testing focus')
        for mode in ('transient', 'pause', 'permanent'):
            if media()[1] == 'PAUSED':
                dispatch('play')
            expect('PLAYING')
            time.sleep(1)
            shell('am', 'start', '-W', '-n', helper + '/.FocusActivity', '--ez', 'permanent',
                  'true' if mode == 'permanent' else 'false')
            try:
                paused = expect('PAUSED')
                if mode == 'pause':
                    dispatch('pause')
                time.sleep(2)
                require(has_window(helper), 'Test activity lost its window before the focus check')
                current = media()
                require(current == paused, f'Playback changed while another app held focus: {paused} -> {current}')
            finally:
                shell('am', 'force-stop', helper)
            if mode == 'transient':
                require(expect('PLAYING')[0] == paused[0], 'Did not resume the interrupted track')
                time.sleep(1)
                dispatch('pause')
                require(expect('PAUSED')[2] > paused[2], 'Clock did not advance after focus gain')
            else:
                time.sleep(4)
                require(media() == paused, f'Unexpected resume after {mode}: {paused} -> {media()}')
            print('PASS focus', mode, paused, flush=True)

    if minutes:
        require(not read_power()[0], 'Start with screen on')
        if media()[1] == 'PAUSED':
            dispatch('play')
        first = expect('PLAYING')
        titles = [first[0]]
        last_change = time.monotonic()
        samples = 0
        session_pid = shell('pidof', PACKAGE).strip()
        require(session_pid.isdigit(), 'Expected one player process')
        next_checkpoint = 0
        print('START', first, flush=True)
        shell('input', 'keyevent', 'KEYCODE_SLEEP')
        try:
            wait_asleep()
            start = time.monotonic()
            previous, sampled = first, start
            largest_gap = 0.
            print('Asleep confirmed, starting timer', flush=True)
            while time.monotonic() - start < minutes * 60:
                require(read_power()[0], 'Screen woke during soak')
                current = media()
                now = time.monotonic()
                largest_gap = max(largest_gap, now - sampled)
                # Report observation times, not inferred audio start times. A
                # new title first seen after the deadline still fails the run.
                require(now - last_change < 65,
                        f'65 s deadline missed: {previous} at {sampled - start:.2f}s -> '
                        f'{current} at {now - start:.2f}s, gap since last transition {now - last_change:.2f}s')
                previous, sampled = current, now
                if current[1] == 'PLAYING' and current[0] != titles[-1]:
                    require(current[0] == order[(order.index(titles[-1]) + 1) % len(order)],
                            f'Unexpected sequence {titles[-1]} -> {current}')
                    titles.append(current[0])
                    print(round(now - start, 1), 's', len(titles) - 1, current[0], flush=True)
                    last_change = now
                if now - start >= next_checkpoint:
                    require(shell('pidof', PACKAGE).strip() == session_pid, 'Player process changed')
                    memory = shell('cat', f'/proc/{session_pid}/status')
                    rss = re.search(r'VmRSS:\s+(\d+) kB', memory)
                    print('Checkpoint', round(now - start, 1), 's, player RSS KiB',
                          rss[1] if rss else 'unknown', 'transitions', len(titles) - 1, flush=True)
                    next_checkpoint += 900
                samples += 1
                time.sleep(.5 if now - last_change >= 60 else 3)
            expect('PLAYING')
            require(shell('pidof', PACKAGE).strip() == session_pid, 'Player process changed')
            print('Playback window', round(time.monotonic() - start, 1), 's before pause,',
                  'largest sampling gap', round(largest_gap, 2), 's', flush=True)
            require(len(titles) > 1, 'No transition')
            dispatch('pause')
            paused = expect('PAUSED')
            time.sleep(4)
            require(read_power() == (True, False), 'Wake lock was retained or screen woke')
            require(media() == paused, 'Position changed after pause')
            print('Screen off', round(time.monotonic()-start, 1), 'seconds, samples', samples,
                  'transitions', len(titles)-1, 'pause released playback wake lock', flush=True)
        finally:
            shell('input', 'keyevent', 'KEYCODE_WAKEUP')
        time.sleep(3)
        require(not read_power()[0] and media() == paused, 'Wake changed pause')
        print('PASS after wake', paused, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('--calls', action='store_true')
    parser.add_argument('--calls-from-sleep', action='store_true', help='Ring while screen is asleep')
    parser.add_argument('--focus', action='store_true', help='Use only via qa-android-focus.sh')
    parser.add_argument('--minutes', type=int, choices=range(1, 361), metavar='1..360', default=None)
    parser.add_argument('--order', nargs=6, default=DEMOS, metavar='TITLE')
    args = parser.parse_args()
    if sorted(args.order) != sorted(DEMOS):
        parser.error('Use all six distinct demo tracks in the order shown in the queue')
    if not (args.minutes or args.calls or args.focus or args.calls_from_sleep):
        parser.error('Select --calls, --calls-from-sleep, --focus or --minutes')
    run(args.serial, args.calls, args.minutes, args.order, args.focus, args.calls_from_sleep)
