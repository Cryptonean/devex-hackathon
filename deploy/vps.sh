#!/usr/bin/env bash
# Deploy the Seedproof verifier on an Ubuntu VPS (22.04/24.04), behind Caddy
# with HTTPS on <ip>.sslip.io. Run as a sudo-capable user; safe to rerun.
# Usage: bash deploy/vps.sh   (PUBLIC_IP=1.2.3.4 to skip IP detection)
set -euo pipefail

REPO_URL=https://github.com/Cryptonean/devex-hackathon
APP_DIR=/opt/seedproof
AIKEN_VERSION=v1.1.24
SERVICE=seedproof-verifier

say() { printf '\n==> %s\n' "$*"; }
# No interactive prompts from apt or needrestart.
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
apt_get() { sudo -E apt-get "$@"; }

# Wrapped in main so a `git pull` that rewrites this file mid-run is harmless.
main() {

say "Base packages"
apt_get update -qq
apt_get install -y -qq git curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https

if ! node -e 'process.exit(+process.versions.node.split(".")[0] >= 22 ? 0 : 1)' 2>/dev/null; then
  say "Installing Node 22"
  # NodeSource's signed apt repository (no downloaded script is run).
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
    | sudo gpg --dearmor --yes -o /usr/share/keyrings/nodesource.gpg
  echo "deb [signed-by=/usr/share/keyrings/nodesource.gpg] https://deb.nodesource.com/node_22.x nodistro main" \
    | sudo tee /etc/apt/sources.list.d/nodesource.list >/dev/null
  apt_get update -qq
  apt_get install -y -qq nodejs
fi

# just and Aiken from pinned npm packages (checked by npm's registry signatures).
if ! command -v just >/dev/null; then
  say "Installing just"
  sudo npm install -g --no-fund --no-audit rust-just@1.59.0
fi

if ! aiken --version 2>/dev/null | grep -q "${AIKEN_VERSION#v}"; then
  say "Installing Aiken $AIKEN_VERSION"
  sudo npm install -g --no-fund --no-audit "@aiken-lang/aiken@${AIKEN_VERSION#v}"
fi

if ! command -v caddy >/dev/null; then
  say "Installing Caddy"
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key \
    | sudo gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt \
    | sudo tee /etc/apt/sources.list.d/caddy-stable.list >/dev/null
  sudo chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt_get update -qq
  apt_get install -y -qq caddy
fi

say "Code in $APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  sudo mkdir -p "$APP_DIR"
  sudo chown "$(id -un):$(id -gn)" "$APP_DIR"
  git clone "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

ENV_FILE="$APP_DIR/verifier/.env.local"
if [ ! -f "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE is missing." >&2
  echo "Copy it from your machine (scp verifier/.env.local <user>@<vps>:$ENV_FILE), then rerun this script." >&2
  exit 1
fi

say "Building the verifier (on-chain blueprint, off-chain package, verifier)"
just build-on-chain build-off-chain build-verifier

say "Service user and data folder"
id seedproof >/dev/null 2>&1 || sudo useradd --system --no-create-home --shell /usr/sbin/nologin seedproof
sudo install -d -o seedproof -g seedproof -m 750 "$APP_DIR/verifier/data"
# Let the service read the secrets without making them world-readable.
sudo chown "$(id -un):seedproof" "$ENV_FILE"
sudo chmod 640 "$ENV_FILE"

say "systemd service"
sudo install -m 644 "deploy/$SERVICE.service" "/etc/systemd/system/$SERVICE.service"
sudo systemctl daemon-reload
sudo systemctl enable --now "$SERVICE"
sudo systemctl restart "$SERVICE"

say "Caddy"
PUBLIC_IP="${PUBLIC_IP:-$(curl -4 -fsS https://api.ipify.org)}"
if ! [[ "$PUBLIC_IP" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then
  echo "ERROR: could not detect the public IPv4 (got '$PUBLIC_IP'). Set PUBLIC_IP and rerun." >&2
  exit 1
fi
HOST="${PUBLIC_IP//./-}.sslip.io"
sed "s/__SEEDPROOF_HOST__/$HOST/" deploy/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl enable caddy
sudo systemctl reload-or-restart caddy

if command -v ufw >/dev/null && sudo ufw status | grep -q "Status: active"; then
  sudo ufw allow 80/tcp
  sudo ufw allow 443/tcp
fi

say "Done: https://$HOST  (check https://$HOST/api/chain/blocks/latest)"
}

main "$@"
