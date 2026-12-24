#!/usr/bin/env bash
set -euo pipefail

echo "=== 1. Cap nhat goi & cai Xvfb + noVNC de chay Chrome Extension ==="
sudo apt-get update -y
sudo apt-get install -y xvfb x11vnc novnc websockify fluxbox curl ca-certificates

if ! command -v docker >/dev/null 2>&1; then
  echo "=== 2. Cai dat Docker ==="
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true
fi

if ! command -v google-chrome >/dev/null 2>&1 && ! command -v chromium-browser >/dev/null 2>&1; then
  echo "=== 3. Cai dat Google Chrome ==="
  curl -fsSL -o /tmp/chrome.deb https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb
  sudo apt-get install -y /tmp/chrome.deb || sudo apt-get -f install -y
  rm -f /tmp/chrome.deb
fi

echo "=== 4. Khoi chay CV Search API + SearXNG (Docker Compose) ==="
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$SCRIPT_DIR"
docker compose up -d --build

echo ""
echo "Hoan tat cai dat!"
echo "- Web Hub:    http://<SERVER_IP>:3099"
echo "- Swagger UI: http://<SERVER_IP>:3099/api-docs"
echo "- Tiep theo chay: bash deploy/start-chrome-worker.sh"
