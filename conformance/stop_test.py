#!/usr/bin/env python3
"""SIGTERM and `/_fileapi/shutdown` each stop the server within 100 ms.

    python3 conformance/stop_test.py [--new <binary>]
"""

import json
import os
import signal
import sys
import tempfile
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from link_test import Server  # noqa: E402

LIMIT_MS = 100


def stopped_within(server, start):
    """Milliseconds from `start` to the process exiting (10 s cap)."""
    server.process.wait(timeout=10)
    return (time.monotonic() - start) * 1000


def by_signal(binary, root):
    server = Server(binary, "term", root).start()
    try:
        time.sleep(0.3)
        start = time.monotonic()
        server.process.send_signal(signal.SIGTERM)
        return stopped_within(server, start)
    finally:
        server.stop()


def by_shutdown(binary, root):
    server = Server(binary, "shutdown", root)
    path = os.path.join(server.configdir, "shibafileserver.cfg")
    with open(path, encoding="utf-8") as handle:
        config = json.load(handle)
    config["shellpassword"] = "s"
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(config, handle)
    server.start()
    try:
        time.sleep(0.3)
        server.sign_in()
        status, _headers, payload = server.request(
            "POST", "/_fileapi/login", body=json.dumps({"password": "s", "logout": 0}).encode(),
            headers={"Content-Type": "application/json", "X-CSRF-Token": server.csrf},
        )
        if status != 200:
            raise RuntimeError("login answered {} {}".format(status, payload[:200]))
        server.sign_in()
        start = time.monotonic()
        status, _headers, payload = server.request(
            "POST", "/_fileapi/shutdown", body=b"{}",
            headers={"Content-Type": "application/json", "X-CSRF-Token": server.csrf},
        )
        if status != 200:
            raise RuntimeError("shutdown answered {} {}".format(status, payload[:200]))
        return stopped_within(server, start)
    finally:
        server.stop()


def main(argv):
    binary = "target/shiba/release/shibafileserver"
    if len(argv) == 2 and argv[0] == "--new":
        binary = argv[1]
    root = tempfile.mkdtemp(prefix="pfs-stop-")
    failures = 0
    for label, run in (("SIGTERM", by_signal), ("shutdown", by_shutdown)):
        taken = run(binary, root)
        verdict = "ok" if taken <= LIMIT_MS else "SLOW"
        failures += verdict != "ok"
        print("stop {}: {:.0f} ms {}".format(label, taken, verdict))
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
