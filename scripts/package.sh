#!/bin/sh
# Builds the release binaries and packs them into
# dist/shibafileserver-<version>-<os>-<arch>.tar.gz.
#
# The tarball is what someone downloads and unpacks: the server, the `pfs`
# client, the README and the licences. The browser assets are compiled into
# the server.
set -eu
cd "$(dirname "$0")/.."

version=$(sed -n 's/^version = "\(.*\)"$/\1/p' shiba.toml | head -1)
[ -n "$version" ] || { echo "package: no version in shiba.toml" >&2; exit 1; }

case $(uname -s) in
    Darwin) os=macos ;;
    Linux) os=linux ;;
    *) os=$(uname -s | tr '[:upper:]' '[:lower:]') ;;
esac

case $(uname -m) in
    arm64 | aarch64) arch=aarch64 ;;
    x86_64 | amd64) arch=x86_64 ;;
    *) arch=$(uname -m) ;;
esac

binary=target/shiba/release/shibafileserver
client=target/shiba/release/pfs

if [ -z "${PFS_SKIP_BUILD:-}" ]; then
    "${SHIBAC:-shibac}" build --release
fi

for built in "$binary" "$client"; do
    [ -x "$built" ] || { echo "package: $built is missing; build it first" >&2; exit 1; }
done

name=shibafileserver-$version-$os-$arch
stage=dist/$name
rm -rf "$stage"
mkdir -p "$stage"

cp "$binary" "$stage/shibafileserver"
cp README.md LICENSE THIRD-PARTY-NOTICES.md "$stage/"
cp "$client" "$stage/pfs"
chmod +x "$stage/pfs" "$stage/shibafileserver"

"$stage/shibafileserver" --version > /dev/null

tar -czf "dist/$name.tar.gz" -C dist "$name"

# sha256sum on Linux, shasum on macOS; both spell the digest the same way.
if command -v sha256sum > /dev/null 2>&1; then
    digest=$(sha256sum "dist/$name.tar.gz" | cut -d' ' -f1)
else
    digest=$(shasum -a 256 "dist/$name.tar.gz" | cut -d' ' -f1)
fi

printf '%s  %s\n' "$digest" "$name.tar.gz" | tee "dist/$name.tar.gz.sha256"
echo "package: dist/$name.tar.gz"
