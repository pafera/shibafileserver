#!/usr/bin/env python3
"""Download link checks: a link is bound to the session key and the root.

Two servers with one root and the same session key accept each other's `?dl=`
links from a client that is not signed in; a third with another key refuses
them. Python 3 stdlib only.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import tempfile
import time

import http.client

# 128 hex characters, the length the loader insists on.
SESSION_KEY = "0" * 128
OTHER_KEY = "1" * 128

CONTENT = b"hello from the shared root\n"


class Fault(Exception):
    """The harness could not run the check."""


def free_port():
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


class Server:
    def __init__(self, binary, label, root, key=SESSION_KEY):
        self.binary = binary
        self.label = label
        self.sandbox = tempfile.mkdtemp(prefix="pfs-link-{}-".format(label))
        self.configdir = os.path.join(self.sandbox, "config")
        os.makedirs(self.configdir)
        self.root = root
        self.port = free_port()
        self.cookies = {}
        self.csrf = None
        self.process = None
        self.log = None
        with open(os.path.join(self.configdir, "shibafileserver.cfg"), "w", encoding="utf-8") as handle:
            json.dump({"serverroot": root, "port": self.port, "sessionkey": key,
                       "readpassword": "r", "enableprivatefiles": True}, handle)

    def start(self):
        self.log = open(os.path.join(self.sandbox, "server.log"), "wb")
        environment = dict(os.environ)
        environment["SHIBAFILESERVER_TLS_ENABLED"] = "0"
        self.process = subprocess.Popen(
            [self.binary, "config={}".format(self.configdir),
             "port={}".format(self.port), "noopen", "disablemdns", "ip=127.0.0.1"],
            stdout=self.log, stderr=subprocess.STDOUT, env=environment,
        )
        deadline = time.time() + 20
        while time.time() < deadline:
            if self.process.poll() is not None:
                raise Fault("{} exited at startup; see {}/server.log".format(self.label, self.sandbox))
            try:
                status, _headers, _body = self.request("GET", "/_fileapi/version")
            except OSError:
                time.sleep(0.05)
                continue
            if status == 200:
                return self
            time.sleep(0.05)
        raise Fault("{} never answered /_fileapi/version".format(self.label))

    def stop(self):
        if self.process is not None and self.process.poll() is None:
            self.process.terminate()
            try:
                self.process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=10)
        if self.log is not None:
            self.log.close()
        shutil.rmtree(self.sandbox, ignore_errors=True)

    def fetch(self, path):
        """A GET without the session cookie."""
        return self.request("GET", path, anonymous=True)

    def request(self, method, path, body=None, headers=None, anonymous=False):
        headers = dict(headers or {})
        if self.cookies and not anonymous:
            headers.setdefault("Cookie", "; ".join("{}={}".format(k, v) for k, v in self.cookies.items()))
        connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            connection.request(method, path, body=body, headers=headers)
            response = connection.getresponse()
            payload = response.read()
            for name, value in response.getheaders():
                if name.lower() != "set-cookie":
                    continue
                cookie = value.split(";", 1)[0]
                key, _, val = cookie.partition("=")
                self.cookies[key.strip()] = val.strip()
            return response.status, dict(response.getheaders()), payload
        finally:
            connection.close()

    def sign_in(self):
        """Fetches the page for its CSRF token, which is what a browser does."""
        status, _headers, body = self.request("GET", "/")
        if status != 200:
            raise Fault("{}: the page answered {}".format(self.label, status))
        match = re.search(rb'<meta name="csrf-token" content="([^"]+)"', body)
        if not match:
            raise Fault("{}: the page carries no csrf token".format(self.label))
        self.csrf = match.group(1).decode("utf-8")

    def mint(self, filepath):
        """Signs in, mints a download link and returns its path and query."""
        self.sign_in()
        status, _headers, payload = self.request(
            "POST", "/_fileapi/login", body=json.dumps({"password": "r", "logout": 0}).encode(),
            headers={"Content-Type": "application/json", "X-CSRF-Token": self.csrf},
        )
        if status != 200:
            raise Fault("{}: login answered {} {}".format(self.label, status, payload[:200]))
        self.sign_in()
        body = json.dumps({"filepath": filepath}).encode("utf-8")
        status, _headers, payload = self.request(
            "POST", "/_fileapi/downloadlink", body=body,
            headers={"Content-Type": "application/json", "X-CSRF-Token": self.csrf},
        )
        if status != 200:
            raise Fault("{}: downloadlink answered {} {}".format(self.label, status, payload[:200]))
        answer = json.loads(payload.decode("utf-8"))
        url = answer["url"]
        at = url.find("/", url.find("//") + 2)
        return url[at:]


def check(binary):
    """Returns a list of problems; empty means that every check passed."""
    problems = []

    def expect(label, want, got):
        if want != got:
            problems.append("{}: expected {!r}, got {!r}".format(label, want, got))

    sandbox = tempfile.mkdtemp(prefix="pfs-link-root-")
    root = os.path.join(sandbox, "root")
    os.makedirs(root)
    path = os.path.join(root, "a.txt")
    with open(path, "wb") as handle:
        handle.write(CONTENT)
    servers = []
    try:
        for label, key in (("one", SESSION_KEY), ("two", SESSION_KEY), ("other", OTHER_KEY)):
            servers.append(Server(binary, label, root, key))
            servers[-1].start()
        one, two, other = servers
        for minter, fetcher in ((one, one), (one, two), (two, one)):
            status, headers, payload = fetcher.fetch(minter.mint("/a.txt"))
            label = "{}'s link on {}".format(minter.label, fetcher.label)
            expect(label + " status", 200, status)
            expect(label + " body", CONTENT, payload)
            names = {name.lower(): value for name, value in headers.items()}
            expect(label + " disposition", 'inline; filename="a.txt"',
                   names.get("content-disposition"))
        expect("no link", 403, one.fetch("/a.txt")[0])
        link = one.mint("/a.txt")
        expect("a link signed with another key", 403, other.fetch(link)[0])
        tampered = link[:-1] + ("0" if link[-1] != "0" else "1")
        expect("a tampered link", 403, one.fetch(tampered)[0])
        os.rename(path, path + ".moved")
        expect("a link to a vanished file", 404, one.fetch(link)[0])
        return problems
    finally:
        for server in servers:
            server.stop()
        shutil.rmtree(sandbox, ignore_errors=True)
