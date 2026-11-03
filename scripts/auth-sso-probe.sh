#!/bin/bash
# 本地联调 probe：C 端租户 SSO 全链路（discover → begin → Keycloak → 回调 → 会话验证）。
# 依赖本地环境：Core :8084、Keycloak :8180、夹具凭据（/tmp/kc-alice.pw 等，本地重建即可）。
# 由 identity-source-method-application 变更引入并作为联调验收工具（tasks 4.3）。
set -e
# C 端租户 SSO 全链路 probe：discover → begin → Keycloak 表单 → Core 回调 → 会话验证
# 只打印状态与脱敏结果；密码/令牌不出现在输出中。
set -e
CORE=http://localhost:8084/api
JAR=/tmp/sso-probe.jar
rm -f "$JAR"
step() { printf '\n== %s ==\n' "$1"; }

step "1 discover: alice@corp.test"
DISC=$(curl -s -X POST "$CORE/auth/discover" -H 'content-type: application/json' -d '{"identifier":"alice@corp.test"}')
echo "$DISC" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("mode:",d["mode"],"| realm:",d.get("realmKey"),"| conn:",d.get("connectionKey"),"| enforced:",d.get("enforced"))'
CONN=$(echo "$DISC" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["connectionKey"])')
REALM=$(echo "$DISC" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["realmKey"])')

step "2 begin: $REALM / $CONN"
BEGIN=$(curl -s -c "$JAR" -X POST "$CORE/auth/realms/$REALM/begin" -H 'content-type: application/json' -d "{\"connectionKey\":\"$CONN\",\"operation\":\"signIn\"}")
AUTH_URL=$(echo "$BEGIN" | python3 -c 'import json,sys; print(json.load(sys.stdin)["data"]["authorizationUrl"])')
echo "authorizationUrl host: $(echo "$AUTH_URL" | python3 -c 'import sys; from urllib.parse import urlparse; u=urlparse(sys.stdin.read()); print(u.scheme+"://"+u.netloc+u.path)')"

step "3 Keycloak 登录页"
KC_PAGE=$(curl -s -c "$JAR" -b "$JAR" "$AUTH_URL")
FORM_ACTION=$(echo "$KC_PAGE" | python3 -c '
import sys, re, html
m = re.search(r"<form[^>]+action=\"([^\"]+)\"", sys.stdin.read())
print(html.unescape(m.group(1)))')
echo "form action host: $(echo "$FORM_ACTION" | python3 -c 'import sys; from urllib.parse import urlparse; u=urlparse(sys.stdin.read()); print(u.scheme+"://"+u.netloc)')"

step "4 提交 alice 凭据"
RESP=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -c "$JAR" -b "$JAR" \
  --data-urlencode "username=alice" \
  --data-urlencode "password=$(cat /tmp/kc-alice.pw)" \
  "$FORM_ACTION")
echo "status + redirect: $(echo "$RESP" | python3 -c 'import sys; from urllib.parse import urlparse; parts=sys.stdin.read().split(" ",1); loc=parts[1].strip() if len(parts)>1 else ""; print(parts[0], urlparse(loc).scheme+"://"+urlparse(loc).netloc+urlparse(loc).path if loc else "(none)")')"
CB=$(echo "$RESP" | cut -d' ' -f2-)

step "5 Core 回调"
CB_RESP=$(curl -s -o /tmp/sso-probe-cb.headers -w '%{http_code}' -c "$JAR" -b "$JAR" "$CB")
LOC=$(grep -i '^location:' /tmp/sso-probe-cb.headers | tr -d '\r' | cut -d' ' -f2-)
COOKIE=$(grep -ci '^set-cookie:' /tmp/sso-probe-cb.headers || true)
echo "callback status: $CB_RESP | redirect: $LOC | set-cookie headers: $COOKIE"

step "6 会话验证 GET /auth/session"
SESS=$(curl -s -b "$JAR" "$CORE/auth/session")
echo "$SESS" | python3 -c '
import json,sys
d=json.load(sys.stdin)
data=d.get("data") or {}
user=data.get("user") or data
print("code:",d.get("code"),"| user:",{k:v for k,v in user.items() if k in ("userId","username","email","emailVerified","nickname")} if isinstance(user,dict) else user)'
