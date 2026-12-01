#!/usr/bin/env bash
# ActionBrain Notetaker server: installs the open-source Vexa meeting-bot stack (Apache-2.0) behind HTTPS on a fresh Ubuntu 24.04 server.
# Run once, as a normal user with sudo:   bash setup.sh
# Needs (asked below): a transcription endpoint + key (OpenAI-compatible; see README.md).
set -euo pipefail

ARCH="$(uname -m)"
echo "== ActionBrain Notetaker server setup ($ARCH)"

# 1. Docker
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER"
  echo "Docker installed. Log out and back in, then run this script again."
  exit 0
fi
sudo apt-get update -y && sudo apt-get install -y git make curl debian-keyring debian-archive-keyring apt-transport-https

# 2. Vexa (pinned release, so the server does not change under us)
VEXA_REF="${VEXA_REF:-v0.12.28}"
if [ ! -d "$HOME/vexa" ]; then git clone https://github.com/Vexa-ai/vexa.git "$HOME/vexa"; fi
cd "$HOME/vexa"
git fetch --tags -q && git checkout -q "$VEXA_REF"

# 3. Transcription backend (Vexa needs one; the free server has no GPU)
if [ -z "${TRANSCRIPTION_SERVICE_URL:-}" ]; then read -rp "Transcription endpoint URL (see README): " TRANSCRIPTION_SERVICE_URL; fi
if [ -z "${TRANSCRIPTION_SERVICE_TOKEN:-}" ]; then read -rsp "Transcription key (not shown): " TRANSCRIPTION_SERVICE_TOKEN; echo; fi
touch .env
grep -v '^TRANSCRIPTION_SERVICE_' .env > .env.tmp || true
{ echo "TRANSCRIPTION_SERVICE_URL=$TRANSCRIPTION_SERVICE_URL"; echo "TRANSCRIPTION_SERVICE_TOKEN=$TRANSCRIPTION_SERVICE_TOKEN"; } >> .env.tmp
mv .env.tmp .env && chmod 600 .env

# 4. The bot image: Vexa publishes it for x86 (amd64) only. On ARM (Oracle's free Ampere servers) build it here.
if [ "$ARCH" = "aarch64" ] || [ "$ARCH" = "arm64" ]; then
  echo "== ARM server: building the bot image locally (experimental; can take 20-40 minutes)"
  make bot
fi

# 5. Start the stack (prints the API key and URLs at the end)
make all

# 6. HTTPS in front of the API (port 18056) with Caddy and a free sslip.io name for this server's public IP
IP="$(curl -fsS https://api.ipify.org)"
HOST="${NOTETAKER_HOST:-bot-${IP//./-}.sslip.io}"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
  sudo apt-get update -y && sudo apt-get install -y caddy
fi
echo "$HOST {
  reverse_proxy 127.0.0.1:18056
}" | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl reload caddy || sudo systemctl restart caddy

# 7. Firewall: only SSH and HTTPS from outside (the API itself stays on localhost behind Caddy)
if command -v ufw >/dev/null; then sudo ufw allow 22/tcp; sudo ufw allow 80/tcp; sudo ufw allow 443/tcp; sudo ufw --force enable; fi

echo
echo "== Done. Put these in Vercel (Project -> Settings -> Environment Variables), then redeploy:"
echo "   NOTETAKER_HOSTED_URL = https://$HOST"
echo "   NOTETAKER_HOSTED_KEY = the 'API key' printed above by 'make all' (starts with vxa_)"
echo "   NOTETAKER_SECRET     = a long random value; set the SAME value in Supabase (supabase/milestone38-notetaker-minutes.sql, bottom)"
echo "Oracle Cloud also needs ports 80 and 443 opened in the VCN security list (see README.md)."
