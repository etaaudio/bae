#!/bin/sh
# Opens test/bandcamp.html with a fresh Bandcamp stream URL (they expire), to check whether
# BAE's effects can hear Bandcamp's audio in a browser.
# Run: test/bandcamp.sh [Bandcamp album or track URL] [Safari|Google Chrome|Firefox]
set -eu
cd "$(dirname "$0")"
page=${1:-https://enattendantana.bandcamp.com/album/glitch-out}
app=${2:-Safari}
src=$(curl -sL -A 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15' "$page" | python3 -c '
import html, re, sys
m = re.search(r"\"mp3-128\":\"(https://[^\"]+)\"", html.unescape(sys.stdin.read()))
print(m.group(1) if m else "")')
[ -n "$src" ] || { echo "No stream found on $page"; exit 1; }
port=8799
python3 -m http.server $port --bind 127.0.0.1 >/dev/null 2>&1 &
trap 'kill $!' EXIT
sleep 1
q=$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1], safe=""))' "$src")
open -a "$app" "http://127.0.0.1:$port/bandcamp.html?src=$q"
echo "Opened in $app. Press Return here when done, to stop the local server."
read _
