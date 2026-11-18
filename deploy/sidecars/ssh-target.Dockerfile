# Coolify 构建机容器(ssh-target):root sshd + docker.sock。
# 宿主机无免密 sudo 时的部署落点——Coolify 的 runSsh 对非 root 服务器用户会包 sudo
# 密码交互,root 登录绕开该约束(2026-11-06 实测:PATCH 服务器 user=root 后 is_usable)。
# authorized_keys 由 compose 只读挂载(scripts/coolify-sidecar-init.sh 生成密钥对)。
# BASE_IMAGE 可覆盖:registry 直连不稳的网络可换镜像源地址再构建。
ARG BASE_IMAGE=alpine:3.21
FROM ${BASE_IMAGE}
# Coolify 4.7.3 checks jq during server validation.
RUN apk add --no-cache docker-cli docker-cli-compose openssh-server curl git bash ca-certificates rsync jq \
    && mkdir -p /root/.ssh && chmod 700 /root/.ssh
COPY ssh-target.entrypoint.sh /entrypoint.sh
COPY docker-cli-compat.sh /usr/local/bin/docker
RUN chmod +x /entrypoint.sh /usr/local/bin/docker
EXPOSE 22
ENTRYPOINT ["/entrypoint.sh"]
