#!/usr/bin/env python3
"""Command line checks: arguments, exit codes and messages.

`run.py` runs this as one more case. `--help` and the error messages are text
that a script may read, so they are compared with `expected/cli.json`; the
other checks look at the shape of the output. The `pfs` client next to the
server binary runs against a stub server that issues a CSRF token.

    python3 conformance/cli_test.py [--record] [<server binary>]

Python 3 stdlib only.
"""

import http.server
import json
import os
import re
import subprocess
import sys
import threading

RECORDING = os.path.join(os.path.dirname(os.path.abspath(__file__)), "expected", "cli.json")

VERSION = re.compile(r"ShibaFileServer \d+\.\d+\.\d+\S*")
SECRET = re.compile(r"\b[A-Z2-7]{32}\b")
TOKEN = re.compile(r"\b[0-9a-f]{64}\b")


def run(binary, args, stdin=b"", timeout=20, env=None):
    """Runs `binary` with `args`, returning (code, stdout, stderr)."""
    proc = subprocess.run(
        [binary] + args,
        input=stdin,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        timeout=timeout,
    )
    return (
        proc.returncode,
        proc.stdout.decode("utf-8", "replace"),
        proc.stderr.decode("utf-8", "replace"),
    )


def normalise(text):
    """Replaces the version number."""
    return VERSION.sub("ShibaFileServer <ver>", text)


def check_version(new, problems):
    code, out, err = run(new, ["--version"])
    if code != 0:
        problems.append("--version exits {} instead of 0".format(code))
    if not re.match(r"^ShibaFileServer \d+\.\d+\.\d+\S*\n$", out):
        problems.append("--version prints {!r}".format(out))
    if err != "":
        problems.append("--version writes to stderr: {!r}".format(err))


def server_texts(binary):
    """What `--help` and a wrong argument print, as `{label: [code, out, err]}`."""
    seen = {}
    for args in (["--help"], ["-h"], ["bogusflag"], ["disbaledelete"]):
        code, out, err = run(binary, args)
        seen[args[0]] = [code, normalise(out), normalise(err)]
    return seen


def check_newtoken(new, problems):
    code, out, err = run(new, ["newtoken"])
    if code != 0:
        problems.append("newtoken exits {}".format(code))
    if not out.startswith("ShibaFileServer "):
        problems.append("newtoken does not lead with the product name")
    if "— new API token" not in out:
        problems.append("newtoken does not name what it minted")
    if 'Add it to "tokens" in shibafileserver.cfg:' not in out:
        problems.append("newtoken does not say where the stanza goes")
    tokens = TOKEN.findall(out)
    if len(tokens) < 2:
        problems.append("newtoken prints no 64-hex token (found {})".format(len(tokens)))
    elif tokens[0] != tokens[1]:
        problems.append("newtoken's stanza does not carry the printed token")
    for field in ('"name":', '"token":', '"root":', '"level":', '"expires":'):
        if field not in out:
            problems.append("newtoken's stanza is missing {}".format(field))
    if err != "":
        problems.append("newtoken writes to stderr: {!r}".format(err))


def check_newtotp(new, problems):
    code, out, err = run(new, ["newtotp"])
    if code != 0:
        problems.append("newtotp exits {}".format(code))
    if not out.startswith("A new shell-tier second factor:"):
        problems.append("newtotp does not lead with what it minted")
    secrets = SECRET.findall(out)
    if not secrets:
        problems.append("newtotp prints no 32-character base32 secret")
    else:
        secret = secrets[0]
        if "otpauth://totp/" not in out or secret not in out.split("otpauth://totp/")[-1]:
            problems.append("newtotp's otpauth URI does not carry the secret")
        if "issuer=ShibaFileServer&digits=6&period=30" not in out:
            problems.append("newtotp's otpauth URI has the wrong parameters")
        if '"totpsecret": "{}"'.format(secret) not in out:
            problems.append("newtotp does not print the config stanza")
    if err != "":
        problems.append("newtotp writes to stderr: {!r}".format(err))


PFS_VERSION = re.compile(r"(client for ShibaFileServer) \d+\.\d+\.\d+\S*")


def pfs_normalise(text):
    return PFS_VERSION.sub(r"\1 <ver>", text)


class StubHandler(http.server.BaseHTTPRequestHandler):
    """Issues a CSRF token; refuses everything else without a credential."""

    protocol_version = "HTTP/1.1"

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or 0)
        if length:
            self.rfile.read(length)
        if self.path == "/_fileapi/csrftoken":
            status, body = 200, b'{"csrf_token":"stub"}'
        elif not self.headers.get("X-Shiba-Password"):
            status, body = 403, b'{"error":"a credential is required"}'
        else:
            status, body = 200, b'{"errors":["stub refuses"]}'
        self.send_response(status)
        if status == 200 and self.path == "/_fileapi/csrftoken":
            self.send_header("Set-Cookie", "session=stub; Path=/")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *args):
        pass


def pfs_env(**values):
    env = {k: v for k, v in os.environ.items() if not k.startswith("PFS_")}
    env.update(values)
    return env


def pfs_texts(binary):
    """What `pfs` prints without a usable server, as `{label: [code, out, err]}`."""
    seen = {}
    stub = http.server.ThreadingHTTPServer(("127.0.0.1", 0), StubHandler)
    threading.Thread(target=stub.serve_forever, daemon=True).start()
    base = "http://127.0.0.1:{}".format(stub.server_address[1])
    cases = [
        ("no args", [], pfs_env()),
        ("--help", ["--help"], pfs_env()),
        ("--version", ["--version"], pfs_env()),
        ("unknown command", ["frob"], pfs_env(PFS_SERVER=base, PFS_TOKEN="x")),
        ("no PFS_SERVER", ["ls"], pfs_env(PFS_TOKEN="x")),
        ("no PFS_TOKEN", ["ls"], pfs_env(PFS_SERVER=base)),
        ("https, no pin", ["ls"], pfs_env(PFS_SERVER="https://127.0.0.1:1")),
    ]
    try:
        for label, args, env in cases:
            code, out, err = run(binary, args, env=env)
            seen["pfs " + label] = [code, pfs_normalise(out), pfs_normalise(err)]
    finally:
        stub.shutdown()
    return seen


def sibling_pfs(binary):
    return os.path.join(os.path.dirname(os.path.abspath(binary)), "pfs")


def observed(server):
    seen = server_texts(server)
    seen.update(pfs_texts(sibling_pfs(server)))
    return seen


def check(server):
    """Every command line check, as a list of problems (empty means none)."""
    problems = []
    check_version(server, problems)
    check_newtoken(server, problems)
    check_newtotp(server, problems)
    if not os.path.isfile(sibling_pfs(server)):
        return problems + ["no pfs binary at {}".format(sibling_pfs(server))]
    with open(RECORDING, encoding="utf-8") as handle:
        expected = json.load(handle)
    seen = observed(server)
    for label in sorted(set(expected) | set(seen)):
        if expected.get(label) != seen.get(label):
            problems.append("{}:\n    expected: {!r}\n    got:      {!r}".format(
                label, expected.get(label), seen.get(label)))
    return problems


def record(server):
    with open(RECORDING, "w", encoding="utf-8") as handle:
        json.dump(observed(server), handle, indent=2, ensure_ascii=False, sort_keys=True)
        handle.write("\n")


def main(argv):
    names = [arg for arg in argv if arg != "--record"]
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    server = names[0] if names else os.path.join(
        root, "target", "shiba", "release", "shibafileserver")
    if "--record" in argv:
        record(server)
    problems = check(server)
    for problem in problems:
        print(problem)
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
