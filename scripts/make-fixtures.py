#!/usr/bin/env python3
"""Writes the archive, book and rename fixtures that the conformance cases read.

Run from the repository root: `python3 scripts/make-fixtures.py`. The output is
committed, so the harness needs no generator at run time; this script exists so
the bytes can be regenerated and reviewed rather than being an opaque blob.
"""
import gzip
import io
import os
import struct
import tarfile
import zipfile
import zlib

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")


def png(width, height, shade):
    """A tiny RGB PNG, so an image entry has real image bytes."""
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    raw = b""
    for _ in range(height):
        raw += b"\x00" + bytes([shade, shade, shade]) * width
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )


def write_zip(path, entries):
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, data in entries:
            info = zipfile.ZipInfo(name)
            info.external_attr = (0o40755 if name.endswith("/") else 0o100644) << 16
            archive.writestr(info, data)


def write_tar_gz(path, entries):
    plain = io.BytesIO()
    with tarfile.open(fileobj=plain, mode="w") as archive:
        for name, data in entries:
            info = tarfile.TarInfo(name)
            if name.endswith("/"):
                info.type = tarfile.DIRTYPE
                info.mode = 0o755
                archive.addfile(info)
                continue
            info.size = len(data)
            info.mode = 0o644
            info.mtime = 1700000000
            archive.addfile(info, io.BytesIO(data))
    with open(path, "wb") as handle:
        handle.write(gzip.compress(plain.getvalue(), 9, mtime=0))


def main():
    archive_dir = os.path.join(ROOT, "conformance", "fixtures", "archive")
    rename_dir = os.path.join(ROOT, "conformance", "fixtures", "rename")
    os.makedirs(archive_dir, exist_ok=True)
    os.makedirs(rename_dir, exist_ok=True)

    bundle = [
        ("a.txt", b"hello\n"),
        ("dir/", b""),
        ("dir/b.txt", b"world\n"),
        ("pic.png", png(2, 2, 120)),
    ]
    write_zip(os.path.join(archive_dir, "bundle.zip"), bundle)
    write_tar_gz(os.path.join(archive_dir, "bundle.tar.gz"), bundle)

    write_zip(
        os.path.join(archive_dir, "evil.zip"),
        [("ok.txt", b"fine\n"), ("../evil", b"bad\n")],
    )

    write_zip(
        os.path.join(archive_dir, "book.cbz"),
        [
            ("page10.png", png(2, 2, 30)),
            ("page2.png", png(2, 2, 20)),
            ("page1.png", png(2, 2, 10)),
            ("__MACOSX/page1.png", b"ignored"),
        ],
    )

    container = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b'<container version="1.0" '
        b'xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n'
        b'  <rootfiles>\n'
        b'    <rootfile full-path="OEBPS/content.opf" '
        b'media-type="application/oebps-package+xml"/>\n'
        b'  </rootfiles>\n'
        b'</container>\n'
    )
    package = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b'<package xmlns="http://www.idpf.org/2007/opf" version="3.0" '
        b'unique-identifier="bookid">\n'
        b'  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n'
        b'    <dc:title>Shorts &amp; Poems</dc:title>\n'
        b'  </metadata>\n'
        b'  <manifest>\n'
        b'    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>\n'
        b'    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>\n'
        b'    <item id="css" href="style.css" media-type="text/css"/>\n'
        b'  </manifest>\n'
        b'  <spine>\n'
        b'    <itemref idref="ch1"/>\n'
        b'    <itemref idref="ch2"/>\n'
        b'  </spine>\n'
        b'</package>\n'
    )
    chapter = (
        b'<?xml version="1.0" encoding="UTF-8"?>\n'
        b'<html xmlns="http://www.w3.org/1999/xhtml"><body>'
        b'<p>chapter text</p></body></html>\n'
    )
    with zipfile.ZipFile(
        os.path.join(archive_dir, "book.epub"), "w", zipfile.ZIP_DEFLATED
    ) as archive:
        archive.writestr("mimetype", b"application/epub+zip")
        archive.writestr("META-INF/container.xml", container)
        archive.writestr("OEBPS/content.opf", package)
        archive.writestr("OEBPS/ch1.xhtml", chapter)
        archive.writestr("OEBPS/ch2.xhtml", chapter.replace(b"chapter", b"second"))
        archive.writestr("OEBPS/style.css", b"body { margin: 0 }\n")

    with open(os.path.join(archive_dir, "notes.txt"), "w", encoding="utf-8") as handle:
        handle.write("not an archive\n")

    for name, text in (("a.txt", "alpha\n"), ("b.txt", "bravo\n"), ("c.txt", "charlie\n")):
        with open(os.path.join(rename_dir, name), "w", encoding="utf-8") as handle:
            handle.write(text)


if __name__ == "__main__":
    main()
