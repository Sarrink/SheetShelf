#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/srv/sheetshelf"

echo "==> Installing system dependencies (python3-venv, caddy)..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y python3-venv python3-pip gnupg debian-keyring debian-archive-keyring apt-transport-https curl

if ! command -v caddy >/dev/null 2>&1; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --yes --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> Setting up Python virtualenv for FastAPI backend..."
cd "${APP_DIR}/backend"
if [ ! -d ".venv" ]; then
  python3 -m venv .venv
fi
.venv/bin/pip install --upgrade pip
.venv/bin/pip install .

echo "==> Installing systemd service..."
cp "${APP_DIR}/deploy/sheetshelf-backend.service" /etc/systemd/system/sheetshelf-backend.service
systemctl daemon-reload
systemctl enable sheetshelf-backend
systemctl restart sheetshelf-backend

echo "==> Configuring Caddy..."
cp "${APP_DIR}/deploy/Caddyfile" /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  echo "==> Allowing HTTP/HTTPS/SSH through ufw..."
  ufw allow 22/tcp
  ufw allow 80/tcp
  ufw allow 443/tcp
fi

echo "==> Waiting for backend health check..."
sleep 2
curl -fsS http://127.0.0.1:8000/api/health
echo ""
echo "==> Checking public HTTPS endpoint..."
curl -fsS https://sarrink.xyz/SheetShelf/api/health || echo "NOTE: HTTPS cert may still be provisioning; retry in 15s."
echo ""
echo "==> Done! SheetShelf is live at https://sarrink.xyz/SheetShelf/"
