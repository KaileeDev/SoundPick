"""Check online EOF and standard media controls on an isolated Android emulator.

Prepare an ordered queue of four distinct 48-second test songs with a custom
source, play the first song, then run this script with the emulator serial and
the four titles in order. No user library or physical device should be used.
"""
import argparse
import re
import subprocess
import time


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def run(serial, order):
    require(re.fullmatch(r'emulator-\d+', serial) and len(set(order)) == 4, 'Expected emulator and four distinct songs')

    def shell(*args):
        return subprocess.check_output(['adb', '-s', serial, 'shell', *args], text=True, timeout=10)

    package = 'app.yinxinle.music'
    require(shell('getprop', 'ro.kernel.qemu').strip() == '1', 'Emulator required')
    pid = shell('pidof', package).strip()
    require(pid.isdigit(), 'Single app process required')
    start = time.monotonic()

    def media():
        dump = shell('dumpsys', 'media_session')
        require('Media button session is ' + package + '/' in dump, 'Unexpected active media session')
        block = dump.partition('package=' + package)[2].split('package=', 1)[0]
        state = re.search(r'state=PlaybackState \{state=(\w+)\(\d+\), position=(\d+).*?actions=(\d+)', block)
        title = re.search(r'metadata: .*?description=(.*?), ', block)
        require(title and state and title[1] in order, 'Missing test session')
        require(int(state[3]) & 48 == 48, 'Standard previous/next actions missing')
        return title[1], state[1], int(state[2])

    def asleep():
        require('mWakefulness=Asleep' in shell('dumpsys', 'power'), 'Screen woke up')
        require(shell('pidof', package).strip() == pid, 'Process restarted')

    def wait_for(index, seconds):
        deadline = time.monotonic() + seconds
        while time.monotonic() < deadline:
            asleep()
            song, state, pos = media()
            if song == order[index] and state == 'PLAYING' and pos < 8000:
                print(round(time.monotonic() - start, 2), index + 1, state, pos, flush=True)
                return pos
            time.sleep(.25 if seconds < 20 else 1)
        raise RuntimeError('Did not start expected song ' + str(index + 1))

    song, state, pos = media()
    require(song == order[0] and state == 'PLAYING' and pos < 40000, 'Start first song before 40 seconds')
    print('Initial', state, pos, flush=True)
    shell('input', 'keyevent', 'KEYCODE_HOME')
    shell('input', 'keyevent', 'KEYCODE_SLEEP')
    try:
        # Wait for the display to finish entering sleep (Dozing → Asleep).
        deadline = time.monotonic() + 5
        while 'mWakefulness=Asleep' not in shell('dumpsys', 'power'):
            require(time.monotonic() < deadline, 'Screen never entered sleep')
            time.sleep(.15)
        asleep()
        require(media()[:2] == (song, 'PLAYING'), 'Song changed before sleep')
        for index in (1, 2):
            wait_for(index, 65)
        shell('cmd', 'media_session', 'dispatch', 'next')
        wait_for(3, 12)
        # Use the system media dispatcher while asleep. InputManager may
        # block waiting for a focused display before delivering a keyevent.
        time.sleep(.45)
        shell('cmd', 'media_session', 'dispatch', 'previous')
        wait_for(2, 12)
        time.sleep(.45)
        shell('cmd', 'media_session', 'dispatch', 'next')
        starting_position = wait_for(3, 12)
        # Rapid skips can republish the new title with the preceding
        # position. Allow a full 4 seconds even beyond that initial reading.
        time.sleep(4 + starting_position / 1000)
        asleep()
        song, state, pos = media()
        require(song == order[3] and state == 'PLAYING', 'Unexpected song or state')
        shell('cmd', 'media_session', 'dispatch', 'pause')
        # Media3 can publish state later than the actual pause. Check both
        # the publication and a position bound measured from track start.
        deadline = time.monotonic() + 4
        stopped = media()
        while stopped[:2] != (song, 'PAUSED'):
            require(time.monotonic() < deadline, 'Pause failed')
            asleep()
            time.sleep(.15)
            stopped = media()
        require(stopped[2] <= starting_position + 5000, 'Playback continued after pause')
        # dumpsys reports the last published position, which may be zero
        # until pause. Compare two actual state changes on the same song.
        print('Pause sample', starting_position, stopped[2], flush=True)
        require(stopped[2] - starting_position > 2500, 'No playback progress')
        time.sleep(4)
        asleep()
        require(media() == stopped, 'Resumed after pause')
    finally:
        shell('input', 'keyevent', 'KEYCODE_WAKEUP')
    time.sleep(2)
    require(media() == stopped, 'Position changed after wake')
    print('PASS two natural transitions, next/previous/next, paused at', stopped[2], 'ms')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('serial')
    parser.add_argument('order', nargs=4)
    args = parser.parse_args()
    run(args.serial, args.order)
