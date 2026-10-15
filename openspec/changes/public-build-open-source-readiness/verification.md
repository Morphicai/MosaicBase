# 验收与剩余边界

基准提交 `29e1b65`；日期 2026-10-15。此变更仍进行中，不是公开发布证明。

## 许可与资料

- 根 MIT 版权为 `2026 Morphix`，32 个直属自有 workspace/root 元数据一致；13 个可分发包各自保留根 LICENSE。`pnpm check:licenses` 校验源码许可与包内文本。
- 根安全/贡献/第三方/未发布变更资料已补；贡献没有额外强制 DCO/CLA。Redis 7.4 原 RSALv2/SSPLv1、shadcn 和其他依赖的许可保持各自归属。
- runtime 打包显式保留根 LICENSE、第三方说明和两份原 shadcn 许可；打包行为测试通过。最终镜像仍须重建核对，不以 helper 测试代替镜像交付。
- PB-10/A-08/T10/T12 已反映用户延期完整跨实例恢复的决定；容器持久化仍必需，恢复未执行的事实保留。
- 13 个可分发包均实际执行 `pnpm pack`，逐个读取 tar 内 `package/LICENSE` 与根文本逐字节比较通过；临时证据 `mosaic-license-packs-7adwvyuz/verification.json`。`pnpm check:docs`、`git diff --check` 通过。

## 秘密检查

Gitleaks 8.30.1 官方二进制校验 checksum 后执行；报告全部脱敏，不保存 secret/match 原文。安全定位与分类见 [triage](secret-scan-triage.json)。

本地 `git --all` 历史命中 16 项：10 项为迁移前后相同的 curl 文档变量示例，1 项为生成测试 JWT，1 项为公开媒体 fileKey，3 项为 Portal 文档示例，1 项为历史模板中的已退役签名协议 key。当前源码不再使用该协议/配置；没有据此判定已部署的外部实例完成过轮换。

3131 个现存跟踪文件及明确列出的 6 个新源码/资料文件的当前内容扫描命中 3 项，分别是上述合成 JWT、公开 fileKey 和文档模板。扫描未覆盖本地忽略的秘密文件或用户数据库；未做历史重写或 force push。删除无调用的旧 `.env.cms.test`，保留实际本地配置和体验数据。

## 生产依赖初查

镜像清单为 Core 920 项、Portal/Admin 各 72 项。向 npm 官方 Bulk Advisory Endpoint 查询公开包版本，再用 semver 对实际版本匹配；结果见 [baseline](runtime-audit-baseline.json)。这不是整个 workspace 告警计数，也不等于每项均可由匿名用户利用。

发现需要处置的实际默认栈依赖：Next 16.1.0、sharp 0.34.5、Nest 8、TypeORM 0.2、CASL 5 等。Core 还将 Nest CLI 及构建依赖列在 production，需先修正归类。现有本地 Docker 业务验收不替代安全升级后的重建与回归。

未解决的可达风险继续阻止公网发布；不能用忽略文件或“本地通过”将 T10/T12 标完成。操作系统/基础镜像审计和正式候选也需要单独结果。

## 外部交付条件

仓库仍 private；没有改变仓库可见性、发布标签/Release 或推送公开镜像。公开域名、HTTPS 目标、维护者的私密安全报告渠道尚未核实，不提供虚构链接或邮箱。
