# Tasks

## 1. 独立 IdP

- [x] 1.1 创建固定版本 ESM 服务与 OAuth Provider/JWT、托管页/health/端口/启动文档；Linux lockfile 和 frozen 安装/构建通过。
- [x] 1.2 以固定 core/插件 schema 映射 op_ba_*，统一 TypeORM 迁移和官方运行 DB Adapter；SQLite/MySQL 完整登录及重复迁移验证，不运行库 migrate/synchronize。

## 2. Broker 闭环

- [x] 2.1 真实服务通过标准 OIDC 连接平台，CLI/浏览器完成本地认证、稳定 userId、Session/refresh/logout；不透传库 Cookie/token。
- [x] 2.2 验证两个平台 Domain 映射、归属拒绝、保守邮箱关联、暂停/撤销和原生 username 保持；供应商托管入口不冒充已证明 Google。
- [x] 2.3 汇总试点证据、更新事实图/文档/spec 和 diff 校验；真实 Google 另留验收清单，不以 fixture 冒充外部授权。
