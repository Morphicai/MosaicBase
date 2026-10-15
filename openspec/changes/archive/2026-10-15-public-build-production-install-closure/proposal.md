# Proposal

## Why

后台与SDK、Portal及独立应用/Skill已验收；旧Compose仍缺生产认证必需秘密、健康仅grep字段，Docker忽略规则漏掉环境和缓存，授权预览地址在构建期固定。需要当前同版三镜像、空卷、真实Setup/验证码及保留卷重建的部署证明。

## What Changes

- 构建排除本机秘密/数据/缓存，各runtime按真实生产依赖闭包交付并使用非root用户。
- Compose声明完整必需签名/加密/标识/服务身份配置和关闭测试绕过；健康检查核对实际数据库连接/进程，公开入口可配置。
- 授权预览由受保护BFF按运行时访客地址生成完整链接，移除构建期NEXT_PUBLIC地址和旧preview-token调用形式。
- 全新生产Compose真实安装/验证码登录、内容/媒体/词条/认证配置和匿名消费，再保留卷重建并校验字节/配置；不改简洁Setup。

## Capabilities

### Modified Capabilities

- `cms-self-hosted-runtime`: 当前三镜像空卷安装、依赖/配置/健康与卷重建可核验。

## Impact

Dockerfile/忽略规则、Compose/公开模板、自部署指南和独立部署验收、后台预览接口与调用方。无扩大CPU/数据库支持矩阵，无跨实例备份或公网发布承诺。
