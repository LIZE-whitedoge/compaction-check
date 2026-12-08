#!/usr/bin/env bash
# deploy-xray.sh - 一键装好 REALITY 服务端（私钥只在服务器生成，不外传）
# 用法（VPS 上 root 执行）：
#   bash <(curl -sL https://raw.githubusercontent.com/LIZE-whitedoge/compaction-check/main/deploy-xray.sh)
set -e

PORT=${PORT:-443}
SNI=${SNI:-www.microsoft.com}
CFG=/usr/local/etc/xray/config.json

echo "==> 1/6 安装 Xray"
if ! command -v xray >/dev/null 2>&1; then
  bash -c "$(curl -sL https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install
else
  echo "    already: $(xray version | head -1)"
fi

echo "==> 2/6 生成密钥（私钥留在本机）"
KEYS=$(xray x25519)
PRIV=$(echo "$KEYS" | awk -F': *' '/PrivateKey/{print $2}')
PUB=$(echo "$KEYS" | awk -F': *' '/Password/{print $2}')
UUID=$(cat /proc/sys/kernel/random/uuid)

echo "==> 3/6 写配置"
mkdir -p /usr/local/etc/xray
cat > "$CFG" <<ENDJSON
{
  "log": { "loglevel": "warning" },
  "inbounds": [{
    "listen": "0.0.0.0",
    "port": $PORT,
    "protocol": "vless",
    "settings": {
      "clients": [{ "id": "$UUID", "flow": "xtls-rprx-vision" }],
      "decryption": "none"
    },
    "streamSettings": {
      "network": "tcp",
      "security": "reality",
      "realitySettings": {
        "dest": "$SNI:443",
        "serverNames": ["$SNI"],
        "privateKey": "$PRIV",
        "shortIds": [""]
      }
    }
  }],
  "outbounds": [{ "protocol": "freedom" }]
}
ENDJSON

echo "==> 4/6 启动"
xray run -test -c "$CFG" >/dev/null && echo "    config OK"
systemctl restart xray
systemctl enable xray >/dev/null 2>&1
sleep 2
echo -n "    state: "; systemctl is-active xray
echo -n "    listen: "; ss -lntp | grep ":$PORT " | head -1 || echo "NOT LISTENING"

echo "==> 5/6 放行本机防火墙（如果有）"
if command -v ufw >/dev/null 2>&1 && ufw status | grep -q active; then
  ufw allow "$PORT"/tcp >/dev/null 2>&1 && echo "    ufw: allow $PORT"
else
  echo "    ufw 未启用，跳过"
fi

echo "==> 6/6 出口自检（这些走的是服务器自己的网络）"
for u in https://www.google.com https://generativelanguage.googleapis.com/ https://openrouter.ai/api/v1/models; do
  printf "    %-45s " "$u"
  curl -s -o /dev/null -w "%{http_code}\n" --max-time 20 "$u" || echo "FAIL"
done

IP=$(curl -s4 --max-time 10 ifconfig.me 2>/dev/null || echo "187.53.89.148")

cat <<FINAL

================ 复制回本地的三行 ================
SERVER_IP=$IP
UUID=$UUID
PUBLIC_KEY=$PUB
PORT=$PORT
SNI=$SNI
==================================================

PRIVATE_KEY 只在本机 /usr/local/etc/xray/config.json，不外传。
FINAL
