#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
EXT_DIR="$SCRIPT_DIR/extension"
PROFILE_DIR="$SCRIPT_DIR/data/chrome-profile"
API_PORT="${API_PORT:-9191}"
mkdir -p "$PROFILE_DIR"

CHROME_BIN="$(command -v google-chrome || command -v chromium-browser || command -v chromium || true)"
if [ -z "$CHROME_BIN" ]; then
  echo "Khong tim thay google-chrome / chromium. Hay cai Chrome truoc."
  exit 1
fi

for cmd in Xvfb x11vnc websockify fluxbox; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Thieu goi $cmd. Hay chay: sudo apt-get update -y && sudo apt-get install -y xvfb x11vnc novnc websockify fluxbox"
    exit 1
  fi
done

export DISPLAY=:99

# 1. Start virtual screen Xvfb
pkill -f "Xvfb :99" 2>/dev/null || true
Xvfb :99 -screen 0 1440x900x24 &
sleep 1

# 2. Lightweight window manager
pkill -f "fluxbox" 2>/dev/null || true
fluxbox &
sleep 1

# 3. Start x11vnc + noVNC (port 6080) so you can view/interact with Chrome via browser
pkill -f "x11vnc" 2>/dev/null || true
pkill -f "websockify.*6080" 2>/dev/null || true
x11vnc -display :99 -nopw -forever -shared -rfbport 5900 >/tmp/x11vnc.log 2>&1 &
websockify --web=/usr/share/novnc/ 6080 localhost:5900 >/tmp/novnc.log 2>&1 &

# 4. Launch Chrome with CV Finder Admin Extension loaded
echo "Khoi chay Chrome Worker voi Extension tai: $EXT_DIR"
"$CHROME_BIN" \
  --user-data-dir="$PROFILE_DIR" \
  --no-sandbox \
  --disable-dev-shm-usage \
  --window-size=1440,900 \
  --load-extension="$EXT_DIR" \
  "http://localhost:${API_PORT}" >/tmp/chrome-worker.log 2>&1 &

echo ""
echo "Chrome Worker + noVNC da chay!"
echo "- Mo trinh duyet vao noVNC: http://<SERVER_IP>:6080/vnc.html"
echo "- Bam vao icon Extension 'CV Finder Admin' -> Cai dat ket noi -> Dien http://localhost:${API_PORT} + x-api-key -> Bat 'Che do Server Worker' -> Luu cai dat."
echo "- Sau do goi Public API POST http://<SERVER_IP>:${API_PORT}/api/jobs de tu dong quet Google X-Ray!"
