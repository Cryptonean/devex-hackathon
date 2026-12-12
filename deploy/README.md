# Deploying Seedproof

The verifier runs on a VPS (Ubuntu 22.04 or 24.04) behind Caddy, with HTTPS on
`<ip-with-dashes>.sslip.io`. The app is a static site on Netlify.

## 1. The VPS

Log in to the VPS as a user that can use `sudo`, then get the code:

```bash
sudo mkdir -p /opt/seedproof && sudo chown "$USER" /opt/seedproof
git clone https://github.com/Cryptonean/devex-hackathon /opt/seedproof
```

From your own machine, copy the secrets file (it is never in git):

```bash
scp verifier/.env.local <user>@<vps-ip>:/opt/seedproof/verifier/.env.local
```

It must set:

- `MNEMONIC` (deployer wallet, funds the demo wallets)
- `DEMETER_API_KEY`
- `VERIFIER_SEED`
- `OPENROUTER_API_KEY`
- `ADMIN_TOKEN`
- `MIN_BATCH_CLAIMS=1`
- `PHOTO_MODEL`
- `WEATHER_SCRIPT_HASH` (the weather script hash from `off-chain/deployments/preprod.json`; blank turns weather readings and the keeper off)

On the VPS, run the script:

```bash
bash /opt/seedproof/deploy/vps.sh
```

It installs Node 22, just, Aiken 1.1.24 and Caddy if missing, builds
everything, starts the `seedproof-verifier` service and prints the URL, for
example `https://203-0-113-7.sslip.io`. If it finds the wrong IP, run it
again with `PUBLIC_IP=<ip> bash /opt/seedproof/deploy/vps.sh`.

To check: open the printed URL and `<url>/api/chain/blocks/latest` (it should
show the latest preprod block). Logs: `journalctl -u seedproof-verifier -f`.

## 2. Netlify

On your own machine, from the repo root, build the app pointed at the VPS:

```bash
VITE_CHAIN_URL=https://<host>/api/chain VITE_VERIFIER_URL=https://<host> just -f frontend/Justfile build
git add -A frontend/dist && git commit -m "build: app for <host>" && git push
```

The Netlify project is linked to this repo with no build command and
`frontend/dist` as the publish directory, so each push publishes the committed
build. `netlify.toml` adds the page-refresh redirect and the security headers.

## 3. Updating

On the VPS, run the script again: it pulls the latest code, rebuilds and
restarts the service. For the app, rebuild and deploy again as in step 2.
