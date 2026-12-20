#!/usr/bin/env bash
# One-time setup of a new OVHcloud VPS (Ubuntu 24.04, Intel/AMD). Safe to run again.
#
#   ssh ubuntu@<ip> 'sudo bash bootstrap-vm.sh app "<GitHub deploy public key>"'   # app server
#   ssh ubuntu@<ip> 'sudo bash bootstrap-vm.sh video'                              # video server
#
# Put your own SSH key on the server first (docs/DEPLOYMENT_RUNBOOK.md §6): passwords stop
# working here, and the script refuses to start if that would lock you out.
#
# It: updates Ubuntu and turns on automatic security updates; installs Docker; creates a
# `deploy` user (Docker, key-only, no sudo); turns off SSH passwords and root login; opens only
# the ports this server needs; prepares /opt/musa (app) or /opt/musa-video (video).
set -euo pipefail

usage='usage: sudo bash bootstrap-vm.sh app "<deploy public key>"  |  sudo bash bootstrap-vm.sh video'
ROLE="${1:-}"
DEPLOY_KEY="${2:-}"
[[ "$ROLE" == app || "$ROLE" == video ]] || { echo "$usage" >&2; exit 1; }
[[ "$ROLE" == video || -n "$DEPLOY_KEY" ]] || { echo "$usage" >&2; exit 1; }
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

is_key() { ssh-keygen -l -f - >/dev/null 2>&1; }
if [[ -n "$DEPLOY_KEY" ]] && ! is_key <<<"$DEPLOY_KEY"; then
  echo "That is not an SSH public key. Paste the contents of the .pub file." >&2
  exit 1
fi

ADMIN="${SUDO_USER:-root}"
ADMIN_KEYS="$(getent passwd "$ADMIN" | cut -d: -f6)/.ssh/authorized_keys"
if [[ "$ADMIN" == root ]] || ! is_key 2>/dev/null <"$ADMIN_KEYS"; then
  echo "Stopped, nothing changed: no SSH key for '$ADMIN' on this server yet, and passwords are" >&2
  echo "about to be turned off. Log in as ubuntu and add your key first (DEPLOYMENT_RUNBOOK §6)." >&2
  exit 1
fi

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y -o Dpkg::Options::=--force-confold upgrade
apt-get install -y ca-certificates curl fail2ban ufw unattended-upgrades
dpkg-reconfigure -f noninteractive unattended-upgrades

# Docker Engine + Compose plugin from Docker's repository.
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
. /etc/os-release
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
systemctl enable --now docker fail2ban

# Deploy user: key-only, in the docker group, no sudo. Your key works too, for looking around.
if ! id deploy >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" deploy
fi
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
{ cat "$ADMIN_KEYS"; echo; echo "$DEPLOY_KEY"; } | sed '/^\s*$/d' | sort -u \
  > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

# SSH: keys only, no root. sshd keeps the FIRST value it reads, and Ubuntu's cloud image turns
# passwords on in 50-cloud-init.conf, so this file has to sort before that one.
cat > /etc/ssh/sshd_config.d/00-musa.conf <<'SSHD'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
SSHD
install -d -m 755 /run/sshd # missing until someone connects; `sshd -t` needs it
sshd -t
for setting in 'passwordauthentication no' 'permitrootlogin no'; do
  grep -qx "$setting" <<<"$(sshd -T)" || { echo "SSH still doesn't have: $setting" >&2; exit 1; }
done
systemctl reload-or-restart ssh

# Firewall: everything closed except SSH and what this server offers.
ufw default deny incoming
ufw default allow outgoing
ufw allow 22/tcp
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
if [[ "$ROLE" == video ]]; then
  # Class sound and video (infra/video/docker-compose.yml).
  ufw allow 7881/tcp
  ufw allow 7882:7889/udp
  # LiveKit asks for bigger network buffers than Ubuntu's, so busy classes don't lose packets.
  cat > /etc/sysctl.d/90-musa-video.conf <<'SYSCTL'
net.core.rmem_max = 5000000
net.core.wmem_max = 5000000
SYSCTL
  sysctl -q -p /etc/sysctl.d/90-musa-video.conf
fi
ufw --force enable

# The app folder: compose file, Caddyfile and site come from the deploy; .env is filled by hand.
if [[ "$ROLE" == app ]]; then
  install -d -m 750 -o deploy -g deploy /opt/musa /opt/musa/site
  # Caddy reads the website's files as another user, so these are readable by everyone.
  install -d -m 755 -o deploy -g deploy /opt/musa/web /opt/musa/web/releases
  next="copy infra/deployment/env.example to /opt/musa/.env, fill it in, chmod 600."
else
  install -d -m 750 -o deploy -g deploy /opt/musa-video
  next="copy infra/video to /opt/musa-video and fill in .env (DEPLOYMENT_RUNBOOK §13)."
fi

echo
echo "Done. Keep this window open, and check in a NEW one that you can still log in."
echo "Next: $next"
if [[ -f /var/run/reboot-required ]]; then echo "Updates need a restart first: sudo reboot"; fi
echo "Docker: $(docker --version); Compose: $(docker compose version --short)"
