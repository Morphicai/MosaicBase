# Design

## Context

代码与RustFS验证归属storage-s3-provider-expansion，四家云实际验收按用户决定延期。当前没有可用于测试的云密钥，不触碰既有体验库或未指定的外部项目。

## Goals / Non-Goals

验证供应商实际endpoint、region、桶权限、签名、MIME、元数据与字节。不是新增Provider、云账号自动开通、浏览器直传、费用规划或完整备份恢复。

## Decisions

使用scripts/storage-provider-acceptance.mjs，Core构建后由mx-env按供应商profile注入环境，只报告阶段与脱敏结果。每次随机对象前缀，finally删除本次对象；真实平台媒体流程按相同候选补验。Supabase使用服务端S3密钥，不使用API anon/service_role密钥，不修改数据库RLS。

## Risks / Trade-offs

缺凭据保持未开始；真实请求失败不能标记通过。每家供应商单独记录，避免以S3兼容或其他区域结果扩大支持承诺。
