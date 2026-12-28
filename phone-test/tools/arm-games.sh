#!/usr/bin/env bash
# Starts a game's PC server on an ARM computer through Box64, and notes how long
# it took and how much memory it used. A phone is slower than this computer, so
# this shows whether it works at all and what it needs, not how fast it will be.
# arm-games.sh <terraria|valheim|core-keeper|palworld>
set -uo pipefail
game=$1; dir=$PWD/game; mkdir -p "$dir/save"; log=$PWD/$game.log
steam() {
  curl -fsSL -o dd.zip https://github.com/SteamRE/DepotDownloader/releases/download/DepotDownloader_3.4.0/DepotDownloader-linux-arm64.zip && unzip -q dd.zip -d dd && chmod +x dd/DepotDownloader || return 1
  for app in "$@"; do ./dd/DepotDownloader -app "$app" -os linux -osarch 64 -dir "$dir" > "download-$app.log" 2>&1 || tail -5 "download-$app.log"; done
}
case $game in
  terraria)
    name=$(curl -fsSL -A hearthost https://terraria.org/api/get/dedicated-servers-names | grep -oE 'terraria-server-[0-9]+\.zip' | head -1)
    curl -fsSL -A hearthost -o t.zip "https://terraria.org/api/download/pc-dedicated-server/$name" && unzip -q t.zip -d t && cp -r t/*/Linux/. "$dir"
    program=TerrariaServer.bin.x86_64; args=(-autocreate 2 -world "$dir/save/world.wld" -worldname Test -maxplayers 8 -port 7777 -lang en-US); ready='Server started' ;;
  valheim)
    steam 896660 1006
    export SteamAppId=892970 LD_LIBRARY_PATH=$dir/linux64:$dir
    program=valheim_server.x86_64; args=(-nographics -batchmode -name Test -port 2456 -world Test -password hearth123 -savedir "$dir/save" -public 0); ready='Game server connected' ;;
  core-keeper)
    steam 1963720 1006
    export SteamAppId=1621690 LD_LIBRARY_PATH=$dir/linux64:$dir
    Xvfb :99 -screen 0 640x480x24 > /dev/null 2>&1 &
    export DISPLAY=:99; sleep 2
    program=CoreKeeperServer; args=(-batchmode -logfile - -datapath "$dir/save" -world 0 -worldname Test -maxplayers 8); ready='Started session with info' ;;
  palworld)
    steam 2394010 1006
    export LD_LIBRARY_PATH=$dir/linux64
    program=Pal/Binaries/Linux/PalServer-Linux-Shipping; args=(Pal); ready='Running Palworld dedicated server on' ;;
  *) echo "unknown: $game"; exit 1 ;;
esac
cd "$dir" || exit 1
ls | head -30
[ -f "$program" ] || { echo "::error::$game: $program was not downloaded"; exit 1; }
chmod +x "$program"; file "$program"
start=$SECONDS; peak=0; rss=0; up=; at=0; c0=0
# Two cores, as many strong ones as the phone has.
taskset -c 0,1 box64 "./$program" "${args[@]}" > "$log" 2>&1 < <(sleep 1200) &
pid=$!
while [ $((SECONDS - start)) -lt 720 ] && kill -0 $pid 2>/dev/null; do
  now=$(awk '/VmRSS/{print int($2/1024)}' "/proc/$pid/status" 2>/dev/null)
  rss=${now:-$rss}; [ "$rss" -gt $peak ] && peak=$rss
  if [ -z "$up" ] && grep -qa "$ready" "$log"; then up=$((SECONDS - start)); at=$SECONDS; c0=$(awk '{print $14+$15}' "/proc/$pid/stat"); fi
  [ -n "$up" ] && [ $((SECONDS - at)) -ge 90 ] && break
  sleep 2
done
tail -c 6000 "$log"
if [ -n "$up" ] && kill -0 $pid 2>/dev/null; then
  c1=$(awk '{print $14+$15}' "/proc/$pid/stat")
  echo "::notice::$game: works; ready after $up s; at most $peak MB, now $rss MB; empty it uses $(( (c1 - c0) / 90 ))% of one core"
  kill $pid
  exit 0
fi
echo "::error::$game: not up after $((SECONDS - start)) s; at most $peak MB; last: $(grep -av '^\s*$' "$log" | tail -3 | tr '\n' '/' | cut -c1-500)"
kill $pid 2>/dev/null
exit 1
