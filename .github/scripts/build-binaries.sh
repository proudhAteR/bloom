#!/usr/bin/env bash
# Run from the repository root on Linux x64 after installing dependencies.
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p dist
mkdir "$work/assets"

# Pin the Linux signing tool and verify it before execution.
signer=apple-codesign-0.29.0-x86_64-unknown-linux-musl
curl --fail --silent --show-error --location --retry 3 \
  "https://github.com/indygreg/apple-platform-rs/releases/download/apple-codesign/0.29.0/$signer.tar.gz" \
  --output "$work/signer.tar.gz"
echo "dbe85cedd8ee4217b64e9a0e4c2aef92ab8bcaaa41f20bde99781ff02e600002  $work/signer.tar.gz" | sha256sum --check
tar -xzf "$work/signer.tar.gz" -C "$work" --strip-components=1 "$signer/rcodesign"

cp LICENSE "$work/"
for target in linux-x64-baseline linux-arm64 darwin-arm64 darwin-x64; do
  platform=${target%-baseline}
  binary="$work/$platform/bloom"
  mkdir "$work/$platform"
  bun build --compile --minify --target="bun-$target" index.ts --outfile "$binary"
  case "$platform" in
    darwin-*) "$work/rcodesign" sign "$binary" ;;
    linux-x64) "$binary" --version | grep -Fx "$(bun -p 'require("./package.json").version')" ;;
  esac
  test -x "$binary"
  tar -czf "$work/assets/bloom-$platform.tar.gz" -C "$work/$platform" bloom -C "$work" LICENSE
done

(cd "$work/assets" && sha256sum bloom-*.tar.gz > checksums.txt)
# Refuse to mix files from different builds.
mv -T "$work/assets" dist/release
