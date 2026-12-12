"""Run an iOS background and late audio test using a new disposable simulator.

Pass the path of an exported Yinxinle.app and a new xcresult output path.
The temporary HTTPS endpoint only serves a bundled demo to loopback.
"""
import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import re
import shutil
import ssl
import subprocess
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
PACKAGE = "app.yinxinle.music"
DELAYS = {"/slow.wav": 4, "/later.wav": 8}


class DelayedAudio(BaseHTTPRequestHandler):
    def do_GET(self):
        self.serve(True)

    def do_HEAD(self):
        self.serve(False)

    def serve(self, body):
        if self.path not in DELAYS:
            return self.send_error(404)
        audio = self.server.audio
        size = len(audio)
        span = re.fullmatch(r"bytes=(\d+)-(\d*)", self.headers.get("Range", ""))
        start = int(span[1]) if span else 0
        end = min(size - 1, int(span[2])) if span and span[2] else size - 1
        if start > end:
            return self.send_error(416)
        # Leave Apple's two-byte probe and small index reads untouched.
        if body and end - start >= 4095:
            self.server.requested[self.path].set()
            print(f"{self.path} bytes {start}-{end}, waiting {DELAYS[self.path]} s", flush=True)
            time.sleep(DELAYS[self.path])
        try:
            self.send_response(206 if span else 200)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Type", "audio/wav")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Cache-Control", "no-store")
            if span:
                self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.end_headers()
            if body:
                for i in range(start, end + 1, 32768):
                    self.wfile.write(audio[i:min(i + 32768, end + 1)])
                    time.sleep(.08)
        except (ConnectionError, ssl.SSLError):
            # AVPlayer can cancel a read to switch songs or request a new range.
            print("Closed range", self.path, start, end, flush=True)


def sim(*args):
    return subprocess.check_output(["xcrun", "simctl", *args], text=True).strip()


def seed(device, port):
    container = Path(sim("get_app_container", device, PACKAGE, "data"))
    if device not in container.parts:
        raise RuntimeError("Unexpected simulator container")
    storage = container / "Library" / "Application Support" / PACKAGE / "RCTAsyncLocalStorage_V1"
    storage.mkdir(exist_ok=True, parents=True)
    tracks = [
        dict(id=f"slow{i}", title=title, artist="拾音", source="url", album="原创试听",
             cover=cover, duration=48, url=f"https://127.0.0.1:{port}/{name}.wav")
        for i, (name, title, cover) in enumerate([
            ("slow", "晚到的日光", "morning"), ("later", "等待夜色", "night")])
    ]
    queue = dict(queueIds=["demo-coast", "slow0", "slow1", "demo-forest"], queueTracks=tracks,
                 version=1, currentId="demo-coast", position=33, mode="order", volume=.35,
                 historyIds=[], lastPlayedId=None, nextTrackId=None, updatedAt=1)
    # Only create storage on this fresh installation, never replace a manifest.
    with (storage / "manifest.json").open("x") as f:
        json.dump({"yinxinle.player.v1": json.dumps(queue, ensure_ascii=False)}, f)


def run(app, result, model, runtime):
    with tempfile.TemporaryDirectory(prefix="soundpick-network-") as directory:
        tmp = Path(directory)
        shutil.copytree(HERE / "Host", tmp / "Host")
        shutil.copytree(HERE / "Scenarios", tmp / "Tests")
        shutil.copy(HERE / "project.yml", tmp)
        subprocess.run(["xcodegen", "generate"], cwd=tmp, check=True)
        cert, key = tmp / "localhost.crt", tmp / "localhost.key"
        subprocess.run(["openssl", "req", "-newkey", "rsa:2048", "-nodes", "-x509",
                        "-days", "1", "-subj", "/CN=localhost", "-keyout", key, "-out", cert,
                        "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
                        "-addext", "extendedKeyUsage=serverAuth",
                        "-addext", "basicConstraints=critical,CA:FALSE"], check=True)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(cert, key)
        with ThreadingHTTPServer(("127.0.0.1", 0), DelayedAudio) as server:
            server.audio = (HERE.parents[1] / "mobile/assets/audio/morning.wav").read_bytes()
            server.requested = {path: threading.Event() for path in DELAYS}
            server.socket = context.wrap_socket(server.socket, server_side=True)
            threading.Thread(target=server.serve_forever, daemon=True).start()
            device = sim("create", tmp.name, model, runtime)
            print("Disposable simulator", device, flush=True)
            try:
                sim("bootstatus", device, "-b")
                sim("install", device, str(app))
                sim("keychain", device, "add-root-cert", str(cert))
                seed(device, server.server_port)
                subprocess.run([
                    "xcodebuild", "-project", "YinxinleQA.xcodeproj", "-scheme", "YinxinleQA",
                    "-destination", f"platform=iOS Simulator,id={device}",
                    "-derivedDataPath", str(tmp / "derived"), "-resultBundlePath", result,
                    "-only-testing:QATests/BackgroundTests/testSlowTransition",
                    "-parallel-testing-enabled", "NO", "CODE_SIGNING_ALLOWED=NO", "-jobs", "2", "test",
                ], cwd=tmp, check=True)
                if not all(event.is_set() for event in server.requested.values()):
                    raise RuntimeError("Missing delayed audio requests")
            finally:
                server.shutdown()
                try:
                    sim("shutdown", device)
                finally:
                    sim("delete", device)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("result", type=Path)
    parser.add_argument("--model", default="com.apple.CoreSimulator.SimDeviceType.iPhone-17e")
    parser.add_argument("--runtime", default="com.apple.CoreSimulator.SimRuntime.iOS-27-0")
    args = parser.parse_args()
    if not (args.app / "Info.plist").is_file() or args.result.exists():
        parser.error("Provide an installed-format .app and an unused .xcresult path")
    run(args.app.resolve(), args.result.resolve(), args.model, args.runtime)
