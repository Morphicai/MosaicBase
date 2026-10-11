# T02：Docker 与首次安装

> 本文只定义该项的要求与验收标准，不包含实施步骤。所属版本与整体要求见 [首个 Public Build 需求](../../PUBLIC_BUILD_REQUIREMENTS.md)。

## 1. 需求目标

使用公开配置模板，在干净环境启动默认 CMS 组合，完成 Setup 与管理员登录，重启或重建后保留数据。

- 覆盖需求：PB-08、PB-09、PB-15。
- 验收场景：A-01；A-08 的容器持久化部分。

## 2. 依赖与启动条件

[T01 发布范围与技术决策](01-release-baseline.md)

依赖表示满足本项验收所需的前置要求；前置条件未满足时，不宣称本项要求已满足。

## 3. 验收标准

1. 不复用本机 node_modules、旧 dev 数据库或有效会话，按公开步骤完成安装和 Setup。
2. 无需外部云认证、邮件或短信凭据即可登录管理员并进入基础 CMS。
3. Setup 成功后再次初始化被拒绝；容器重启/重建后管理员、配置和样例记录仍存在。
4. 所宣称的 CPU/数据库/存储组合有真实记录，基础服务错误可从健康状态和日志定位。

## 4. 不包含

不要求所有 CPU 架构、全部数据库或所有业务微服务同时通过；备份到另一个实例的恢复由 T09 验收。

## 5. 现有实现与说明

- [Dockerfile](../../../Dockerfile)。
- [当前 CMS Compose](../../../docker-compose.cms.yml)和[自部署指南](../../SELF_HOSTING.md)。
- [Docker历史验证](../../../openspec/changes/archive/2026-10-09-public-build-t02-docker-install/verification.md)已经包含镜像/业务/重建，但测试安装状态不能代替当前production空卷首次Setup。
- [Setup 实现](../../../packages/optimus-api/src/system/setup/setup.service.ts)。
- [基础设施现状](../../INFRASTRUCTURE_ABSTRACTION.md)。
