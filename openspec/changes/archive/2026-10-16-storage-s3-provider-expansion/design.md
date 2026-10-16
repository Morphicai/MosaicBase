# Design

## Context

默认CMS使用SQLite/local/Redis，Zeabur入口目前只允许local存储。对象存储的工厂、代理、元数据校验与签名工具分别列举MinIO；媒体权限由平台的文件登记和访问规则控制。现有存储接口支持流读取、上传、元数据、删除、列表及临时访问。

## Goals / Non-Goals

提供五个明确配置的S3供应商，以共享驱动复用相同读写和权限语义。默认local及阿里云OSS保留。每个部署选择一个活动存储后端；同时管理多个桶/多云路由、自动跨服务数据迁移、浏览器直传和供应商图片变换不在本轮范围。

## Decisions

1. provider使用`local`、`aliyun`、`s3`（AWS及通用S3）、`rustfs`、`r2`、`supabase`、`tos`；S3兼容实现共用一个驱动，凭据/endpoint/region/bucket通过`MOSAIC_S3_*`配置。R2的region为auto；Supabase采用项目S3 endpoint和region，并使用path-style；TOS使用S3专用endpoint和虚拟主机寻址。支持显式path-style覆盖，不以字符串替换冒充不同云的签名支持。
2. 只使用共同支持的S3对象操作，采用AWS SDK v3及SigV4；不设置ACL、公开桶策略或依赖供应商管理API。云桶由部署者预先创建并保持私有。RustFS可显式允许初始化私有桶；健康检查验证真实桶访问，403/网络错误不能当文件不存在。
3. Supabase采用官方S3访问密钥，凭据只在Core端，不能当成anon/publishable/service_role key；该方式绕过RLS，因此所有用户访问仍由Mosaic媒体授权校验。无需修改Supabase数据库/RLS，不支持首版浏览器直接消费此管理凭据。
4. 文件URL继续使用平台API代理，原图和缩略图在同一私有桶的不同key；公开必须有public登记，私有必须经拥有者授权。未知或与活动存储不符的provider明确失败，禁止静默读取其他后端。
5. RustFS固定`1.0.1`，不采用latest。Docker入口准备全新卷权限后切换UID10001；API和控制台分工清晰，Zeabur私网默认关闭控制台。默认local部署不新增RustFS容器。
6. 元数据仍使用既有varchar provider列，更新TypeScript/DTO校验列表不改变物理列。现有local内容保持；旧MinIO配置明确不再支持，历史文档保留版本语义。没有实际对象复制与字节核对，不转换旧MinIO记录或复用旧数据目录。

## Risks / Trade-offs

- S3兼容不等于各项云能力一致 → 共用最小操作集，各供应商的endpoint/签名参数有单独测试与文档；云实测单列。
- RustFS版本与卷权限 → 固定版本，实际容器进行空卷、私有桶、原图/缩略图和保留卷重建验证。
- 配置切换导致旧文件落到新桶 → 禁止provider静默回退，记录旧数据迁移前置条件；bucket/endpoint变更需要主动搬运数据。
- 无云账号凭据 → 完成代码、协议测试和文档后保留各云实际验收任务，不将本地RustFS结果扩大为云端通过。

## Sources

2026-10-16核对：[MinIO归档](https://github.com/minio/minio)、[RustFS 1.0.1](https://github.com/rustfs/rustfs/releases/tag/1.0.1)、[RustFS Docker](https://docs.rustfs.com/en/installation/container/docker)、[R2 S3](https://developers.cloudflare.com/r2/api/s3/api/)、[Supabase S3认证](https://supabase.com/docs/guides/storage/s3/authentication)、[Supabase兼容矩阵](https://supabase.com/docs/guides/storage/s3/compatibility)、[TOS S3 SDK](https://docs.volcengine.com/docs/TorchObjectStorage/AccessingTOSUsingAWSS3SDK?lang=zh)。Supabase 2026-10-12 TLS弃用公告已核对，Node22保留默认现代TLS配置，未引入旧CBC限定，真实云连接仍延期。
