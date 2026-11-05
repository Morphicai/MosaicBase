# mosaic.app.yaml 部署声明规范

应用仓库根目录的 `mosaic.app.yaml` 是人、code agent 与控制面三方共享的仓内声明式部署契约:声明驱动部署参数、域名治理与集成再审批。部署哪个 commit 就用哪个 commit 的声明,可回溯、可 diff。它不管运行配置值、不存秘密、不是 CI 配置。

解析实现见 `packages/optimus-api/src/system/deploy/manifest/`;解析按不可信输入严格校验,非法声明以稳定错误(字段路径 + 原因)拒绝。

## 完整示例

```yaml
# mosaic.app.yaml
name: store-survey
domains:                       # 按环境声明域名;注册时全实例唯一性预检;
  prod: survey.example.com     # 未批准的域名变更不下发供应商
  staging: [staging.survey.example.com, preview.survey.example.com]
services:                      # 数组(MVP 恰好 1 个元素;二期多服务 web + worker)
  - key: web
    source: { type: git, branch: main }
    build: { pack: dockerfile }
    port: 3100
    healthCheck: /healthz
    volumes:                   # 持久卷:SQLite/上传件的家;删减触发部署前强制确认
      - { name: data, mount: /app/data }
env:
  DATABASE_URL:     { kind: secret, required: true, note: "应用自有 PG 连接串" }
  INTERNAL_TOKEN:   { kind: generate }       # 部署时自动生成,不需人填
  SURVEY_PAGE_SIZE: { kind: value, default: "20" }
  OPENAI_API_KEY:   { kind: ref, name: "ai-providers/OPENAI_API_KEY" }
grants:
  - code: auth:introspect
    reason: "识别微信登录顾客与门店经理身份"   # 用途说明:审批依据,不能为空
```

## 字段语义

### 顶层

| 字段 | 必填 | 语义 |
| --- | --- | --- |
| `name` | ✔ | 应用标识,小写字母/数字/连字符 slug,≤64 |
| `domains` | ✔ | 「环境 → 域名」映射。每环境一个域名或域名数组;环境名与域名都严格校验。部署即暴露:只把已批准的域名声明下发供应商,未批准的变更根本不下发 |
| `services` | ✔ | 服务数组。**MVP 校验恰好 1 个元素**,两个及以上以「MVP 仅支持单服务」拒绝 |
| `env` | — | 「变量名 → 条目」映射,env 四态见下 |
| `grants` | — | 申请的平台能力数组,每项必须带非空 `reason` |

未知字段一律拒绝(严格校验,面向不可信输入)。

### services[i]

| 字段 | 必填 | 语义 |
| --- | --- | --- |
| `key` | ✔ | 服务标识 slug |
| `source` | ✔ | 来源:`{ type: git, url?, branch? }` / `{ type: git-deploykey, url?, branch? }` / `{ type: image, image }`。GitHub/GitLab 接入后选仓生成 url;通用形态手贴 git URL 或镜像地址。Deploy Key 由平台生成下发,不在声明里出现 |
| `build` | ✔ | `{ pack }`,pack ∈ nixpacks / railpack / dockerfile / dockercompose / static |
| `port` | — | 1–65535 整数 |
| `healthCheck` | — | 以 `/` 开头的健康检查路径 |
| `volumes` | — | `{ name, mount }` 数组;mount 为绝对路径。**删减持久卷触发部署前强制确认** |

### env 四态

| kind | 语义 | 允许的附加字段 |
| --- | --- | --- |
| `secret` | 管理员在平台侧按环境填值(进密钥管理,write-only) | `required`、`note` |
| `generate` | 部署时自动生成,不需人填 | `note` |
| `value` | 普通值(可带默认值) | `required`、`default`、`note` |
| `ref` | 引用密钥管理的「分组/键」,部署时经解析 SPI 只注入被引用的键,不分发同组其它键 | `name`(`分组/键`,必填)、`note` |

**声明文件不包含任何秘密明文**:secret 值由管理员在平台密钥管理中按环境维护;声明里出现明文值字段会被严格校验拒绝。MVP 密钥轮换语义 = 改值后触发引用方重新部署生效。

### grants[i]

| 字段 | 必填 | 语义 |
| --- | --- | --- |
| `code` | ✔ | 冒号分段的能力码(如 `auth:introspect`) |
| `reason` | ✔ | 非空用途说明——集成审批的依据,缺了整个声明被拒 |

## 声明 diff 与集成再审批

控制面计算相邻部署间的声明 diff,**仅当 grants 或 domains 声明变化时**,应用 × 环境重新进入待审批;构建、env、volumes 等其它字段变化不触发再审批。

- grant 身份 = (code, reason) 全文;用途说明改动视为声明变化(fail-closed,审批依据变了要人再看一眼)。
- 域名按「环境:域名」全集比对,增、删都触发。
- 挂起态:grant 增加 → 新增部分未批不生效、已批保持;grant 减少 → 随下一次部署拆线,部署前显式确认。
