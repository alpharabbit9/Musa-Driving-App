#!/usr/bin/env bash
# One-time setup of a fresh Oracle Cloud Always Free VM (Ubuntu 24.04, Ampere A1, London).
# Run as the default `ubuntu` user over SSH, after adding your own public key:
#
#   scp infra/deployment/bootstrap-vm.sh ubuntu@<vm-ip>:
#   ssh ubuntu@<vm-ip> 'sudo bash bootstrap-vm.sh "<deploy public key>"'
#
# It: updates the OS and turns on unattended security updates; installs Docker; creates a
# `deploy` user (Docker access, key-only SSH) for GitHub Actions; turns off SSH passwords and
# root login; opens only 22, 80 and 443 in the host firewall; prepares /opt/musa.
# Oracle's VCN security list must ALSO allow only 22, 80 and 443 (docs/DEPLOYMENT_RUNBOOK.md).
set -euo pipefail

DEPLOY_KEY="${1:?usage: bootstrap-vm.sh \"<deploy user's public SSH key>\"}"
[[ $EUID -eq 0 ]] || { echo "Run with sudo." >&2; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get -y upgrade
apt-get install -y ca-certificates curl unattended-upgrades fail2ban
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
systemctl enable --now docker

# Deploy user: key-only, in the docker group, no sudo.
if ! id deploy >/dev/null 2>&1; then
  adduser --disabled-password --gecos "" deploy
fi
usermod -aG docker deploy
install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
echo "$DEPLOY_KEY" > /home/deploy/.ssh/authorized_keys
chown deploy:deploy /home/deploy/.ssh/authorized_keys
chmod 600 /home/deploy/.ssh/authorized_keys

# SSH: keys only, no root.
cat > /etc/ssh/sshd_config.d/90-musa.conf <<'SSHD'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
SSHD
sshd -t
systemctl reload ssh

# Host firewall. Oracle images ship iptables rules that reject everything but 22; add 80/443
# before the REJECT rule and save them. (Do not install ufw alongside these rules.)
for port in 80 443; do
  if ! iptables -C INPUT -p tcp --dport "$port" -m state --state NEW -j ACCEPT 2>/dev/null; then
    iptables -I INPUT 5 -p tcp --dport "$port" -m state --state NEW -j ACCEPT
  fi
done
if ! iptables -C INPUT -p udp --dport 443 -j ACCEPT 2>/dev/null; then
  iptables -I INPUT 5 -p udp --dport 443 -j ACCEPT
fi
if command -v netfilter-persistent >/dev/null; then
  netfilter-persistent save
fi

# App folder: compose file, Caddyfile and site come from the deploy; .env is filled by hand.
install -d -m 750 -o deploy -g deploy /opt/musa /opt/musa/site
# Caddy reads the website's files as another user, so these are readable by everyone.
install -d -m 755 -o deploy -g deploy /opt/musa/web /opt/musa/web/releases

echo
echo "Done. Next: copy infra/deployment/env.example to /opt/musa/.env, fill it in, chmod 600."
echo "Docker: $(docker --version); Compose: $(docker compose version --short)"
