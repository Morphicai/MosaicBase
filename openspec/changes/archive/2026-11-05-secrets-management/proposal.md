# Proposal

## Why

部署控制面(deployment-control-plane)将引入多类新密钥:PaaS 供应商 API token、应用 env 秘密、Deploy Key、registry 凭据,加上已有的身份源凭据。现状只有身份线的 Secret Store(`op_auth_credential`,绑定 Connection 语义),没有面向通用密钥的分组、按环境维护与按需引用注入能力——同一密钥(如 `OPENAI_API_KEY`)会在多个应用的 env 里重复维护,轮换无法一处生效。密钥管理必须先于部署控制面落地,因为 manifest 的 `kind: ref` 注入依赖它。

## What Changes

- 新增统一密钥管理:**SecretGroup(分组)× 键 × 按环境的值版本**,值 AES-256-GCM 加密存储、write-only(任何 API 不回读明文)、写入追加版本不覆盖历史。
- 新增引用解析 SPI:服务端内部接口 `resolve("group/KEY", env) → 明文`,仅供部署期注入等站内消费方调用,不对管理端暴露明文。
- 新增管理端密钥管理界面:分组/键/环境值状态/引用方/轮换时间可见,值只写不读。
- 新增能力码 `platform:secrets:read` / `platform:secrets:write` / `platform:secrets:rotate`,经平台统一守卫与通配权限匹配;写、轮换、删除、解析全审计。
- 不做(本变更外):轮换传播链(config-stale 标记引用方)、SecretStore SPI 外部对接(Vault/Infisical)、运行时拉取注入(机器 token 回连,永不做)。

## Capabilities

### New Capabilities

- `secrets-management`: 统一密钥管理——分组、按环境值版本、write-only 存储、引用解析 SPI、权限与审计。

### Modified Capabilities

(无——本变更不修改既有能力的需求;身份线 Secret Store 保持原语义,不迁移既有凭据。)

## Impact

- **代码**:`packages/optimus-api` 新增密钥管理模块(实体、迁移、服务、管理 API、解析 SPI);`packages/mosaic-admin` 新增密钥管理页面。
- **数据库**:新增 `op_secret_group` / `op_secret` / `op_secret_value` 表(TypeORM 迁移,`DB_SYNCHRONIZE=false` 不变)。
- **权限**:新增 `platform:secrets:read` / `platform:secrets:write` / `platform:secrets:rotate` 能力码与预置模板挂接。
- **配置**:复用 `AUTH_SECRET_ENCRYPTION_KEY`(base64 32 字节);不新增必需环境变量。
- **依赖方**:deployment-control-plane 的 env `kind: ref` 注入消费本变更的解析 SPI。
- **文档**:安全文档需写明加密模型为服务端 AES-256-GCM,非浏览器端 E2EE。
