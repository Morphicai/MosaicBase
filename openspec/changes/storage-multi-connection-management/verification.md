# T18 实施验收

日期：2026-10-18。实施基准：`f17a161`。本记录只证明列出的已执行范围；未完成任务以[tasks](tasks.md)为准。

## 模型与迁移（P1 / 1.1）

- SQLite：`pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --testPathPattern=storage-connections.migration`，1个集成用例通过。
- MySQL：`node scripts/storage-schema-mysql-acceptance.mjs`，真实`mysql:8.4`临时容器与新数据库，同一用例通过。完整历史迁移约56秒；测试时限120秒，未跳过历史迁移。
- 验证：现有媒体保持`unbound`且没有猜测owner/连接；迁移可重复执行；连接key/对象digest唯一；active revision跨连接拒绝；文件/连接引用限制删除；中文/百分号/大小写文件键精确回读；owner及操作恢复索引存在。
- 数据影响：仅临时内存SQLite与本次生成的MySQL容器、匿名卷；MySQL容器/卷由脚本finally清理。未访问体验数据库、媒体、账号或真实环境文件。

## 文件目录与明确归属（P1 / 1.2）

- `storage-runtime.spec.ts`：10个用例通过。真实Local文件的原图字节和JPEG缩略图；admin/client同ID和跨realm拒绝；上传幂等；切换默认后读旧图；本地路径/符号链接拒绝；旧夹具中文/百分号键、id和原URL保留；站点引用阻止删除；不同目录同物理键隔离；同一实际对象的双owner、平台键歧义及校验失败均整批拒绝。
- 既有媒体只读盘点和显式apply由独立服务实现，尚未以本项结果代替CLI/HTTP及完整重启验收。
- 辅助回归：platform-client 33个用例通过；S3五种profile的HTTP协议夹具与阿里云双桶单元用例通过。它们不证明真实云账号已验收。
- 当前Core生产构建、Admin类型检查、权限目录对账和文档引用检查已执行通过；最终回归仍需随余下实现重新核对。

## 驱动、真实HTTP与引导/转换（P1 / 1.3–1.4）

- `node scripts/storage-management-acceptance.mjs`：9组通过。真实Core/AppModule/守卫/全部迁移，Local与独立RustFS 1.0.1容器；两个RustFS连接、原图/缩略图独立桶、实际流/签名字节、切换默认后Local/旧桶/新桶均可读。
- HTTP验证私有文件必须有真实管理会话且只能由owner读取；媒体权限不能读取存储配置；管理员凭据不能充当client会话。跨ownerKind/realm的完整字节隔离由上述Local集成用例补充，不将其当作完整C端浏览器验收。
- 两次真实Core关闭/重新初始化保留同一SQLite和对象数据，验证远程默认不被local环境覆盖、主动清空默认后不隐式恢复。公开URL多余provider不参与路由；停用有文件时必须确认影响数，停用后已读过的URL返回503。
- 真实独立CLI进程：inventory无配置修改；显式已知夹具apply校验原对象字节，保持中文/百分号原URL且归属后可读。setup_required只限存储。
- 平台：宿主macOS ARM64运行Core/CLI，RustFS为OrbStack Linux ARM64容器，镜像使用已有`mosaic-base-rustfs:acceptance`（上游1.0.1）；本项不是P5当前候选三应用镜像验收。
- 清理：脚本finally删除本次RustFS容器/独立数据卷、Core临时SQLite/媒体目录及转换manifest目录；未使用体验服务、Redis或云账号。
- 实际启动发现并修正实体文件后缀：生产实体扫描要求`*.entity.ts`，模型现为`storage.entity.ts`。仅显式注册的DB测试不能证明完整AppModule启动；真实HTTP验收已补充这一边界。
- P2部分控制逻辑及P3 journal基础随统一调用切换落地；它们仍按各自任务补充并发、故障、恢复和UI/生产验收，不据此提前勾选整个阶段。
