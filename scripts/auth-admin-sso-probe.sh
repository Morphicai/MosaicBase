#!/bin/bash
# 本地联调 probe：管理端 SSO 全链路（公开配置 → begin → Keycloak → 回调票据 → BFF 换会话）。
# 依赖本地环境：Core :8084、Admin BFF :8090、Keycloak :8180、夹具凭据（/tmp/kc-alice.pw，本地重建即可）。
# 由 identity-source-method-application 变更引入并作为联调验收工具（tasks 2.3/4.3）。
set -e
# 管理端 SSO 全链路 probe：Core begin → Keycloak 表单 → Core 回调(票据) → Admin BFF /sso/callback → 管理会话验证
# 只打印状态与脱敏结果。
set -e
CORE=http://localhost:8084/api
ADMIN=http://localhost:8090
JAR=/tmp/admin-sso-probe.jar
rm -f "$JAR"
step() { printf '\n== %s ==\n' "$1"; }

step "1 管理域公开配置"
curl -s "$CORE/auth/admin/public-config" | python3 -c 'import json,sys
d=json.load(sys.stdin)["data"]
methods=d.get("methods") or []
print("methods:", [(m.get("name"),m.get("mode")) for m in methods] or d)'

step "2 begin 管理域事务"
# P2 统一链:管理端 begin 收敛进统一端点 + applicationKey=admin-app(旧平行端点已删)
BEGIN=$(curl -s -c "$JAR" -X POST "$CORE/auth/realms/admin-082e0cf8/begin" -H 'content-type: application/json' -d '{"connectionKey":"kc-admin-sso","applicationKey":"admin-app"}')
AUTH_URL=$(echo "$BEGIN" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d["data"]["authorizationUrl"])' 2>/dev/null || true)
if [ -z "$AUTH_URL" ]; then echo "begin failed: $(echo "$BEGIN" | head -c 200)"; exit 1; fi
echo "authorizationUrl host: $(echo "$AUTH_URL" | python3 -c 'import sys; from urllib.parse import urlparse; u=urlparse(sys.stdin.read()); print(u.scheme+"://"+u.netloc+u.path)')"

step "3 Keycloak 登录页 + 提交 alice 凭据"
KC_PAGE=$(curl -s -c "$JAR" -b "$JAR" "$AUTH_URL")
FORM_ACTION=$(echo "$KC_PAGE" | python3 -c '
import sys, re, html
m = re.search(r"<form[^>]+action=\"([^\"]+)\"", sys.stdin.read())
print(html.unescape(m.group(1)))')
RESP=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -c "$JAR" -b "$JAR" \
  --data-urlencode "username=alice" \
  --data-urlencode "password=$(cat /tmp/kc-alice.pw)" \
  "$FORM_ACTION")
CB=$(echo "$RESP" | cut -d' ' -f2-)
echo "Keycloak 302 -> $(echo "$CB" | python3 -c 'import sys; from urllib.parse import urlparse; u=urlparse(sys.stdin.read().strip()); print(u.scheme+"://"+u.netloc+u.path)')"

step "4 Core 回调 → 一次性票据"
curl -s -D /tmp/admin-sso-cb.h -o /dev/null -c "$JAR" -b "$JAR" "$CB"
LOC=$(grep -i '^location:' /tmp/admin-sso-cb.h | tr -d '\r' | cut -d' ' -f2-)
echo "Core 302 -> $(echo "$LOC" | python3 -c 'import sys; from urllib.parse import urlparse; u=urlparse(sys.stdin.read().strip()); print(u.scheme+"://"+u.netloc+u.path, "| ticket:", "admin_sso_ticket" in (u.query or ""))')"

step "5 Admin BFF /sso/callback 换会话"
curl -s -D /tmp/admin-sso-ex.h -o /dev/null -c "$JAR" -b "$JAR" "$LOC"
EX_LOC=$(grep -i '^location:' /tmp/admin-sso-ex.h | tr -d '\r' | cut -d' ' -f2-)
EX_CK=$(grep -ci '^set-cookie:.*mosaic_admin_session' /tmp/admin-sso-ex.h || true)
echo "BFF status: $(head -1 /tmp/admin-sso-ex.h | tr -d '\r') | redirect: $EX_LOC | admin session cookie set: $EX_CK"

step "6 管理会话验证 GET :8090/api/session"
curl -s -b "$JAR" "$ADMIN/api/session" | python3 -c 'import json,sys
raw=sys.stdin.read()
try:
    d=json.loads(raw); print(json.dumps(d,ensure_ascii=False)[:200])
except Exception: print(raw[:200])'
