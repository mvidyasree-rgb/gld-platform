#!/usr/bin/env bash
# Deploy Global Legal Desk to an AWS Lightsail instance (Ubuntu + Docker + Caddy for HTTPS).
#
#   aws login                                  # or any configured AWS CLI credentials
#   bash deploy/aws-lightsail.sh               # create or update the deployment
#   bash deploy/aws-lightsail.sh destroy       # delete the instance and its static IP (data is lost)
#   bash deploy/aws-lightsail.sh set-anthropic-key   # prompt for the Anthropic API key (hidden) and restart
#   bash deploy/aws-lightsail.sh set-gemini-key      # same for a Gemini API key (UAT; test data only)
#
# Settings (environment variables, all optional):
#   AWS_REGION        default: the CLI's configured region, else ap-south-1 (Mumbai)
#   GLD_NAME          instance name, default gld
#   GLD_DOMAIN        your domain (point an A record at the static IP first). Several names may be
#                     given, comma-separated; the first is the main address. Once set, re-runs keep the
#                     server's value unless GLD_DOMAIN is given again. First deploy default: <ip>.sslip.io
#   GLD_ADMIN_EMAIL   first admin account (first deploy only); default admin@<domain>
#   GLD_ADMIN_PASSWORD  first admin password (first deploy only); generated and printed if unset
#   ANTHROPIC_API_KEY if set, it is written to the server's .env so answers use Claude
#
# Secrets (encryption keys) are generated ON the server and stay there; re-running keeps them.
# Lightsail is billed by AWS for as long as the instance exists.
set -euo pipefail

cd "$(dirname "$0")/.."
REGION="${AWS_REGION:-$(aws configure get region 2>/dev/null || true)}"
REGION="${REGION:-ap-south-1}"
NAME="${GLD_NAME:-gld}"
IP_NAME="${NAME}-ip"
KEY_FILE="$HOME/.ssh/lightsail-${REGION}.pem"
AWS=(aws --region "$REGION" --output text)

say() { printf '\n== %s\n' "$*"; }

aws sts get-caller-identity --query Account --output text >/dev/null || { echo "AWS CLI has no credentials. Run: aws login"; exit 1; }

if [[ "${1:-}" == "destroy" ]]; then
  say "Deleting $NAME and $IP_NAME in $REGION"
  "${AWS[@]}" lightsail release-static-ip --static-ip-name "$IP_NAME" >/dev/null || true
  "${AWS[@]}" lightsail delete-instance --instance-name "$NAME" >/dev/null || true
  echo "Done."
  exit 0
fi

if [[ "${1:-}" == "set-anthropic-key" || "${1:-}" == "set-gemini-key" ]]; then
  # Prompts without echo (or reads stdin when piped) and sends the key over SSH stdin, so it
  # never appears in a command line, shell history or this repository. Empty removes it.
  [[ "$1" == "set-anthropic-key" ]] && VAR=ANTHROPIC_API_KEY LABEL="Anthropic API key" || VAR=GEMINI_API_KEY LABEL="Gemini API key"
  IP=$("${AWS[@]}" lightsail get-static-ip --static-ip-name "$IP_NAME" --query staticIp.ipAddress)
  if [[ -t 0 ]]; then read -r -s -p "$LABEL (input hidden; empty to remove): " KEY; echo; else read -r KEY || true; fi
  printf '%s\n' "$KEY" | ssh -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new "ubuntu@$IP" "
    read -r k; cd ~/gld/deploy && sed -i '/^$VAR=/d' .env
    if [ -n \"\$k\" ]; then umask 077; echo \"$VAR=\$k\" >> .env; echo '$LABEL saved.'; else echo '$LABEL removed.'; fi
    sudo docker compose up -d --force-recreate gld >/dev/null 2>&1 && echo 'GLD restarted.'"
  unset KEY
  exit 0
fi

if ! "${AWS[@]}" lightsail get-instance --instance-name "$NAME" >/dev/null 2>&1; then
  say "Creating Lightsail instance $NAME in $REGION"
  BLUEPRINT=$("${AWS[@]}" lightsail get-blueprints --query "blueprints[?isActive && platform=='LINUX_UNIX' && starts_with(blueprintId, 'ubuntu_24')].blueprintId | [0]")
  # The cheapest active Linux bundle with >= 2 GB RAM (npm install and Docker builds need it).
  BUNDLE=$("${AWS[@]}" lightsail get-bundles --query "sort_by(bundles[?isActive && ramSizeInGb >= \`2\` && contains(supportedPlatforms, 'LINUX_UNIX') && !contains(bundleId, 'ipv6')], &price)[0].bundleId")
  [[ "$BLUEPRINT" != "None" && "$BUNDLE" != "None" ]] || { echo "Could not find an Ubuntu 24 blueprint or a 2 GB bundle in $REGION."; exit 1; }
  echo "Blueprint $BLUEPRINT, bundle $BUNDLE"
  "${AWS[@]}" lightsail create-instances --instance-names "$NAME" --availability-zone "${REGION}a" \
    --blueprint-id "$BLUEPRINT" --bundle-id "$BUNDLE" >/dev/null
fi

say "Waiting for the instance to run"
until [[ "$("${AWS[@]}" lightsail get-instance-state --instance-name "$NAME" --query state.name)" == "running" ]]; do sleep 5; done

if ! "${AWS[@]}" lightsail get-static-ip --static-ip-name "$IP_NAME" >/dev/null 2>&1; then
  "${AWS[@]}" lightsail allocate-static-ip --static-ip-name "$IP_NAME" >/dev/null
fi
ATTACHED=$("${AWS[@]}" lightsail get-static-ip --static-ip-name "$IP_NAME" --query staticIp.attachedTo)
[[ "$ATTACHED" == "$NAME" ]] || "${AWS[@]}" lightsail attach-static-ip --static-ip-name "$IP_NAME" --instance-name "$NAME" >/dev/null
IP=$("${AWS[@]}" lightsail get-static-ip --static-ip-name "$IP_NAME" --query staticIp.ipAddress)

# Only SSH, HTTP (for the certificate challenge and redirect) and HTTPS are open.
"${AWS[@]}" lightsail put-instance-public-ports --instance-name "$NAME" --port-infos \
  fromPort=22,toPort=22,protocol=tcp fromPort=80,toPort=80,protocol=tcp fromPort=443,toPort=443,protocol=tcp >/dev/null

if [[ ! -s "$KEY_FILE" ]]; then
  mkdir -p "$HOME/.ssh"
  "${AWS[@]}" lightsail download-default-key-pair --query privateKeyBase64 > "$KEY_FILE"
  chmod 600 "$KEY_FILE"
fi
SSH=(ssh -i "$KEY_FILE" -o StrictHostKeyChecking=accept-new -o ConnectTimeout=10 "ubuntu@$IP")

DOMAIN="${GLD_DOMAIN:-${IP//./-}.sslip.io}"
DOMAIN_GIVEN="${GLD_DOMAIN:+1}"
say "Waiting for SSH on $IP"
until "${SSH[@]}" true 2>/dev/null; do sleep 10; done
# Docker is installed over SSH (not instance user-data, which the Windows AWS CLI can mangle).
"${SSH[@]}" "bash -s" <<'REMOTE'
set -e
cloud-init status --wait >/dev/null 2>&1 || true
if ! command -v docker >/dev/null; then
  echo "Installing Docker"
  curl -fsSL https://get.docker.com | sudo sh >/dev/null
fi
sudo docker info >/dev/null
REMOTE

say "Uploading the application"
tar czf - --exclude=node_modules --exclude=data --exclude=.git --exclude=tests --exclude=docs \
  --exclude=deploy/.env --exclude='*.csv' --exclude='.env*' . | "${SSH[@]}" 'mkdir -p ~/gld && tar xzf - -C ~/gld'

ADMIN_EMAIL="${GLD_ADMIN_EMAIL:-admin@$DOMAIN}"
ADMIN_PASSWORD="${GLD_ADMIN_PASSWORD:-$(openssl rand -base64 18 | tr -d '/+=')}"
# Written over stdin so secrets never appear in a command line. Existing keys are kept.
NEW_ENV=$("${SSH[@]}" "bash -s" <<REMOTE
set -e
cd ~/gld/deploy
if [ ! -f .env ]; then
  umask 077
  {
    echo "GLD_DATA_KEY=\$(openssl rand -hex 32)"
    echo "GLD_URL_SECRET=\$(openssl rand -hex 32)"
    echo "GLD_ADMIN_EMAIL=$ADMIN_EMAIL"
    echo "GLD_ADMIN_PASSWORD=$ADMIN_PASSWORD"
  } > .env
  echo created
fi
if [ -n "$DOMAIN_GIVEN" ] || ! grep -q '^GLD_DOMAIN=' .env; then
  sed -i '/^GLD_DOMAIN=/d' .env && echo "GLD_DOMAIN=$DOMAIN" >> .env
fi
REMOTE
)
# The address actually configured on the server (a custom domain set earlier is kept).
DOMAIN=$("${SSH[@]}" "grep '^GLD_DOMAIN=' ~/gld/deploy/.env | cut -d= -f2-")
SITE="${DOMAIN%%,*}"; SITE="${SITE// /}"
if [[ -n "${ANTHROPIC_API_KEY:-}" ]]; then
  printf '%s\n' "$ANTHROPIC_API_KEY" | "${SSH[@]}" 'k=$(cat); cd ~/gld/deploy && sed -i "/^ANTHROPIC_API_KEY=/d" .env && echo "ANTHROPIC_API_KEY=$k" >> .env'
fi

say "Building and starting (first build takes a few minutes)"
"${SSH[@]}" 'cd ~/gld/deploy && sudo docker compose up -d --build && sudo docker image prune -f >/dev/null'

say "Waiting for https://$SITE"
for _ in $(seq 1 60); do
  curl -fsS "https://$SITE/api/v1/health" >/dev/null 2>&1 && break
  sleep 5
done
curl -fsS "https://$SITE/api/v1/health" >/dev/null && echo "Live: https://$SITE" || echo "Not answering on HTTPS yet. Check: ssh -i $KEY_FILE ubuntu@$IP 'cd ~/gld/deploy && sudo docker compose logs --tail 50'"

if [[ "$NEW_ENV" == created* ]]; then
  echo
  echo "First admin: $ADMIN_EMAIL"
  [[ -z "${GLD_ADMIN_PASSWORD:-}" ]] && echo "Password:    $ADMIN_PASSWORD   (shown once; it is also in ~/gld/deploy/.env on the server)"
fi
cat <<EOF

Create accounts (there are no demo users):
  ssh -i $KEY_FILE ubuntu@$IP
  cd ~/gld/deploy && sudo docker compose exec gld npm run accounts -- customer --org "Org name" --country India --email you@org.com --name "Your Name"
EOF
