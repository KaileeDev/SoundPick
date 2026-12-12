"""Check background advancement on a dedicated Android emulator playing a demo queue.

Open the full cover of a playing 48 s demo with another demo next in order.
Run: python3 scripts/qa-android-transition.py emulator-5586
The script seeks, presses Home and brings SoundPick back. It never resets storage.
Add --screen-off to allow two natural transitions without seeking and verify
that an external pause survives waking the emulator. Use a fresh demo queue.
"""
import argparse
import re
import subprocess
import time
import uuid
import xml.etree.ElementTree as ET

PACKAGE = "app.yinxinle.music"


def run(serial, screen_off=False):
    def shell(*args):
        return subprocess.check_output(
            ["adb", "-s", serial, "shell", *args], timeout=15, text=True
        )

    def media():
        dump = shell("dumpsys", "media_session")
        block = dump.partition("package=" + PACKAGE)[2].split("package=", 1)[0]
        status = re.search(r"state=PlaybackState \{state=(\w+)\(\d+\), position=(\d+)", block)
        song = re.search(r"metadata: .*?description=(.*?), 拾音, .*?原创试听", block)
        if not status or not song:
            raise RuntimeError("请先在专用模拟器顺序播放拾音原创试听队列")
        return song[1], status[1], int(status[2])

    def foreground():
        dump = shell("dumpsys", "activity", "activities")
        active = re.search(r"(?:topResumedActivity|mResumedActivity)=ActivityRecord\{[^\n]*?\bu\d+ ([^/ ]+)/", dump)
        return active[1] if active else None

    if shell("settings", "get", "secure", "user_setup_complete").strip() != "1":
        raise RuntimeError("请先完成专用模拟器的首次设置，确保主屏幕和媒体键可用")
    if foreground() != PACKAGE:
        raise RuntimeError("请在专用模拟器前台打开播放器")
    before, state, _ = media()
    if state != "PLAYING" or "Media button session is " + PACKAGE + "/" not in shell("dumpsys", "media_session"):
        raise RuntimeError("需要拾音作为当前活动媒体会话")
    if screen_off:
        def asleep():
            return "mWakefulness=Asleep" in shell("dumpsys", "power")

        if media()[2] > 35000:
            raise RuntimeError("请从试听曲前半段开始检测，预留熄屏时间")
        titles = [before]
        shell("input", "keyevent", "KEYCODE_SLEEP")
        try:
            time.sleep(2)
            if not asleep() or media()[:2] != (before, "PLAYING"):
                raise RuntimeError("熄屏时原曲没有继续播放")
            deadline = time.monotonic() + 120
            while time.monotonic() < deadline:
                current, status, _ = media()
                if not asleep():
                    raise RuntimeError("检测期间屏幕意外唤醒")
                if current != titles[-1] and status == "PLAYING":
                    titles.append(current)
                    if len(titles) == 3:
                        break
                time.sleep(2)
            if len(set(titles)) != 3:
                raise RuntimeError(f"熄屏期间未能连续切换两曲 {titles}")
            time.sleep(4)
            shell("cmd", "media_session", "dispatch", "pause")
            time.sleep(1)
            paused = media()
            if not asleep() or paused[:2] != (titles[-1], "PAUSED") or not 3000 <= paused[2] <= 16000:
                raise RuntimeError(f"熄屏后的系统暂停或走时异常 {paused}")
            time.sleep(4)
            if media() != paused:
                raise RuntimeError("熄屏暂停后进度发生变化")
        finally:
            shell("input", "keyevent", "KEYCODE_WAKEUP")
        time.sleep(2)
        if asleep() or media() != paused:
            raise RuntimeError("唤醒后未保留系统暂停位置")
        print(f"PASS screen off: {' → '.join(titles)}, still paused at {paused[2]} ms after wake")
        return
    # Android uiautomator cannot see an idle screen while the clock advances.
    shell("cmd", "media_session", "dispatch", "pause")
    path = f"/sdcard/soundpick-{uuid.uuid4().hex}.xml"
    try:
        time.sleep(.5)
        if media()[:2] != (before, "PAUSED"):
            raise RuntimeError("系统暂停未生效，无法核对播放器")
        output = shell("uiautomator", "dump", path)
        if "ERROR:" in output:
            raise RuntimeError("播放器未进入可读取状态，请检查模拟器负载")
        xml = shell("cat", path)
    finally:
        shell("cmd", "media_session", "dispatch", "play")
        shell("rm", "-f", path)
    if "</hierarchy>" not in xml:
        raise RuntimeError("无法读取播放器无障碍树")

    tree = ET.fromstring(xml[xml.index("<?xml"):xml.index("</hierarchy>") + len("</hierarchy>")])
    nodes = {node.get("content-desc", ""): node for node in tree.iter("node") if node.get("package") == PACKAGE}
    slider = next((node for label, node in nodes.items() if label.startswith("播放进度") and "0:48" in label), None)
    if slider is None or not {"播放模式：顺序循环", "开始播放", "下一首"}.issubset(nodes):
        raise RuntimeError("请打开正在播放的 48 秒试听曲封面并使用顺序循环")
    time.sleep(.5)
    if media()[:2] != (before, "PLAYING"):
        raise RuntimeError("系统媒体控制未恢复原曲")
    left, top, right, bottom = map(int, re.findall(r"\d+", slider.attrib["bounds"]))
    shell("input", "tap", str(int(left + (right - left) * .90)), str((top + bottom) // 2))
    time.sleep(.4)
    shell("input", "keyevent", "KEYCODE_HOME")
    try:
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            other = foreground()
            if other and other != PACKAGE:
                break
            time.sleep(.2)
        else:
            raise RuntimeError("按主页键后未确认离开播放器，不能计为后台切歌")
        if media()[0] != before:
            raise RuntimeError("进入后台前已经切歌，请重新检测")
        deadline = time.monotonic() + 18
        while time.monotonic() < deadline:
            after, state, position = media()
            if after != before and state == "PLAYING":
                if foreground() in (None, PACKAGE):
                    raise RuntimeError("切歌时未确认播放器在后台")
                # MediaSession may publish only a starting position and speed.
                # Sample the actual position by pausing via the system controller.
                time.sleep(3.5)
                shell("cmd", "media_session", "dispatch", "pause")
                time.sleep(.6)
                try:
                    paused, state, position = media()
                    if paused != after or state != "PAUSED" or not 2500 <= position < 18000:
                        raise RuntimeError(f"播放进度没有正确推进 {paused} {state} {position} ms")
                finally:
                    shell("cmd", "media_session", "dispatch", "play")
                time.sleep(.8)
                if media()[:2] != (after, "PLAYING"):
                    raise RuntimeError("系统媒体控制未恢复下一曲")
                print(f"PASS {before} → {after}, paused at {position} ms, resumed")
                return
            time.sleep(.7)
        raise RuntimeError(f"后台切歌或进度检查失败 {after} {state} {position} ms")
    finally:
        shell("am", "start", "-W", "-n", PACKAGE + "/.MainActivity")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("serial", help="专用 Android 模拟器序列号")
    parser.add_argument("--screen-off", action="store_true", help="熄屏自然跨曲两次，系统暂停后唤醒")
    args = parser.parse_args()
    if not re.fullmatch("emulator-[0-9]+", args.serial):
        parser.error("此测试只运行在专用模拟器")
    run(args.serial, args.screen_off)
