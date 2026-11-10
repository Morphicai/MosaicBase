#!/bin/sh
# ssh-target 启动:生成主机密钥(持久层无状态,每次生成即可)、锁死密码登录、起 sshd。
set -e
ssh-keygen -A >/dev/null 2>&1
mkdir -p /root/.ssh && chmod 700 /root/.ssh
# authorized_keys 为只读挂载;挂载缺失时 sshd 仍可起,但只有密钥能登(无密钥=登不进)
chmod 600 /root/.ssh/authorized_keys 2>/dev/null || true
exec /usr/sbin/sshd -D -e \
    -o PermitRootLogin=prohibit-password \
    -o PasswordAuthentication=no \
    -o PubkeyAuthentication=yes
