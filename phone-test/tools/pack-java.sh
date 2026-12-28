#!/usr/bin/env bash
# Packs Termux's build of Java 21, made for Android, as the app's asset.
# pack-java.sh <arm64-v8a|x86_64> <a cacerts file>
set -euo pipefail
abi=$1 cacerts=$2
here=$(cd "$(dirname "$0")/.." && pwd)
case $abi in
  arm64-v8a) arch=aarch64
    sums="2cfd61fab6bdc76bc78030199f4b339aa641afd1ff3f21122a7ca018446a7a83 0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6 7988fa788ef48ab5da9660443905a2e4099ac36221739d72f5c39acc644b4d1c a1c6323eff4f660e16ae6f5832356444b3269c19a4f61146355a49e7c4be5ed1 e3027565ae50bcd8ba5113c988b589754ae192c9cc3e6afbe3e4ed7c06b2598e 53d0b84a7ba7459024257cb94d5b136fe13ef858567f65a8064b35950799f2ca" ;;
  x86_64) arch=x86_64
    sums="89d87fac2ec35148f76bbacbf425e036847e2207d1679d26d5ec60603e30de27 ffa9e4c87467b158b148d0ff92dda796aa038276c2075af3269cdcdb06f25797 778b109cb78719faaae0643eee943146a5ab1056bf607036c5ea258636d11868 3eb0c454676ad24d26c79601721b2eb3f9485c611ad0179fb86b17229344f46d 55ab8f16e492d6ed03c2e2bf701af52cf54a313442dd7adedd3d6f3e3eba2e4f c9bcd9a8067a19c9c0e4893a72d314a2e37d6b67ce8dd05c67b9bbacad044b4f" ;;
  *) echo "unknown: $abi" >&2; exit 1 ;;
esac
debs=(o/openjdk-21/openjdk-21_21.0.13.1 liba/libandroid-shmem/libandroid-shmem_0.7 liba/libandroid-spawn/libandroid-spawn_0.3
      libi/libiconv/libiconv_1.19.1 z/zlib/zlib_1.4 libc/libc++/libc++_30)
work=$(mktemp -d)
i=0
for sum in $sums; do
  curl -fsSL --retry 3 -o "$work/p.deb" "https://packages.termux.dev/apt/termux-main/pool/main/${debs[$i]}_$arch.deb"
  echo "$sum  $work/p.deb" | sha256sum -c -
  dpkg-deb -x "$work/p.deb" "$work/root"
  i=$((i + 1))
done
usr=$work/root/data/data/com.termux/files/usr
jdk=$(dirname "$(dirname "$(find "$usr/lib/jvm" -path '*/bin/java' | head -1)")")
[ -f "$jdk/lib/modules" ] || { echo "no Java in the package" >&2; exit 1; }
mkdir -p "$work/out/libs" "$work/out/jdk" "$here/app/src/main/assets"
# Without what running a server never uses. The list of trusted sites is a link
# into another app's folder, so it comes from this computer's Java instead.
rsync -rLp --exclude=/jmods --exclude=/demo --exclude=/man --exclude=/include \
  --exclude=/lib/src.zip --exclude=/lib/ct.sym --exclude=/lib/security/cacerts "$jdk/" "$work/out/jdk/" || [ $? -eq 23 ]
cp "$cacerts" "$work/out/jdk/lib/security/cacerts"
cp -L "$usr"/lib/*.so* "$work/out/libs/"
(cd "$work/out" && zip -qr "$work/java-$abi.zip" .)
mv -f "$work/java-$abi.zip" "$here/app/src/main/assets/java-$abi.zip"
ls -la "$here/app/src/main/assets"
