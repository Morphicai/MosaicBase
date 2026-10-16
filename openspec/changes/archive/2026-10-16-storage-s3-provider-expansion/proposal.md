# Proposal

## Why

MinIO社区仓库已归档，当前对象存储配置、代理和类型仍绑定MinIO。用户要求以RustFS替代自部署对象存储，并适配Cloudflare R2、Supabase Storage、AWS S3和火山引擎TOS。

## What Changes

- **BREAKING**：移除当前运行链的MinIO SDK、provider、配置和Docker服务，不保留旧名称别名或旧测试数据的静默转换。
- 使用共享S3驱动和明确的服务配置覆盖RustFS、R2、Supabase、AWS S3、TOS；保留local、aliyun和仅测试可用memory。
- 同步文件元数据类型、工厂、代理、健康检查和部署入口；保留媒体公开/私有与已登记对象访问规则。
- 提供固定版本RustFS Docker入口、持久卷和私有桶初始化方式；更新环境模板、Zeabur和SDK消费说明。
- 区分本地真实RustFS、协议测试与各云账号实测，未执行项保留未完成事实。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `media-access`：多供应商文件存储、相同媒体授权与错误语义，移除MinIO运行接口。
- `cms-self-hosted-runtime`：默认local保持可用，可选RustFS/S3存储的Docker和Zeabur配置明确。

## Impact

Core OSS模块、供应商依赖与锁文件、当前SDK调用和测试、环境模板、Docker/Zeabur校验和公开指南。无需复制本机体验数据或创建付费云资源；生产云凭据只通过受保护配置提供。备份恢复继续延期，不把对象服务替换等同于备份闭环。
